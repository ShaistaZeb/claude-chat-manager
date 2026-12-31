import * as vscode from "vscode";

const SCHEME = "claude-chats";
const texts = new Map<string, string>();

/** Pages to read only: nothing to save, and no question about it when they are closed. */
export const pages = () =>
  vscode.Disposable.from(
    vscode.workspace.registerTextDocumentContentProvider(SCHEME, { provideTextDocumentContent: (uri) => texts.get(uri.toString()) ?? "" }),
    vscode.workspace.onDidCloseTextDocument((d) => texts.delete(d.uri.toString())),
  );

let n = 0;
export async function showPage(name: string, text: string, options?: vscode.TextDocumentShowOptions) {
  // The number keeps two pages of the same name apart. The name must stay a plain file name.
  const uri = vscode.Uri.from({ scheme: SCHEME, path: `/${++n}/${name.replace(/[\\/:*?"<>|\s]+/g, " ").trim()}` });
  texts.set(uri.toString(), text);
  await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(uri), options);
}
