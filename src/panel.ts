import * as vscode from "vscode";
import type { Finder, Place } from "./find";
import type { Snapshot } from "./probe";
import type { Shelf } from "./shelf";
import type { Closed } from "./search";
import { screen } from "./words";

type Tab = "chats" | "skills" | "servers";
interface Heard {
  ready?: boolean;
  warm?: boolean;
  typed?: Record<Tab, string>;
  tab?: Tab;
  find?: string;
  fresh?: boolean;
  /** The whole registry should be searched, not only the list. */
  every?: boolean;
  n?: number;
  chat?: string;
  skill?: string;
  open?: string;
}

/** The side panel: chats, skills and MCP servers, each with a search box over sections that fold like the editor's own. */
export class Panel implements vscode.WebviewViewProvider {
  private view?: vscode.WebviewView;
  private last?: Snapshot;
  private closed: Closed[] = [];
  private found: Place[] = [];
  private focusNext?: Tab;
  /** Where the person was, put back when a hidden panel is shown again. */
  private typed: Record<Tab, string> = { chats: "", skills: "", servers: "" };
  private tab: Tab = "chats";

  constructor(private root: vscode.Uri, private finder: Finder, private shelf: Shelf, private opened: () => void) {}

  get visible() {
    return this.view?.visible ?? false;
  }

  show(snap: Snapshot, closed = this.closed) {
    [this.last, this.closed] = [snap, closed];
    if (this.visible) this.send(screen(snap, closed));
  }

  /** Opens the panel with the cursor in the search box. */
  async search(tab: Tab) {
    this.focusNext = tab;
    await vscode.commands.executeCommand("claudeChats.view.focus");
    this.focus();
  }

  private focus() {
    if (!this.focusNext || !this.view) return;
    this.view.show(false);
    this.send({ focus: this.focusNext });
  }

  /** Something was added or removed. */
  again() {
    this.send({ again: true });
  }

  private send(m: object) {
    void this.view?.webview.postMessage(m);
  }

  private async hear(m: Heard) {
    if (m.ready) {
      if (this.last) this.show(this.last);
      if (this.tab !== "chats" || this.typed.chats) this.send({ typed: this.typed, tab: this.tab });
      this.focus();
      this.opened();
    }
    if (m.warm) {
      this.focusNext = undefined;
      if (this.tab === "chats") await this.finder.warm();
    }
    if (m.typed && m.tab) [this.typed, this.tab] = [m.typed, m.tab];
    if (m.tab === "skills" && m.find !== undefined) this.send({ n: m.n, shelf: { groups: await this.shelf.look(m.find) } });
    if (m.tab === "servers" && m.find !== undefined) this.send({ n: m.n, shelf: { groups: await this.shelf.servers(m.find, m.every) } });
    if (m.tab === "chats" && m.find) {
      try {
        const list = await this.finder.find(m.find, m.fresh);
        this.found = list;
        this.send({ n: m.n, list });
      } catch (e) {
        this.send({ n: m.n, list: [], error: `Search did not work: ${e instanceof Error ? e.message : e}` });
      }
    }
    if (m.skill) await this.shelf.open(m.skill);
    // Only chats and logs we have shown can be opened, whatever the page asks for.
    if (m.chat) {
      const chat = this.found.find((c) => c.id === m.chat) ?? this.last?.sessions.filter((s) => s.id === m.chat).map((s) => ({ id: s.id, title: s.name, cwd: s.cwd }))[0] ?? this.closed.find((c) => c.id === m.chat);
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
<div id="top">
<div id="tabs" role="tablist"><button role="tab" data-tab="chats" aria-selected="true">Chats</button><button role="tab" data-tab="skills" aria-selected="false" tabindex="-1">Skills</button><button role="tab" data-tab="servers" aria-selected="false" tabindex="-1">MCP</button></div>
<div id="find"><div id="field">
<input id="q" type="text" placeholder="Search your chats" aria-label="Search your chats" role="combobox" aria-expanded="false" aria-controls="hits" autocomplete="off" spellcheck="false">
<button id="clear" class="icon" title="Clear" aria-label="Clear" hidden><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4.5 4.5 7 7m0-7-7 7"/></svg></button>
</div></div>
</div>
<div id="hits" role="listbox" aria-label="Chats found" hidden></div>
<div id="shelf" role="listbox" aria-label="Found" hidden></div>
<main id="now"></main>
<p id="say" role="status" hidden></p>
<template id="arrow"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m3.5 6 4.5 4.5L12.5 6"/></svg></template>
<template id="log"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 4.5h9M3.5 8h9M3.5 11.5h5.5"/></svg></template>
<script src="${at("view.js")}"></script>
</body>
</html>`;
  }
}
