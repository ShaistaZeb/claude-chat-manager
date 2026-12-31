import * as vscode from "vscode";
import type { Snapshot } from "./probe";
import { screen } from "./words";

/** The side panel: every open chat and what runs under it. */
export class Panel implements vscode.WebviewViewProvider {
  private view?: vscode.WebviewView;
  private last?: Snapshot;

  constructor(private root: vscode.Uri, private opened: () => void) {}

  get visible() {
    return this.view?.visible ?? false;
  }

  show(snap: Snapshot) {
    this.last = snap;
    if (this.visible) void this.view!.webview.postMessage(screen(snap));
  }

  resolveWebviewView(v: vscode.WebviewView) {
    this.view = v;
    const media = vscode.Uri.joinPath(this.root, "media");
    v.webview.options = { enableScripts: true, localResourceRoots: [media] };
    v.webview.onDidReceiveMessage((m) => {
      if (m.ready) {
        if (this.last) this.show(this.last);
        this.opened();
      }
      // Only logs from the latest look can be opened, whatever the page asks for.
      const log = m.open && this.last?.sessions.flatMap((s) => s.jobs).find((j) => j.id === m.open)?.log;
      if (log) vscode.window.showTextDocument(vscode.Uri.file(log), { preview: true }).then(undefined, (e) => vscode.window.showErrorMessage(`That log did not open: ${e.message}`));
    });
    v.onDidChangeVisibility(() => v.visible && this.opened());
    v.onDidDispose(() => (this.view = undefined));
    const at = (f: string) => v.webview.asWebviewUri(vscode.Uri.joinPath(media, f)).toString();
    const from = v.webview.cspSource;
    v.webview.html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${from}; font-src ${from}; script-src ${from}">
<link rel="stylesheet" href="${at("view.css")}">
</head>
<body><main id="main"></main><script src="${at("view.js")}"></script></body>
</html>`;
  }
}
