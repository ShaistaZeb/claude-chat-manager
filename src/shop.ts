import { execFile } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { claudeHome, homeEnv } from "./system";

export interface Plugin {
  id: string;
  name: string;
  about: string;
  kind: string;
  added: boolean;
  /** The marketplace it comes from. Skills the person put in Claude's folder have none. */
  from?: string;
  /** Where it lies on this computer, if it does. */
  dir?: string;
}

const read = (f: string) => {
  try {
    return JSON.parse(fs.readFileSync(f, "utf8"));
  } catch {
    return undefined;
  }
};
const text = (v: unknown) => (typeof v === "string" ? v : "");

/** Everything in the marketplaces this person has already added to Claude Code, from Claude's own copy on disk. */
export function plugins(): Plugin[] {
  const base = path.join(claudeHome(), "plugins");
  const have = read(path.join(base, "installed_plugins.json"))?.plugins ?? {};
  const all: Plugin[] = [];
  for (const [market, m] of Object.entries<any>(read(path.join(base, "known_marketplaces.json")) ?? {})) {
    const found = read(path.join(text(m?.installLocation), ".claude-plugin", "marketplace.json"))?.plugins;
    for (const p of Array.isArray(found) ? found : []) {
      if (!text(p?.name)) continue;
      const id = `${p.name}@${market}`;
      const near = text(p.source) && path.resolve(text(m.installLocation), text(p.source));
      const dir = [text(have[id]?.[0]?.installPath), near].find((d) => d && fs.existsSync(d)) || undefined;
      all.push({ id, name: text(p.displayName) || p.name, about: text(p.description), kind: text(p.category), added: Boolean(have[id]?.length), from: market, dir });
    }
  }
  return all.sort((a, b) => Number(b.added) - Number(a.added) || a.name.localeCompare(b.name));
}

const names = (dir: string) => {
  try {
    return fs.readdirSync(dir).filter((n) => !n.startsWith(".")).sort();
  } catch {
    return [];
  }
};
const file = (f: string) => {
  try {
    return fs.readFileSync(f, "utf8");
  } catch {
    return "";
  }
};

/** Name and description from the top of a SKILL.md, and the text below it. */
export function skill(md: string): { name: string; about: string; body: string } {
  const [, head = "", body = md] = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(md) ?? [];
  const field = (key: string) => {
    const [, first = "", more = ""] = new RegExp(`^${key}:[ \\t]*(.*)((?:\\r?\\n(?:[ \\t]+.*|(?=\\r?\\n[ \\t\\r\\n])))*)`, "m").exec(head) ?? [];
    return `${/^[>|][+-]?\s*$/.test(first) ? "" : first} ${more}`.replace(/\s+/g, " ").trim().replace(/^(["'])(.*)\1$/, "$2").trim();
  };
  return { name: field("name"), about: field("description"), body };
}

/**
 * A description in its natural parts, in its author's own words: what it does, more about that, and when to use it.
 * Most are written for Claude as one long block, "Does this. Use when that."
 */
export function arranged(about: string): { does: string; more: string; when: string } {
  const plain = about.replace(/\*\*|`/g, "").replace(/\s+/g, " ").trim();
  // A sentence ends before a capital, a quote or a bracket, but not after "e.g." and the like.
  const said = plain.split(/(?<=[.!?]["')]?)(?<!\b(?:e\.g|i\.e|etc|vs|incl|approx)\.) (?=["'(]?[\p{Lu}\d/])|(?<=[。！？])/u).map((s) => s.trim()).filter(Boolean);
  const from = said.findIndex((s, i) => i > 0 && /^\W*(use (this|it|when|whenever|for|if|after|before|on|in|to|also|only)\b|used (for|when)|useful (for|when)|trigger|invoke|activate|when(ever)? |should be used|this skill should be used|触发|適用|适用)/i.test(s));
  const end = from < 0 ? said.length : from;
  return { does: said[0] ?? "", more: said.slice(1, end).join(" "), when: said.slice(end).join(" ") };
}

/** The text without a first heading that only says the name again. */
export function untitled(body: string, name: string): string {
  const letters = (s: string) => s.toLowerCase().replace(/[^\p{L}\d]/gu, "").replace(/skill$/, "");
  const [all, title] = /^\s*#\s+(.+?)[ \t]*#*\r?\n/.exec(body) ?? [];
  return all && letters(title) === letters(name) ? body.slice(all.length) : body;
}

/** Skills in Claude's own folder, however they got there. */
export function ownSkills(): Plugin[] {
  const base = path.join(claudeHome(), "skills");
  return names(base).flatMap((n) => {
    const dir = path.join(base, n);
    const md = file(path.join(dir, "SKILL.md"));
    return md ? [{ id: `skills/${n}`, name: skill(md).name || n, about: skill(md).about, kind: "skill", added: true, dir }] : [];
  });
}

/** What comes with a plugin, so nobody has to guess what it will do. */
export function inside(dir: string): [string, string[]][] {
  const md = (d: string) => names(path.join(dir, d)).filter((n) => n.endsWith(".md")).map((n) => n.slice(0, -3));
  const servers = read(path.join(dir, ".mcp.json"));
  const all: [string, string[]][] = [
    ["Skills", names(path.join(dir, "skills")).filter((n) => fs.existsSync(path.join(dir, "skills", n, "SKILL.md")))],
    ["Commands", md("commands")],
    ["Agents", md("agents")],
    ["MCP servers", Object.keys(servers?.mcpServers ?? servers ?? {})],
    ["Runs by itself on", Object.keys(read(path.join(dir, "hooks", "hooks.json"))?.hooks ?? {})],
  ];
  return all.filter(([, n]) => n.length);
}

/** The text its maker wrote about it. */
export const readme = (dir: string) => file(path.join(dir, "README.md")) || skill(file(path.join(dir, "SKILL.md"))).body;

/** The claude program: the one inside its editor extension, or wherever its installers put it. */
export function program(extension?: string): string {
  const exe = process.platform === "win32" ? "claude.exe" : "claude";
  const places = [
    ...(extension ? [path.join(extension, "resources", "native-binary")] : []),
    path.join(os.homedir(), ".local", "bin"),
    path.join(claudeHome(), "local"),
    // Editors opened from the Dock do not get the shell's PATH.
    ...(process.platform === "win32" ? [] : ["/opt/homebrew/bin", "/usr/local/bin"]),
  ];
  return places.map((d) => path.join(d, exe)).find((f) => fs.existsSync(f)) ?? exe;
}

/** Runs the claude program. What it is told to read stays out of the list of running programs, which others can see. */
export function claude(program: string, args: string[], { cwd, input }: { cwd?: string; input?: string } = {}): Promise<string> {
  return new Promise((ok, no) => {
    const p = execFile(program, args, { cwd, timeout: 120_000, windowsHide: true, env: { ...process.env, ...homeEnv() } }, (e, o, err) => {
      if (!e) return ok(o.trim());
      no(new Error((e as NodeJS.ErrnoException).code === "ENOENT" ? "Claude Code was not found on this computer." : (err || o || e.message).trim()));
    });
    p.stdin?.on("error", () => {}); // it may end without reading
    p.stdin?.end(input);
  });
}

export const change = (action: "install" | "uninstall", id: string, exe = program()) => claude(exe, ["plugin", action, id]);
