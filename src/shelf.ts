import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { busy } from "./dialogs";
import { arranged, change, inside, ownSkills, Plugin, plugins, program, readme, skill, untitled } from "./shop";
import { best, fits, inDir, placeOf, raw, Shared, Skills } from "./skills";

const MOST = 50;

export interface Shelved {
  id: string;
  name: string;
  about?: string;
}
export interface Shelfful {
  id: "added" | "yours" | "shared";
  name: string;
  count: number;
  items: Shelved[];
  /** Said in place of the items, or below them when there are more. */
  note?: string;
}

/** What the page in the editor shows. */
interface Sheet {
  id: string;
  name: string;
  about: string;
  /** What is good to know, each with its name. */
  facts: [string, string][];
  /** Buttons, each with what the person should know before pressing it. */
  acts: { does: "change" | "code"; word: string; quiet?: boolean; note?: string }[];
  /** Markdown, and where its pictures lie. */
  text?: string;
  /** Said above the text, when it is not written for people. */
  title?: string;
  pictures?: (src: string) => string;
  /** The folder on this computer the pictures come from. */
  dir?: string;
  plugin?: Plugin;
  code?: string;
}

/** Skills and plugins: the list for the side panel, and the page about one of them in the editor. */
export class Shelf {
  private page?: vscode.WebviewPanel;
  private shown?: Sheet;

  constructor(private media: vscode.Uri, private skills: Skills, private changed: () => void) {}

  dispose() {
    this.page?.dispose();
  }

  async look(query: string): Promise<Shelfful[]> {
    const mine = best([...plugins(), ...ownSkills()], (p) => fits(query, p.name, `${p.about} ${p.kind}`));
    const row = ({ id, name, about }: Plugin) => ({ id, name, about });
    const group = (id: Shelfful["id"], name: string, all: Shelved[]): Shelfful => (
      { id, name, count: all.length, items: all.slice(0, MOST), note: all.length > MOST ? `Type more to see the other ${(all.length - MOST).toLocaleString()}.` : undefined });
    const groups = [group("added", "Added", mine.filter((p) => p.added).map(row)), group("yours", "Your marketplaces", mine.filter((p) => !p.added).map(row))];
    const shared = best(await this.skills.all(), (x) => fits(query, x.name, x.about));
    groups.push(group("shared", "GitHub", shared.map((x) => ({ id: idOf(x), name: x.name, about: x.about?.replace(MARKS, "") ?? `By ${x.repo.split("/")[0]}` }))));
    return groups.filter((g) => g.count || g.note);
  }

  async open(id: string) {
    const shared = id.startsWith("shared/") && (await this.skills.all()).find((x) => idOf(x) === id);
    if (shared) return this.fromGitHub(id, shared);
    const p = [...plugins(), ...ownSkills()].find((x) => x.id === id);
    if (!p) return;
    await this.show({
      id,
      name: p.name,
      about: p.about,
      facts: [["From", p.from ?? "Your Claude skills folder"], ["Kind", p.from ? p.kind : ""], ...(p.dir ? inside(p.dir) : []).map(([k, n]): [string, string] => [k, n.join(", ")])],
      acts: !p.from ? [] : [p.added
        ? { does: "change", word: "Remove", quiet: true, note: "New chats will no longer have it." }
        : { does: "change", word: "Add", note: "It can run programs on this computer, so add only what you trust." }],
      text: p.dir ? readme(p.dir) : "",
      title: p.from ? undefined : INSTRUCTIONS,
      dir: p.dir,
      plugin: p,
    });
  }

