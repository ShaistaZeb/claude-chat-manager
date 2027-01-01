import { randomBytes } from "crypto";
import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { raw } from "./daily";
import { busy } from "./dialogs";
import { folders } from "./find";
import { add, already, Listed, maker, Mine, mine, ranked, remove, Server, Servers, shown, Way } from "./servers";
import { arranged, change, inside, ownSkills, Plugin, plugins, program, readme, skill, untitled } from "./shop";
import { best, fits, inDir, placeOf, Shared, Skills } from "./skills";

const MOST = 50;

export interface Shelved {
  id: string;
  name: string;
  about?: string;
  /** Who made it, where names alone could mislead. */
  by?: string;
}
export interface Shelfful {
  id: "added" | "yours" | "shared" | "mine" | "registry";
  name: string;
  count: number;
  items: Shelved[];
  /** Said in place of the items, or below them when there are more. */
  note?: string;
  /** Offers to look further than the list. */
  every?: string;
}

/** What the page in the editor shows. */
interface Sheet {
  id: string;
  name: string;
  about: string;
  /** What is good to know, each with its name. */
  facts: [string, string][];
  /** Buttons, each with what the person should know before pressing it. They open a page, or change something and say what was done. */
  acts: { word: string; quiet?: boolean; note?: string; opens?: string; does?: () => Promise<string | undefined> }[];
  /** Markdown, and where its pictures lie. */
  text?: string;
  /** Said above the text, when it is not written for people. */
  title?: string;
  pictures?: (src: string) => string;
  /** The folder on this computer the pictures come from. */
  dir?: string;
}

/** Skills and plugins: the list for the side panel, and the page about one of them in the editor. */
export class Shelf {
  private page?: vscode.WebviewPanel;
  private shown?: Sheet;

  constructor(private media: vscode.Uri, private skills: Skills, private registry: Servers, private changed: () => void) {}

  dispose() {
    this.page?.dispose();
  }

  async look(query: string): Promise<Shelfful[]> {
    const mine = best([...plugins(), ...ownSkills()], (p) => fits(query, p.name, `${p.about} ${p.kind}`));
    const row = ({ id, name, about }: Plugin) => ({ id, name, about });
    const groups = [group("added", "Added", mine.filter((p) => p.added).map(row)), group("yours", "Your marketplaces", mine.filter((p) => !p.added).map(row))];
    const shared = best(await this.skills.all(), (x) => fits(query, x.name, x.about));
    groups.push(group("shared", "GitHub", shared.map((x) => ({ id: idOf(x), name: x.name, about: x.about?.replace(MARKS, "") ?? `By ${x.repo.split("/")[0]}` }))));
    return groups.filter((g) => g.count);
  }

  /** MCP servers: the ones Claude has, and the ones in the registry. */
  async servers(query: string, every = false): Promise<Shelfful[]> {
    const { total, servers } = await this.registry.all();
    const own = [
      ...mine(folders()).map((m) => ({ id: m.id, name: m.name, about: `${m.online ? "Online" : "On this computer"}${m.dir ? `, only in ${path.basename(m.dir)}` : ""}` })),
      ...plugins().filter((p) => p.added && p.dir).flatMap((p) => (inside(p.dir!).find(([k]) => k === "MCP servers")?.[1] ?? []).map((name) => ({ id: p.id, name, about: `Comes with the plugin ${p.name}` }))),
    ];
    const row = ({ id, name, about }: Listed) => ({ id: `registry/${id}`, name, about, by: maker(id) });
    const found = every ? await this.registry.everywhere(query) : ranked(query, servers);
    const all = group("registry", "MCP Registry", found.map(row));
    if (!every && query.trim().length > 2) all.every = `Search all ${total.toLocaleString()} servers in the registry for "${query.trim()}"`;
    else if (every && !found.length) all.note = "No server in the registry has that in its name.";
    return [group("mine", "Yours", best(own, (m) => fits(query, m.name, m.about))), all].filter((g) => g.count || g.note || g.every);
  }

