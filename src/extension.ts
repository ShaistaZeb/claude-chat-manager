import * as vscode from "vscode";
import { Probe, Snapshot } from "./probe";
import { screen, statusBar } from "./words";

const SEEN = 3_000;
const HIDDEN = 10_000;

export function activate(context: vscode.ExtensionContext) {
  const probe = new Probe();
  const bar = vscode.window.createStatusBarItem("claudeProgress", vscode.StatusBarAlignment.Left, 0);
  bar.name = "Claude Progress";
  bar.command = "claudeProgress.show";
  let view: vscode.WebviewView | undefined;
  let last: Snapshot | undefined;
  let timer: NodeJS.Timeout | undefined;
  let looking = false;
  let stopped = false;

  const show = () => {
    if (last && view?.visible) view.webview.postMessage(screen(last));
  };
  const tick = async () => {
    if (looking || stopped) return;
    looking = true;
    clearTimeout(timer);
    try {
      last = await probe.look();
      const { text, tip } = statusBar(last);
      bar.text = `$(pulse) ${text}`;
      bar.tooltip = tip;
      bar.show();
      show();
    } catch (e) {
      console.error("Claude Progress", e);
    } finally {
      looking = false;
      if (!stopped) timer = setTimeout(tick, view?.visible ? SEEN : HIDDEN);
    }
  };

  context.subscriptions.push(
    bar,
    { dispose: () => { stopped = true; clearTimeout(timer); } },
    vscode.commands.registerCommand("claudeProgress.show", () => vscode.commands.executeCommand("claudeProgress.view.focus")),
    vscode.window.registerWebviewViewProvider("claudeProgress.view", {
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
