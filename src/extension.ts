import * as vscode from "vscode";
import { away, claim, play, watch } from "./calls";
import { clear, find, many, Pile, size } from "./cleanup";
import { Finder, folders, openChat } from "./find";
import { Probe, processes, Snapshot } from "./probe";
import { atRisk, carryOn, Note, Notes, offer } from "./restart";
import { change, Plugin, plugins } from "./shop";
import { Bar, screen, statusBar } from "./words";

const SEEN = 3_000;
const HIDDEN = 10_000;
const FRAME = 150;

/** Built-in commands that end the chats in this window, and the word for each. */
const ENDS: Record<string, string> = {
  "workbench.action.reloadWindow": "Reload",
  "workbench.action.restartExtensionHost": "Restart",
  "workbench.action.closeWindow": "Close",
  "workbench.action.quit": "Quit",
};

export function activate(context: vscode.ExtensionContext) {
  const probe = new Probe();
  const item = vscode.window.createStatusBarItem("kettle", vscode.StatusBarAlignment.Left, 0);
  item.name = "Kettle";
  item.command = "kettle.show";
  let view: vscode.WebviewView | undefined;
  let last: Snapshot | undefined;
  let bar: Bar | undefined;
  let timer: NodeJS.Timeout | undefined;
  let looking = false;
  let again = false;
  let stopped = false;
  let frame = 0;

  const notes = new Notes(vscode.Uri.joinPath(context.globalStorageUri, "jobs").fsPath);
  const finder = new Finder(context.globalStorageUri.fsPath);
  const guards = new Map<string, vscode.Disposable>();
  // Taking over a built-in command is the only way to be asked first, so it is held only while something runs.
  const guardRestart = () => {
    for (const [id, word] of Object.entries(ENDS)) {
      const risky = last && atRisk(last, id.endsWith("quit")).length > 0;
      if (risky && !guards.has(id)) guards.set(id, vscode.commands.registerCommand(id, () => ask(id, word)));
      if (!risky) release(id);
    }
  };
  const release = (id: string) => {
    guards.get(id)?.dispose();
    guards.delete(id);
  };
  const ask = async (id: string, word: string) => {
    last = await probe.look().catch(() => last);
    if (last) notes.write(last);
    const lines = last ? atRisk(last, id.endsWith("quit")) : [];
    if (lines.length) {
      const yes = await vscode.window.showWarningMessage(
        `${word} now? ${lines.length === 1 ? "Something is" : `${lines.length} things are`} still running.`,
        { modal: true, detail: `${lines.join("\n")}\n\n${lines.length === 1 ? "It" : "They"} will stop.` },
        `${word} Anyway`,
      );
      if (!yes) return;
    }
    release(id);
    await vscode.commands.executeCommand(id);
  };
  const offerCutOff = async () => {
    const cut = await notes.cutOff(await processes(Date.now()), folders(), Date.now());
    const byChat = new Map<string, Note[]>();
    for (const n of cut) byChat.set(n.chat, [...(byChat.get(n.chat) ?? []), n]);
    for (const [chat, list] of byChat) {
      void vscode.window.showWarningMessage(offer(list), "Ask Claude to Carry On", "Not Now").then((a) => {
        if (a === "Ask Claude to Carry On") return openChat(chat, { text: carryOn(list), name: list[0].chatName });
      }).then(undefined, (e) => vscode.window.showErrorMessage(`That chat did not open: ${e.message}`));
    }
  };

  const two = (n: number) => String(n).padStart(2, "0");
  const draw = () => {
    if (!bar) return;
    const icon = bar.asks ? "$(bell-dot)" : bar.loader === "moving" ? `$(kettle-run-${two(frame)})` : bar.loader !== undefined ? `$(kettle-bar-${two(Math.round(bar.loader * 40))})` : "$(check)";
    item.text = `${icon} ${bar.text}`;
  };
  const show = () => {
    if (last && view?.visible) view.webview.postMessage(screen(last));
  };
  const tick = async () => {
    if (stopped) return;
    if (looking) {
      again = true;
      return;
    }
    looking = true;
    clearTimeout(timer);
    try {
      last = await probe.look();
      notes.write(last);
      guardRestart();
      bar = statusBar(last);
      item.tooltip = bar.tip;
      item.accessibilityInformation = { label: `Kettle: ${bar.text}` };
      item.backgroundColor = bar.asks ? new vscode.ThemeColor("statusBarItem.warningBackground") : undefined;
      draw();
      item.show();
      show();
    } catch (e) {
      console.error("Kettle", e);
    } finally {
      looking = false;
      if (!stopped) timer = setTimeout(tick, again ? 0 : view?.visible ? SEEN : HIDDEN);
      again = false;
    }
  };
  const moving = setInterval(() => {
    if (bar?.loader !== "moving" || !vscode.window.state.focused) return;
    if (vscode.workspace.getConfiguration("workbench").get("reduceMotion") === "on") return;
    frame = (frame + 1) % 24;
    draw();
  }, FRAME);

  // Straight after a restart the old programs may still be closing, so the first look waits a moment.
  const cutTimer = setInterval(() => void offerCutOff().catch((e) => console.error("Kettle", e)), 6_000);
  const wishTimer = setInterval(() => void finder.grant(), 1_000);

  const settings = () => vscode.workspace.getConfiguration("kettle");
  const setSound = (v: string | undefined) => () => settings().update("sound", v, vscode.ConfigurationTarget.Global);
  const quiet = watch(async ({ call, key }) => {
    void tick();
    const when = settings().get<string>("sound", "all");
    if (when === "off" || (when === "needsYou" && call !== "needsYou")) return;
    if (!(await away(vscode.window.state.focused)) || !claim(key)) return;
    const file = vscode.Uri.joinPath(context.extensionUri, "media", call === "needsYou" ? "needs-you.wav" : "done.wav");
    await play(file.fsPath, settings().get("volume", 0.6));
  });

  context.subscriptions.push(
    item,
    { dispose: () => { stopped = true; clearTimeout(timer); [moving, cutTimer, wishTimer].forEach(clearInterval); quiet(); finder.dispose(); [...guards.keys()].forEach(release); } },
    vscode.commands.registerCommand("kettle.show", () => vscode.commands.executeCommand("kettle.view.focus")),
    vscode.commands.registerCommand("kettle.find", () => finder.pick()),
    vscode.commands.registerCommand("kettle.soundOff", setSound("off")),
    vscode.commands.registerCommand("kettle.soundOn", setSound(undefined)),
    vscode.commands.registerCommand("kettle.cleanUp", guard(cleanUp)),
    vscode.commands.registerCommand("kettle.add", guard(add)),
    vscode.window.registerWebviewViewProvider("kettle.view", {
      resolveWebviewView(v) {
        view = v;
        const media = vscode.Uri.joinPath(context.extensionUri, "media");
        v.webview.options = { enableScripts: true, localResourceRoots: [media] };
        v.webview.onDidReceiveMessage((m) => {
          if (m.ready) {
            show();
            void tick();
          }
          // Only logs from the latest look can be opened, whatever the page asks for.
          const log = last?.sessions.flatMap((s) => s.jobs).find((j) => j.id === m.open)?.log;
          if (log) void vscode.window.showTextDocument(vscode.Uri.file(log), { preview: true });
        });
        v.onDidChangeVisibility(() => v.visible && void tick());
        v.onDidDispose(() => (view = undefined));
        v.webview.html = page(v.webview, media);
      },
    }),
  );
  void tick();
}

