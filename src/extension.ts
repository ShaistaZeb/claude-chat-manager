import * as path from "path";
import * as vscode from "vscode";
import { Desk, deskDir, Ring, watch } from "./calls";
import { nightly } from "./daily";
import { cleanUp } from "./dialogs";
import { Finder, folders } from "./find";
import { Guard } from "./guard";
import { Loader } from "./loader";
import { Opened } from "./opened";
import { pages } from "./page";
import { Panel } from "./panel";
import { Probe, Snapshot } from "./probe";
import { Notes } from "./restart";
import { Closed, Recent } from "./search";
import { Servers } from "./servers";
import { Shelf } from "./shelf";
import { Skills } from "./skills";
import { claudeHome, play, startedBy, useHome } from "./system";
import { statusBar } from "./words";

/** How long between looks: with the panel open and work going on, with work going on, and with nothing going on. */
const [SEEN, WORKING, IDLE] = [3_000, 10_000, 30_000];
/** Straight after a restart the old programs may still be closing. */
const SETTLE = 6_000;

const settings = () => vscode.workspace.getConfiguration("claudeChats");

export function activate(context: vscode.ExtensionContext) {
  const log = vscode.window.createOutputChannel("Claude Chats", { log: true });
  findHome();

  const probe = new Probe(folders);
  const loader = new Loader();
  const finder = new Finder(context.globalStorageUri.fsPath);
  const media = vscode.Uri.joinPath(context.extensionUri, "media");
  const list = (file: string) => [vscode.Uri.joinPath(media, file).fsPath, context.globalStorageUri.fsPath, nightly(context.extension.packageJSON.repository, file)] as const;
  const shelf = new Shelf(media, new Skills(...list("skills.json.gz")), new Servers(...list("servers.json.gz")), () => panel.again());
  const panel: Panel = new Panel(context.extensionUri, finder, shelf, () => void tick());
  const look = () => probe.look().catch((e) => (log.error("Looking at the chats failed", e), last));
  const guard = new Guard(new Notes(vscode.Uri.joinPath(context.globalStorageUri, "jobs").fsPath), async () => {
    last = await look();
    if (last) guard.update(last);
    return last;
  }, log);

  // Closed chats do not change by themselves, so they are looked at again only now and then, or when a chat opens or closes.
  const recent = new Recent(path.join(claudeHome(), "projects"));
  let shut: { key: string; at: number; chats: Closed[] } | undefined;
  const closed = async (open: Set<string>) => {
    const key = [...open].sort().join();
    if (shut?.key !== key || Date.now() - shut.at > 30_000) shut = { key, at: Date.now(), chats: await recent.look(open) };
    return shut.chats;
  };

  let last: Snapshot | undefined;
  let timer: NodeJS.Timeout | undefined;
  let looking = false;
  let again = false;
  let stopped = false;
  let settled = false;

  const tick = async () => {
    if (stopped) return;
    if (looking) {
      again = true;
      return;
    }
    looking = true;
    clearTimeout(timer);
    const began = Date.now();
    try {
      last = await look();
      if (last && !stopped) {
        guard.update(last);
        loader.show(statusBar(last));
        panel.show(last);
        if (panel.visible) panel.show(last, await closed(new Set(last.sessions.map((s) => s.id))));
      }
      await finder.grant();
      if (settled) await guard.offerCutOff();
    } catch (e) {
      log.error(e instanceof Error ? e : String(e));
    } finally {
      looking = false;
      const working = last?.sessions.some((s) => s.busy || s.jobs.some((j) => !j.ended));
      const rest = !working ? IDLE : panel.visible ? SEEN : WORKING;
      // On a slow computer, never spend more than about a tenth of the time looking.
      if (!stopped) timer = setTimeout(tick, again ? 0 : Math.max(rest, (Date.now() - began) * 9));
      again = false;
    }
  };
  const settle = setTimeout(() => {
    settled = true;
    void tick();
  }, SETTLE);

  const desk = new Desk();
  desk.front(vscode.window.state.focused);
  const ring = async ({ call, name, key }: Ring) => {
    const when = settings().get<string>("sound", "all");
    if (when === "off" || (when === "needsYou" && call !== "needsYou")) return;
    if (desk.watched() || !desk.claim(key)) return;
    const file = vscode.Uri.joinPath(context.extensionUri, "media", call === "needsYou" ? "needs-you.wav" : "done.wav").fsPath;
    // In a remote window this runs on the other computer, where nobody would hear it.
    if (!vscode.env.remoteName && (await play(file, settings().get("volume", 0.6)))) return;
    void vscode.window.showInformationMessage(call === "needsYou" ? `Claude needs you in "${name}".` : `Claude finished in "${name}".`);
  };
  const quiet = watch(() => void tick(), (r) => void ring(r).catch((e) => log.error("No sound", e)));

  // A window opened from a chat carries the chat's mark. When the whole editor does, this says nothing about one window.
  let leave = () => {};
  if (process.env.CLAUDE_CODE_SESSION_ID && process.platform !== "win32") {
    void startedBy().then((by) => {
      if (!stopped && !by.has(process.ppid)) leave = new Opened(deskDir()).here(vscode.workspace.name ?? "empty", () => void vscode.commands.executeCommand("workbench.action.closeWindow"));
    });
  }

  const command = (id: string, run: () => unknown) =>
    vscode.commands.registerCommand(id, async () => {
      try {
        await run();
      } catch (e) {
        log.error(`${id} failed`, e);
        void vscode.window.showErrorMessage(`That did not work: ${e instanceof Error ? e.message : e}`);
      }
    });
  const setSound = (v: string | undefined) => settings().update("sound", v, vscode.ConfigurationTarget.Global);

  context.subscriptions.push(
    log, loader, finder, shelf, guard, pages(),
    { dispose: () => { stopped = true; clearTimeout(timer); clearTimeout(settle); quiet(); leave(); desk.front(false); } },
    vscode.window.onDidChangeWindowState((s) => {
      desk.front(s.focused);
      if (s.focused) void finder.grant();
    }),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration("claudeCode.environmentVariables")) findHome();
      if (e.affectsConfiguration("claudeChats") || e.affectsConfiguration("claudeCode.environmentVariables")) void tick();
    }),
    vscode.window.registerWebviewViewProvider("claudeChats.view", panel),
    command("claudeChats.show", () => vscode.commands.executeCommand("claudeChats.view.focus")),
    command("claudeChats.find", () => panel.search("chats")),
    command("claudeChats.soundOff", () => setSound("off")),
    command("claudeChats.soundOn", () => setSound(undefined)),
    command("claudeChats.cleanUp", cleanUp),
    command("claudeChats.add", () => panel.search("skills")),
    command("claudeChats.servers", () => panel.search("servers")),
    command("claudeChats.guide", () => shelf.guide(context.extensionUri.fsPath)),
  );
  void tick();
}

/** People can move Claude's folder in the Claude Code extension's own settings. */
function findHome() {
  const vars = vscode.workspace.getConfiguration("claudeCode").get<{ name?: string; value?: string }[]>("environmentVariables", []);
  useHome(Array.isArray(vars) ? vars.find((v) => v?.name === "CLAUDE_CONFIG_DIR")?.value : undefined);
}