  async open(id: string) {
    const shared = id.startsWith("shared/") && (await this.skills.all()).find((x) => idOf(x) === id);
    if (shared) return this.fromGitHub(id, shared);
    if (id.startsWith("registry/")) return this.fromRegistry(id);
    const own = mine(folders()).find((m) => m.id === id);
    if (own) return this.show({
      id, name: own.name, about: "",
      facts: [["Kind", "MCP server"], ["Runs", own.online ? "Online" : "On this computer"], ["Works in", own.dir ?? "All your projects"], ["Settings", "Not shown here, because they can hold passwords."]],
      acts: [this.leave(own)],
    });
    const p = [...plugins(), ...ownSkills()].find((x) => x.id === id);
    if (!p) return;
    await this.show({
      id,
      name: p.name,
      about: p.about,
      facts: [["From", p.from ?? "Your Claude skills folder"], ["Kind", p.from ? p.kind : ""], ...(p.dir ? inside(p.dir) : []).map(([k, n]): [string, string] => [k, n.join(", ")])],
      acts: !p.from ? [] : [p.added
        ? { does: () => this.plug(p), word: "Remove", quiet: true, note: "New chats will no longer have it." }
        : { does: () => this.plug(p), word: "Add", note: "It can run programs on this computer, so add only what you trust." }],
      text: p.dir ? readme(p.dir) : "",
      title: p.from ? undefined : INSTRUCTIONS,
      dir: p.dir,
    });
  }

  private async plug(p: Plugin) {
    await busy(`${p.added ? "Removing" : "Adding"} ${p.name}`, () => change(p.added ? "uninstall" : "install", p.id, exe()));
    return `${p.name} ${p.added ? "removed" : "added"}. New chats will pick this up.`;
  }

  /** What the registry says about a server now, with a button that adds it. */
  private async fromRegistry(id: string) {
    const s = await busy("Asking the MCP Registry", () => this.registry.one(id.slice("registry/".length)));
    if (!s) throw new Error("The MCP Registry no longer has it");
    const have = already(s, folders());
    const runs = s.ways.map((w) => {
      const needs = w.inputs.filter((i) => i.required).map((i) => i.key).join(", ");
      return `${w.where === "online" ? `Online, at ${w.word}` : `On this computer, with ${w.word}`}${needs && `. It asks for ${needs}`}`;
    });
    const act = have ? this.leave(have) : { word: "Add", does: () => this.join(s), note: "You see exactly what it runs before you say yes. Add only what you trust." };
    await this.show({
      id, name: s.name, about: s.about,
      facts: [
        ["Kind", "MCP server"], ["Made by", s.maker], ["Runs", runs.join("\n")],
        ["Version", [s.version, s.updated && new Date(s.updated).toLocaleDateString(undefined, { dateStyle: "long" })].filter(Boolean).join(", ")], ["From", "Official MCP Registry"],
        ["Note", s.gone ? "The registry or its maker has withdrawn it." : s.ways.length ? "" : "Claude Code cannot start it by itself. Its own page says how to set it up."],
      ],
      acts: [...(have || (s.ways.length && !s.gone) ? [act] : []), ...(s.site ? [{ word: "Open website", quiet: true, opens: s.site }] : []), ...(s.code ? [{ word: "Open its code", quiet: true, opens: s.code }] : [])],
    });
  }

  /** Asks what it needs, shows what will run, and adds it only after a yes. */
  private async join(s: Server): Promise<string | undefined> {
    const way = s.ways.length < 2 ? s.ways[0] : (await vscode.window.showQuickPick(
      s.ways.map((w) => ({ label: w.where === "online" ? "Online" : `On this computer, with ${w.word}`, detail: shown(w, blank(w)), w })), { title: `Add ${s.name}`, placeHolder: "Where should it run?" }))?.w;
    if (!way) return;
    const extra = way.inputs.filter((i) => !i.required);
    const more = !extra.length ? [] : await vscode.window.showQuickPick(extra.map((i) => ({ label: i.key, detail: i.about, i })), { title: `Add ${s.name}`, placeHolder: "Tick anything else you want to set, or go on without", canPickMany: true, matchOnDetail: true, ignoreFocusOut: true });
    if (!more) return;
    const values: Record<string, string> = {};
    for (const i of [...way.inputs.filter((x) => x.required), ...more.map((m) => m.i)]) {
      const how = { title: `Add ${s.name}: ${i.key}`, ignoreFocusOut: true };
      const v = i.choices ? await vscode.window.showQuickPick(i.choices, { ...how, placeHolder: i.about })
        : await vscode.window.showInputBox({ ...how, prompt: i.about, value: i.preset, password: i.secret, validateInput: (x) => (x.trim() ? undefined : "It needs a value here.") });
      if (v === undefined) return;
      values[i.key] = v.trim();
    }
    const set = Object.keys(values);
    const detail = [`${way.where === "online" ? "Claude Code will connect to" : "Claude Code will run this on your computer"}:\n${shown(way, values)}`,
      set.length && `With what you filled in: ${set.join(", ")}. Claude Code keeps this in its settings on this computer.`,
      `Made by ${s.maker}. ${way.where === "online" ? "It sees what Claude sends it" : `It can do what any program can, and needs ${way.word}`}. All your projects will have it.`].filter(Boolean).join("\n\n");
    if (!(await vscode.window.showWarningMessage(`Add ${s.name} to Claude Code?`, { modal: true, detail }, "Add"))) return;
    const name = await busy(`Adding ${s.name}`, () => add(s, way, values, folders(), exe()));
    return `${s.name} added as "${name}". Open a new chat to use it.${way.where === "online" ? " If it needs you to sign in, type /mcp there." : ""}`;
  }