  /** How to use this extension: its README, with the videos the editor leaves out of an extension's own page. */
  async guide(dir: string) {
    const text = ["guide.md", "README.md"].map((f) => path.join(dir, f)).find((f) => fs.existsSync(f));
    if (text) await this.show({ id: "guide", name: "How to use Claude Chats", about: "", facts: [], acts: [], text: fs.readFileSync(text, "utf8").replace(/^# .*\n/, ""), dir });
  }

  /** Its author is named, and the text is shown only when its licence lets others pass it on. */
  private async fromGitHub(id: string, x: Shared) {
    const sheet: Sheet = {
      id,
      name: x.name,
      facts: [["From", `${x.repo} on GitHub`], ["Licence", x.licence ?? ""]],
      about: x.about ?? "Its author gave it no open licence, so its text can only be read on GitHub.",
      acts: [{ does: "code", word: "Open on GitHub", note: "Read it before you add it, and add only what you trust." }],
      code: placeOf(x),
    };
    await this.show(sheet);
    if (!x.licence) return;
    const md = await this.skills.text(x).catch(() => undefined);
    if (this.shown?.id !== id) return;
    if (md === undefined) return this.show({ ...sheet, title: INSTRUCTIONS, text: "The rest could not be fetched from GitHub. Check the connection and choose it again." });
    const { about, body } = skill(md);
    await this.show({ ...sheet, about: about || sheet.about, title: INSTRUCTIONS, text: body, pictures: (src) => raw(x.repo, path.posix.normalize(inDir(x, src))) });
  }

  private async show(s: Sheet) {
    this.shown = s;
    if (!this.page) {
      this.page = vscode.window.createWebviewPanel("claudeChats.skill", s.name, { viewColumn: vscode.ViewColumn.Active, preserveFocus: true });
      this.page.iconPath = vscode.Uri.joinPath(this.media, "icon.png");
      this.page.onDidDispose(() => (this.page = this.shown = undefined));
      this.page.webview.onDidReceiveMessage((m) => this.act(m?.does).catch((e) => vscode.window.showErrorMessage(`That did not work: ${e.message}`)));
    } else this.page.reveal(undefined, true);
    const { does, more, when } = arranged(s.about);
    const facts = [...s.facts, ["When to use it", when]].filter(([, text]) => text);
    const html = s.text ? String(await vscode.commands.executeCommand("markdown.api.render", untitled(s.text, s.name)).then(undefined, () => "")) : "";
    if (this.shown !== s || !this.page) return;
    const w = this.page.webview;
    this.page.title = s.name;
    w.options = { enableScripts: true, localResourceRoots: [this.media, ...(s.dir ? [vscode.Uri.file(s.dir)] : [])] };
    const at = (f: string) => w.asWebviewUri(vscode.Uri.joinPath(this.media, f)).toString();
    const picture = s.pictures ?? ((src) => w.asWebviewUri(vscode.Uri.file(path.join(s.dir ?? "", src))).toString());
    // Pictures that lie beside the text have to be pointed at from here.
    // The editor's own Markdown tools leave unseen marks at the start, which would keep the first heading at a distance.
    const body = html.replace(/^(\s*<span\b[^>]*aria-hidden="true"[^>]*><\/span>)+/, "").replace(/(<img[^>]*?\ssrc=")(?![a-z]+:|\/\/)([^"]+)/gi, (_, a, src) => a + picture(plain(src)));
    w.html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; form-action 'none'; img-src ${w.cspSource} https: data:; style-src ${w.cspSource}; script-src ${w.cspSource}">
<link rel="stylesheet" href="${at("skill.css")}">
</head>
<body>
<header>
<h1>${safe(s.name)}</h1>
<p class="does">${safe(does)}</p>
<p>${safe(more)}</p>
${s.acts.map((a) => `<div class="act"><button data-does="${a.does}"${a.quiet ? ' class="quiet"' : ""}>${safe(a.word)}</button>${a.note ? `<span>${safe(a.note)}</span>` : ""}</div>`).join("\n")}
</header>
${facts.length ? `<dl>${facts.map(([k, text]) => `<dt>${k}</dt><dd>${safe(text)}</dd>`).join("")}</dl>` : ""}
<article>${s.title && body ? `<h6>${s.title}</h6>` : ""}${body}</article>
<script src="${at("skill.js")}"></script>
</body>
</html>`;
  }

  private async act(does: unknown) {
    const s = this.shown;
    if (!s) return;
    if (does === "code" && s.code) return void (await vscode.env.openExternal(vscode.Uri.parse(s.code)));
    const p = s.plugin;
    if (does !== "change" || !p) return;
    const claude = program(vscode.extensions.getExtension("anthropic.claude-code")?.extensionPath);
    await busy(`${p.added ? "Removing" : "Adding"} ${p.name}`, () => change(p.added ? "uninstall" : "install", p.id, claude));
    void vscode.window.showInformationMessage(`${p.name} ${p.added ? "removed" : "added"}. New chats will pick this up.`);
    this.changed();
    if (this.page && this.shown === s) await this.open(p.id);
  }
}

/** Signs that make words strong or slanted, which a plain line does not need. */
const MARKS = /\*\*|`/g;
const INSTRUCTIONS = "Instructions for Claude";
const idOf = (x: Shared) => `shared/${x.repo}/${x.dir}`;
const plain = (src: string) => {
  try {
    return decodeURI(src);
  } catch {
    return src;
  }
};
const safe = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
