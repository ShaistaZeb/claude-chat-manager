import * as vscode from "vscode";
import type { Finder, Place } from "./find";
import type { Snapshot } from "./probe";
import { screen } from "./words";

/** The side panel: search on top, then the open chats in sections that fold, like the editor's own panels. */
export class Panel implements vscode.WebviewViewProvider {
  private view?: vscode.WebviewView;
  private last?: Snapshot;
  private found: Place[] = [];
  private focusNext = false;
  /** What was typed, put back when a hidden panel is shown again. */
  private query = "";

  constructor(private root: vscode.Uri, private finder: Finder, private opened: () => void) {}

  get visible() {
    return this.view?.visible ?? false;
  }

  show(snap: Snapshot) {
    this.last = snap;
    if (this.visible) this.send(screen(snap));
  }

  /** Opens the panel with the cursor in the search box. */
  async search() {
    this.focusNext = true;
    await vscode.commands.executeCommand("kettle.view.focus");
    this.focus();
  }

  private focus() {
    if (!this.focusNext || !this.view) return;
    this.view.show(false);
    this.send({ focus: true });
  }

  private send(m: object) {
    void this.view?.webview.postMessage(m);
  }

  private async hear(m: { ready?: boolean; warm?: boolean; find?: string; fresh?: boolean; n?: number; chat?: string; open?: string }) {
    if (m.ready) {
      if (this.last) this.show(this.last);
      if (this.query) this.send({ query: this.query });
      this.focus();
      this.opened();
    }
    if (m.warm) {
      this.focusNext = false;
      await this.finder.warm();
    }
    if (m.find !== undefined) this.query = m.find;
    if (m.find) {
      try {
        const list = await this.finder.find(m.find, m.fresh);
        this.found = list;
        this.send({ n: m.n, list });
      } catch (e) {
        this.send({ n: m.n, list: [], error: `Search did not work: ${e instanceof Error ? e.message : e}` });
      }
    }
    // Only chats and logs we have shown can be opened, whatever the page asks for.
    if (m.chat) {
      const chat = this.found.find((c) => c.id === m.chat) ?? this.last?.sessions.filter((s) => s.id === m.chat).map((s) => ({ id: s.id, title: s.name, cwd: s.cwd }))[0];
      if (chat) await this.finder.open(chat);
    }
    const log = m.open && this.last?.sessions.flatMap((s) => s.jobs).find((j) => j.id === m.open)?.log;
    if (log) await vscode.window.showTextDocument(vscode.Uri.file(log), { preview: true });
  }

  resolveWebviewView(v: vscode.WebviewView) {
    this.view = v;
    const media = vscode.Uri.joinPath(this.root, "media");
    v.webview.options = { enableScripts: true, localResourceRoots: [media] };
    v.webview.onDidReceiveMessage((m) => this.hear(m).catch((e) => vscode.window.showErrorMessage(`That did not open: ${e.message}`)));
    v.onDidChangeVisibility(() => v.visible && this.opened());
    v.onDidDispose(() => (this.view = undefined));
    const at = (f: string) => v.webview.asWebviewUri(vscode.Uri.joinPath(media, f)).toString();
    const from = v.webview.cspSource;
    v.webview.html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${from}; script-src ${from}">
<link rel="stylesheet" href="${at("view.css")}">
</head>
<body>
<div id="find"><div id="field">
<input id="q" type="text" placeholder="Search your chats" aria-label="Search your chats" role="combobox" aria-expanded="false" aria-controls="hits" autocomplete="off" spellcheck="false">
<button id="clear" class="icon" title="Clear" aria-label="Clear" hidden><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4.5 4.5 7 7m0-7-7 7"/></svg></button>
</div></div>
<div id="hits" role="listbox" aria-label="Chats found" hidden></div>
<main id="now"></main>
<p id="say" role="status" hidden></p>
<template id="arrow"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m3.5 6 4.5 4.5L12.5 6"/></svg></template>
<template id="log"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 4.5h9M3.5 8h9M3.5 11.5h5.5"/></svg></template>
<script src="${at("view.js")}"></script>
</body>
</html>`;
  }
}
