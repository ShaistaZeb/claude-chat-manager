import * as vscode from "vscode";
import { about, BIN, clear, find, many, Pile, size, where } from "./cleanup";
import { showPage } from "./page";
import { change, Plugin, plugins, program } from "./shop";

const busy = <T>(title: string, run: () => Promise<T>) =>
  Promise.resolve(vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title }, run));

export async function cleanUp() {
  const at = where(vscode.workspace.getConfiguration("kettle").get<string[]>("keep", []));
  const piles = await busy("Looking for leftovers", () => find(at));
  if (!piles.length) {
    void vscode.window.showInformationMessage("Nothing to clean up.");
    return;
  }
  const picked = await choose(piles);
  if (!picked?.length) return;
  const gone = picked.some((p) => p.items.length && !p.trash);
  const detail = picked.map((p) => `${p.title}: ${about(p)}`).join("\n") + (gone ? `\n\nWhat does not go to the ${BIN} is deleted for good.` : "");
  if (!(await vscode.window.showWarningMessage("Clean these up?", { modal: true, detail }, "Clean Up"))) return;
  const done = await busy("Cleaning up", () => clear(picked, at, (p) => vscode.workspace.fs.delete(vscode.Uri.file(p), { recursive: true, useTrash: true })));
  const parts = [
    done.bytes && `${size(done.bytes)} cleared`,
    done.trashed && `${size(done.trashed)} moved to the ${BIN}`,
    done.browsers && `${many(done.browsers, "browser")} closed`,
    done.kept && `${many(done.kept, "item")} kept because ${done.kept === 1 ? "it is" : "they are"} in use`,
  ].filter(Boolean);
  void vscode.window.showInformationMessage(`${parts.join(", ") || "Nothing was left to clear"}.`);
}

/** The list of piles, all ticked, with a button on each that shows exactly what is in it. */
function choose(piles: Pile[]): Promise<Pile[] | undefined> {
  const box = vscode.window.createQuickPick<vscode.QuickPickItem & { pile: Pile }>();
  const list = { iconPath: new vscode.ThemeIcon("list-unordered"), tooltip: "Show what is in it" };
  box.title = "Clean up leftovers";
  box.placeholder = "Untick anything you want to keep";
  box.canSelectMany = true;
  box.ignoreFocusOut = true;
  box.items = piles.map((pile) => ({ label: pile.title, description: about(pile), pile, buttons: pile.items.length ? [list] : [] }));
  box.selectedItems = box.items;
  box.onDidTriggerItemButton(async ({ item }) => {
    const content = item.pile.items.map((i) => `${size(i.bytes).padStart(8)}  ${i.path}`).join("\n");
    await showPage(item.pile.title, content, { preview: true, preserveFocus: true });
  });
  return new Promise((ok) => {
    box.onDidAccept(() => {
      ok(box.selectedItems.map((i) => i.pile));
      box.hide();
    });
    box.onDidHide(() => {
      ok(undefined);
      box.dispose();
    });
    box.show();
  });
}

export async function add() {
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
  const from = p.id.slice(p.id.lastIndexOf("@") + 1);
  const yes = await vscode.window.showWarningMessage(
    `${word} ${p.name}?`,
    { modal: true, detail: p.added ? "New chats will no longer have it." : `${p.about}\n\nFrom ${from}. A plugin can run programs on this computer, so add only ones you trust.`.trim() },
    word,
  );
  if (!yes) return;
  const claude = program(vscode.extensions.getExtension("anthropic.claude-code")?.extensionPath);
  await busy(`${p.added ? "Removing" : "Adding"} ${p.name}`, () => change(p.added ? "uninstall" : "install", p.id, claude));
  void vscode.window.showInformationMessage(`${p.name} ${p.added ? "removed" : "added"}. New chats will pick this up.`);
}
