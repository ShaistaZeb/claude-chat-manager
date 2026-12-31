import * as vscode from "vscode";
import { folders, openChat } from "./find";
import type { Snapshot } from "./probe";
import { atRisk, carryOn, Note, Notes, offer } from "./restart";
import { processes } from "./system";

/** Built-in commands that end the chats in this window, and the word for each. */
const ENDS: Record<string, string> = {
  "workbench.action.reloadWindow": "Reload",
  "workbench.action.restartExtensionHost": "Restart",
  "workbench.action.closeWindow": "Close",
  "workbench.action.quit": "Quit",
};
const everyWindow = (id: string) => id.endsWith("quit");

/** Asks before a restart stops Claude's work, and offers to carry on with work that was cut off anyway. */
export class Guard {
  private held = new Map<string, vscode.Disposable>();

  constructor(private notes: Notes, private look: () => Promise<Snapshot | undefined>, private log: vscode.LogOutputChannel) {}

  /** Taking over a built-in command is the only way to be asked first, so it is held only while something runs. */
  update(snap: Snapshot) {
    this.notes.write(snap);
    const on = vscode.workspace.getConfiguration("claudeChats").get("restartWarning", true);
    for (const [id, word] of Object.entries(ENDS)) {
      if (!on || !atRisk(snap, everyWindow(id)).length) this.release(id);
      else if (!this.held.has(id)) {
        try {
          this.held.set(id, vscode.commands.registerCommand(id, (...args) => this.ask(id, word, args)));
        } catch (e) {
          this.log.debug(`Another extension already holds ${id}`, e); // tried again on the next look
        }
      }
    }
  }

  dispose() {
    for (const id of [...this.held.keys()]) this.release(id);
  }

  private release(id: string) {
    this.held.get(id)?.dispose();
    this.held.delete(id);
  }

  private async ask(id: string, word: string, args: unknown[]) {
    const snap = await this.look();
    const lines = snap ? atRisk(snap, everyWindow(id)) : [];
    if (lines.length) {
      const one = lines.length === 1;
      const yes = await vscode.window.showWarningMessage(
        `${word} now? ${one ? "Something is" : `${lines.length} things are`} still running.`,
        { modal: true, detail: `${lines.join("\n")}\n\n${one ? "It" : "They"} will stop.` },
        `${word} Anyway`,
      );
      if (!yes) return;
    }
    this.release(id);
    await vscode.commands.executeCommand(id, ...args);
  }

  async offerCutOff() {
    const byChat = new Map<string, Note[]>();
    for (const n of await this.notes.cutOff(() => processes(), folders(), Date.now())) byChat.set(n.chat, [...(byChat.get(n.chat) ?? []), n]);
    for (const [chat, list] of byChat) {
      const go = "Ask Claude to Carry On";
      void vscode.window.showWarningMessage(offer(list), go, "Not Now")
        .then((a) => (a === go ? openChat(chat, { text: carryOn(list), name: list[0].chatName }) : undefined))
        .then(undefined, (e) => vscode.window.showErrorMessage(`That chat did not open: ${e.message}`));
    }
  }
}
