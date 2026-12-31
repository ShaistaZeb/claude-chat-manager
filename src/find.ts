import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { Worker } from "worker_threads";
import { showPage } from "./page";
import type { Hit } from "./search";
import { claudeHome, samePath } from "./system";
import { ago } from "./words";

const REST = 5 * 60_000;

interface Answer {
  n: number;
  total: number;
  hits: Hit[];
  text?: string;
}

/** Talks to the search thread, which is started on first use and let go after a rest. */
class Searcher {
  private worker?: Worker;
  private rest?: NodeJS.Timeout;
  private n = 0;
  private waiting = new Map<number, { ok: (a: Answer) => void; no: (e: Error) => void }>();

  ask(m: { query?: string; refresh?: boolean; read?: string }): Promise<Answer> {
    clearTimeout(this.rest);
    this.rest = setTimeout(() => this.stop(), REST);
    if (!this.worker) {
      const w = (this.worker = new Worker(path.join(__dirname, "searchWorker.js"), { workerData: path.join(claudeHome(), "projects") }));
      w.on("message", (a: Answer) => {
        this.waiting.get(a.n)?.ok(a);
        this.waiting.delete(a.n);
      });
      w.on("error", (e) => this.stop(e instanceof Error ? e : new Error(String(e))));
    }
    const n = ++this.n;
    this.worker.postMessage({ ...m, n });
    return new Promise((ok, no) => this.waiting.set(n, { ok, no }));
  }

  stop(why = new Error("Search was closed")) {
    clearTimeout(this.rest);
    void this.worker?.terminate();
    this.worker = undefined;
    for (const w of this.waiting.values()) w.no(why);
    this.waiting.clear();
  }
}

export const folders = () => (vscode.workspace.workspaceFolders ?? []).filter((f) => f.uri.scheme === "file").map((f) => f.uri.fsPath);
const isHere = (dir: string) => folders().some((f) => samePath(f, dir));

export class Finder {
  private searcher = new Searcher();
  constructor(private storage: string) {}

  dispose() {
    this.searcher.stop();
  }

  async pick() {
    const box = vscode.window.createQuickPick<vscode.QuickPickItem & { hit: Hit }>();
    box.title = "Find a chat";
    box.placeholder = "Anything you or Claude said";
    box.busy = true;
    let latest = 0;
    const look = async (refresh = false) => {
      const mine = ++latest;
      const a = await this.searcher.ask({ query: box.value, refresh });
      if (mine !== latest) return;
      box.busy = false;
      box.placeholder = `Search ${a.total} chats by anything you or Claude said`;
      // The search has already chosen and ordered these, so the box must not filter them again.
      box.items = a.hits.map((hit) => ({
        label: hit.title, description: `${ago(Date.now() - hit.last)}, ${path.basename(hit.cwd)}`,
        detail: `${hit.you ? "You" : "Claude"}: ${hit.text}`, alwaysShow: true, hit,
      }));
    };
    const failed = (e: Error) => {
      box.hide();
      void vscode.window.showErrorMessage(`Search did not work: ${e.message}`);
    };
    box.onDidChangeValue(() => look().catch(failed));
    box.onDidAccept(() => {
      const hit = box.selectedItems[0]?.hit;
      box.hide();
      if (hit) void this.open(hit).catch((e) => vscode.window.showErrorMessage(`That chat did not open: ${e.message}`));
    });
    box.onDidHide(() => {
      latest++;
      box.dispose();
    });
    box.show();
    await look(true).catch(failed);
  }

  private async open(hit: Hit) {
    if (isHere(hit.cwd)) return openChat(hit.id);
    if (fs.existsSync(hit.cwd)) {
      // Claude only opens a chat in its own folder's window, so leave a note for that window.
      fs.mkdirSync(this.storage, { recursive: true });
      fs.writeFileSync(this.wish(), JSON.stringify({ id: hit.id, cwd: hit.cwd, at: Date.now() }));
      await vscode.commands.executeCommand("vscode.openFolder", vscode.Uri.file(hit.cwd), { forceNewWindow: true });
      return;
    }
    const { text } = await this.searcher.ask({ read: hit.id });
    void vscode.window.showInformationMessage(`${hit.cwd} is gone, so this chat can be read but not continued.`);
    await showPage(`${hit.title}.md`, `# ${hit.title}\n\n${text ?? ""}`);
  }

  private wish = () => path.join(this.storage, "open-chat.json");

  /** Opens the chat another window asked this one to open. */
  async grant() {
    try {
      const w = JSON.parse(fs.readFileSync(this.wish(), "utf8"));
      if (Date.now() - w.at > 60_000) return fs.unlinkSync(this.wish());
      if (!isHere(w.cwd)) return;
      fs.unlinkSync(this.wish());
      await openChat(w.id);
    } catch {
      // no wish
    }
  }
}

/** The tab a chat is already open in. Claude names its tabs after the chat, and shortens long names. */
function tabOf(name: string): vscode.Tab | undefined {
  return vscode.window.tabGroups.all.flatMap((g) => g.tabs).find((t) => {
    const mine = t.input instanceof vscode.TabInputWebview && /claude/i.test(t.input.viewType);
    return mine && (t.label === name || (/(…|\.\.\.)$/.test(t.label) && name.startsWith(t.label.replace(/(…|\.\.\.)$/, "").trim())));
  });
}

export async function openChat(id: string, message?: { text: string; name: string }) {
  const claude = vscode.extensions.getExtension("anthropic.claude-code");
  if (!claude) return inTerminal(id, message?.text);
  await claude.activate();
  const open = message && tabOf(message.name);
  await vscode.commands.executeCommand("claude-vscode.editor.open", id, open ? undefined : message?.text);
  if (!open || !message) return;

  // Claude takes a ready-written message only for a chat it is opening, so an open one gets it pasted.
  await vscode.commands.executeCommand("claude-vscode.focus");
  await new Promise((ok) => setTimeout(ok, 600));
  const before = await vscode.env.clipboard.readText();
  await vscode.env.clipboard.writeText(message.text);
  if (vscode.window.tabGroups.activeTabGroup.activeTab?.label !== open.label) {
    void vscode.window.showInformationMessage("The message is copied. Paste it into the chat.");
    return;
  }
  await vscode.commands.executeCommand("editor.action.clipboardPasteAction");
  await new Promise((ok) => setTimeout(ok, 600));
  await vscode.env.clipboard.writeText(before);
}

/** For people who use Claude Code only in the terminal. */
async function inTerminal(id: string, text?: string) {
  if (!/^[\w-]+$/.test(id)) throw new Error("its name is not one Claude uses");
  const terminal = vscode.window.createTerminal({ name: "Claude", cwd: folders()[0] });
  terminal.show();
  terminal.sendText(`claude --resume ${id}`);
  if (!text) return;
  await vscode.env.clipboard.writeText(text);
  void vscode.window.showInformationMessage("The message is copied. Paste it into the chat.");
}