  /** The button that takes a server out of Claude's settings. */
  private leave(m: Mine): Sheet["acts"][number] {
    return { word: "Remove", quiet: true, note: "New chats will no longer have it.", does: async () => {
      const detail = `Its settings are deleted, with any key in them.${m.scope === "project" ? " They are in this project's .mcp.json, so everybody who works on the project loses it." : ""}`;
      if (!(await vscode.window.showWarningMessage(`Remove ${m.name} from Claude Code?`, { modal: true, detail }, "Remove"))) return;
      await busy(`Removing ${m.name}`, () => remove(m, exe()));
      return `${m.name} removed.`;
    } };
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
      acts: [{ opens: placeOf(x), word: "Open on GitHub", note: "Read it before you add it, and add only what you trust." }],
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
      this.page.webview.onDidReceiveMessage((m) => this.act(m?.act).catch((e) => vscode.window.showErrorMessage(`That did not work: ${e.message}`)));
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
    // The text comes from strangers. Only our own two files may run or style anything here.
    const nonce = randomBytes(18).toString("base64");
    w.html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; form-action 'none'; img-src ${w.cspSource} https: data:; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'">
<link rel="stylesheet" nonce="${nonce}" href="${at("skill.css")}">
</head>
<body>
<header>
<h1>${safe(s.name)}</h1>
<p class="does">${safe(does)}</p>
<p>${safe(more)}</p>
${s.acts.map((a, i) => `<div class="act"><button data-act="${i}" class="${a.quiet ? "quiet" : ""}${a.does ? " change" : ""}">${safe(a.word)}</button>${a.note ? `<span>${safe(a.note)}</span>` : ""}</div>`).join("\n")}
</header>
${facts.length ? `<dl>${facts.map(([k, text]) => `<dt>${k}</dt><dd>${safe(text)}</dd>`).join("")}</dl>` : ""}
<article>${s.title && body ? `<h6>${s.title}</h6>` : ""}${body}</article>
<script nonce="${nonce}" src="${at("skill.js")}"></script>
</body>
</html>`;
  }

  private async act(n: unknown) {
    const s = this.shown;
    const a = s?.acts[Number(n)];
    if (!s || !a) return;
    if (a.opens) return void (await vscode.env.openExternal(vscode.Uri.parse(a.opens)));
    let done: string | undefined;
    try {
      done = await a.does?.();
    } finally {
      if (!done) void this.page?.webview.postMessage({ again: true }); // the button can be pressed again
    }
    if (!done) return;
    void vscode.window.showInformationMessage(done);
    this.changed();
    if (!this.page || this.shown !== s) return;
    if (s.id.startsWith("mine/")) this.page.dispose();
    else await this.open(s.id);
  }
}

const exe = () => program(vscode.extensions.getExtension("anthropic.claude-code")?.extensionPath);
const group = (id: Shelfful["id"], name: string, all: Shelved[]): Shelfful => (
  { id, name, count: all.length, items: all.slice(0, MOST), note: all.length > MOST ? `Type more to see the other ${(all.length - MOST).toLocaleString()}.` : undefined });
/** What is still to be filled in, named. */
const blank = (w: Way) => Object.fromEntries(w.inputs.filter((i) => i.required).map((i) => [i.key, `(${i.key})`]));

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