const guard = (run: () => Promise<void>) => () =>
  run().catch((e) => vscode.window.showErrorMessage(`That did not work: ${e instanceof Error ? e.message : e}`));

const busy = <T>(title: string, run: () => Promise<T>) =>
  Promise.resolve(vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title }, run));

async function cleanUp() {
  const piles = await busy("Looking for leftovers", find);
  if (!piles.length) {
    void vscode.window.showInformationMessage("Nothing to clean up.");
    return;
  }
  const picked = await vscode.window.showQuickPick(
    piles.map((pile: Pile) => ({ label: pile.title, description: pile.detail, picked: true, pile })),
    { canPickMany: true, title: "Clean up leftovers", placeHolder: "Untick anything you want to keep" },
  );
  if (!picked?.length) return;
  const yes = await vscode.window.showWarningMessage("Clean these up?", { modal: true, detail: picked.map((p) => `${p.label}: ${p.description}`).join("\n") }, "Clean Up");
  if (!yes) return;
  const done = await busy("Cleaning up", () => clear(picked.map((p) => p.pile)));
  const parts = [`${size(done.kb)} cleared`];
  if (done.browsers) parts.push(`${many(done.browsers, "browser")} closed`);
  if (done.kept) parts.push(`${many(done.kept, "item")} kept because they are in use again`);
  void vscode.window.showInformationMessage(parts.join(", ") + ".");
}

async function add() {
  const all = plugins();
  if (!all.length) {
    void vscode.window.showInformationMessage("Claude Code has no marketplace yet. Type /plugins in a Claude chat once to add it.");
    return;
  }
  const picked = await vscode.window.showQuickPick(
    all.map((p: Plugin) => ({ label: p.name, description: p.added ? "Added" : p.kind, detail: p.about, p })),
    { title: "Add skills and plugins", placeHolder: `Search ${all.length} by name or what they do`, matchOnDescription: true, matchOnDetail: true },
  );
  if (!picked) return;
  const { p } = picked;
  const word = p.added ? "Remove" : "Add";
  const yes = await vscode.window.showWarningMessage(
    `${word} ${p.name}?`,
    { modal: true, detail: p.added ? "New chats will no longer have it." : `${p.about}\n\nFrom ${p.id.split("@")[1]}. A plugin can run programs on this computer, so add only ones you trust.` },
    word,
  );
  if (!yes) return;
  await busy(`${p.added ? "Removing" : "Adding"} ${p.name}`, () => change(p.added ? "uninstall" : "install", p.id));
  void vscode.window.showInformationMessage(`${p.name} ${p.added ? "removed" : "added"}. New chats will pick this up.`);
}

function page(web: vscode.Webview, media: vscode.Uri): string {
  const at = (f: string) => web.asWebviewUri(vscode.Uri.joinPath(media, f)).toString();
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${web.cspSource}; font-src ${web.cspSource}; script-src ${web.cspSource}">
<link rel="stylesheet" href="${at("view.css")}">
</head>
<body><main id="main"></main><script src="${at("view.js")}"></script></body>
</html>`;
}
