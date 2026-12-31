import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { busy } from "./dialogs";
import { change, inside, ownSkills, Plugin, plugins, program, readme, skill } from "./shop";
import { best, Catalogue, fits, pageOf, raw, SITE } from "./skills";

const MOST = 50;

export interface Shelved {
  id: string;
  name: string;
  about?: string;
}
export interface Shelfful {
  id: "added" | "yours" | "site";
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
  from: string;
  about: string;
  /** Buttons, each with what the person should know before pressing it. */
  acts: { does: "change" | "code" | "site"; word: string; quiet?: boolean; note?: string }[];
  has?: [string, string[]][];
  /** Markdown, and where its pictures lie. */
  text?: string;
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

  constructor(private media: vscode.Uri, private site: Catalogue, private changed: () => void) {}

  dispose() {
    this.page?.dispose();
  }

  async look(query: string): Promise<Shelfful[]> {
    const mine = best([...plugins(), ...ownSkills()], (p) => fits(query, p.name, `${p.about} ${p.kind}`));
    const row = ({ id, name, about }: Plugin) => ({ id, name, about });
    const group = (id: Shelfful["id"], name: string, all: Shelved[]): Shelfful => (
      { id, name, count: all.length, items: all.slice(0, MOST), note: all.length > MOST ? `Type more to see the other ${(all.length - MOST).toLocaleString()}.` : undefined });
    const groups = [group("added", "Added", mine.filter((p) => p.added).map(row)), group("yours", "Your marketplaces", mine.filter((p) => !p.added).map(row))];
    try {
      groups.push(group("site", SITE, best(await this.site.all(), (n) => fits(query, n)).map((n) => ({ id: `site/${n}`, name: n }))));
    } catch {
      groups.push({ id: "site", name: SITE, count: 0, items: [], note: `${SITE} did not answer. Check the connection and try again.` });
    }
    return groups.filter((g) => g.count || g.note);
  }

  async open(id: string) {
    if (id.startsWith("site/")) return this.fromSite(id, id.slice(5));
    const p = [...plugins(), ...ownSkills()].find((x) => x.id === id);
    if (!p) return;
    await this.show({
      id,
      name: p.name,
      from: [p.from ? `From ${p.from}` : "In your Claude skills folder", p.from && p.kind].filter(Boolean).join(", "),
      about: p.about,
      acts: !p.from ? [] : [p.added
        ? { does: "change", word: "Remove", quiet: true, note: "New chats will no longer have it." }
        : { does: "change", word: "Add", note: "It can run programs on this computer, so add only what you trust." }],
      has: p.dir ? inside(p.dir) : [],
      text: p.dir ? readme(p.dir) : "",
      dir: p.dir,
      plugin: p,
    });
  }

  /** How to use this extension: its README, with the videos the editor leaves out of an extension's own page. */
  async guide(dir: string) {
    const text = ["guide.md", "README.md"].map((f) => path.join(dir, f)).find((f) => fs.existsSync(f));
    if (text) await this.show({ id: "guide", name: "How to use Claude Chats", from: "", about: "", acts: [], text: fs.readFileSync(text, "utf8").replace(/^# .*\n/, ""), dir });
  }

  /** The site does not let programs read its pages, so the words come from the author's own repository. */
  private async fromSite(id: string, name: string) {
    const site = { does: "site", quiet: true } as const;
    await this.show({ id, name, from: `On ${SITE}`, about: "Getting its description", acts: [] });
    let missing = `No description could be found outside ${SITE}.`;
    const found = await this.site.source(name).catch(() => {
      missing = "Its description could not be fetched. Check the connection and choose it again.";
      return undefined;
    });
    if (this.shown?.id !== id) return;
    if (!found) return this.show({ id, name, from: `On ${SITE}`, about: missing, acts: [{ ...site, word: "Open its page", note: ADVERTS }] });
    const { about, body } = skill(found.md);
    await this.show({
      id,
      name,
      from: `From ${found.repo} on GitHub`,
      about,
      acts: [{ does: "code", word: "Open on GitHub" }, { ...site, word: `Open on ${SITE}`, note: ADVERTS }],
      text: body,
      pictures: (src) => raw(found.repo, path.posix.join(found.dir, src)),
      code: `https://github.com/${found.repo}/tree/HEAD/${found.dir}`,
    });
  }

  private async show(s: Sheet) {
    this.shown = s;
    if (!this.page) {
      this.page = vscode.window.createWebviewPanel("claudeChats.skill", s.name, { viewColumn: vscode.ViewColumn.Active, preserveFocus: true });
      this.page.iconPath = vscode.Uri.joinPath(this.media, "icon.png");
      this.page.onDidDispose(() => (this.page = this.shown = undefined));
      this.page.webview.onDidReceiveMessage((m) => this.act(m?.does).catch((e) => vscode.window.showErrorMessage(`That did not work: ${e.message}`)));
    } else this.page.reveal(undefined, true);
    const html = s.text ? String(await vscode.commands.executeCommand("markdown.api.render", s.text).then(undefined, () => "")) : "";
    if (this.shown !== s || !this.page) return;
    const w = this.page.webview;
    this.page.title = s.name;
    w.options = { enableScripts: true, localResourceRoots: [this.media, ...(s.dir ? [vscode.Uri.file(s.dir)] : [])] };
    const at = (f: string) => w.asWebviewUri(vscode.Uri.joinPath(this.media, f)).toString();
    const picture = s.pictures ?? ((src) => w.asWebviewUri(vscode.Uri.file(path.join(s.dir ?? "", src))).toString());
    // Pictures that lie beside the text have to be pointed at from here.
    const body = html.replace(/(<img[^>]*?\ssrc=")(?![a-z]+:|\/\/)([^"]+)/gi, (_, a, src) => a + picture(plain(src)));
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
<p class="from">${safe(s.from)}</p>
<p class="about">${safe(s.about)}</p>
${s.acts.map((a) => `<div class="act"><button data-does="${a.does}"${a.quiet ? ' class="quiet"' : ""}>${safe(a.word)}</button>${a.note ? `<span>${safe(a.note)}</span>` : ""}</div>`).join("\n")}
</header>
${s.has?.length ? `<dl>${s.has.map(([k, n]) => `<dt>${k}</dt><dd>${safe(n.join(", "))}</dd>`).join("")}</dl>` : ""}
<article>${body}</article>
<script src="${at("skill.js")}"></script>
</body>
</html>`;
  }

  private async act(does: unknown) {
    const s = this.shown;
    if (!s) return;
    if (does === "site") return visit(pageOf(s.name));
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

const ADVERTS = "That site shows adverts. One looks like a robot check: do not press it.";
const plain = (src: string) => {
  try {
    return decodeURI(src);
  } catch {
    return src;
  }
};
const safe = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

/** The skill's own page, inside the editor where it has a browser, or in the person's browser. */
async function visit(url: string) {
  const command = "workbench.action.browser.open";
  if ((await vscode.commands.getCommands(true)).includes(command)) await vscode.commands.executeCommand(command, url);
  else await vscode.env.openExternal(vscode.Uri.parse(url));
}
