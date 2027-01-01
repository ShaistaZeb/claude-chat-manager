import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { Ask, Daily } from "./daily";
import { claude, program } from "./shop";
import { best, fits } from "./skills";
import { claudeHome } from "./system";

const REGISTRY = "https://registry.modelcontextprotocol.io/v0.1/servers";
const PAGES = 5; // of a hundred servers each, when the whole registry is searched

/** A server in the list. */
export interface Listed {
  /** Its name in the registry, "com.notion/mcp". The part before the slash is proven to be its maker's. */
  id: string;
  name: string;
  about: string;
}

/** Something the person has to fill in, or may. */
export interface Input {
  key: string;
  about?: string;
  secret: boolean;
  required: boolean;
  preset?: string;
  choices?: string[];
}
type Values = Record<string, string>;

/** One way to start a server. */
export interface Way {
  where: "online" | "here";
  /** The address or program, in a few words. */
  word: string;
  inputs: Input[];
  /** What Claude Code is told, with what the person filled in. */
  config(values: Values): Config;
  /** What tells this server from others in Claude's settings. */
  mark: string;
}
interface Config {
  type: "stdio" | "http" | "sse";
  command?: string;
  args?: string[];
  env?: Values;
  url?: string;
  headers?: Values;
}

/** All the registry says about a server. */
export interface Server extends Listed {
  maker: string;
  version: string;
  updated?: number;
  site?: string;
  code?: string;
  /** The registry or its maker took it back. */
  gone: boolean;
  ways: Way[];
}

/** A server that is set up in Claude Code. Of its settings only what is here is ever shown: they can hold passwords. */
export interface Mine {
  id: string;
  name: string;
  online: boolean;
  scope: "user" | "local" | "project";
  /** The folder it is for, when it is not for all of them. */
  dir?: string;
}

const str = (v: unknown) => (typeof v === "string" ? v : "");
/** One line, without signs that could hide or reorder what somebody reads before saying yes. */
const line = (v: unknown) => str(v).replace(/[\p{C}\p{Zl}\p{Zp}\s]+/gu, " ").trim();
const list = (v: unknown): any[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === "object") : []);
const web = (v: unknown) => {
  try {
    const u = new URL(str(v));
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : undefined;
  } catch {
    return undefined;
  }
};

/** Who made it, from the part of its name the registry has checked. */
export function maker(id: string): string {
  const parts = id.split("/")[0].split(".");
  return /^io\.github\./i.test(id) ? `${parts.slice(2).join(".")} on GitHub` : parts.reverse().join(".");
}

/** What to call it, when its maker gave it no title: many are just "mcp", and are then called after their maker. */
export function called(id: string): string {
  const [from, own = ""] = id.split("/");
  const plain = /^(mcp|server|mcp[-_]server|api|main|remote)$/i;
  if (!plain.test(own)) return own;
  const parts = from.split(".").slice(/^io\.github\./i.test(id) ? 2 : 1).filter((p) => !plain.test(p) && p !== "www");
  return parts[0] ?? own;
}

/** A value from the registry, which can have gaps like "Bearer {key}" to fill in. */
function value(v: any, key: string): { inputs: Input[]; fill(values: Values): string | undefined } {
  const input = (k: string, x: any, required: boolean): Input => ({
    key: line(k), about: line(x?.description) || undefined, secret: Boolean(x?.isSecret), required, preset: str(x?.default) || undefined,
    choices: x?.format === "boolean" ? ["true", "false"] : Array.isArray(x?.choices) && x.choices.length ? x.choices.filter(str) : undefined });
  const fixed = str(v?.value);
  if (!fixed) return { inputs: [input(key, v, Boolean(v?.isRequired))], fill: (values) => values[line(key)] || undefined };
  const gaps = [...new Set([...fixed.matchAll(/\{([\w.-]+)\}/g)].map((m) => m[1]))];
  return {
    // A gap has to be filled for the value to make sense, so it is needed whenever the value is.
    inputs: gaps.map((g) => input(g, { isSecret: v.isSecret, ...v.variables?.[g] }, Boolean(v.isRequired))),
    fill: (values) => (gaps.every((g) => values[line(g)]) ? fixed.replace(/\{([\w.-]+)\}/g, (_, g) => values[line(g)]) : undefined),
  };
}

type Filled = ReturnType<typeof value>;
/** Values that go together with a name: headers, and settings of a program. */
const named = (all: any[]) => all.filter((x) => /^[\w.-]+$/.test(str(x.name))).map((x) => [str(x.name), value(x, x.name)] as const);
const pairs = (all: ReturnType<typeof named>, values: Values): Values | undefined => {
  const made = all.flatMap(([k, v]) => { const x = v.fill(values); return x === undefined ? [] : [[k, x]]; });
  return made.length ? Object.fromEntries(made) : undefined;
};
/** Words that go after a program's name. */
const words = (all: any[]) => all.map((x): { inputs: Input[]; fill(values: Values): string[] } => {
  const flag = x.type === "named" ? str(x.name) : "";
  if (flag && !x.value && !x.default && !x.isRequired && !x.description && !x.valueHint) return { inputs: [], fill: () => [flag] };
  const v = value(x, flag.replace(/^-+/, "") || str(x.valueHint) || str(x.name) || "value");
  return { inputs: v.inputs, fill: (values) => { const y = v.fill(values); return y === undefined ? [] : flag ? [flag, y] : [y]; } };
});
/** Each thing is asked for once. It is secret, or needed, when any of its places says so. */
function once(all: { inputs: Input[] }[]): Input[] {
  const made = new Map<string, Input>();
  for (const i of all.flatMap((x) => x.inputs)) {
    const o = made.get(i.key);
    made.set(i.key, o ? { ...i, ...o, about: o.about ?? i.about, preset: o.preset ?? i.preset, choices: o.choices ?? i.choices, secret: o.secret || i.secret, required: o.required || i.required } : i);
  }
  return [...made.values()];
}

function online(r: any): Way | undefined {
  const url = str(r.url);
  const type = r.type === "streamable-http" ? "http" : r.type === "sse" ? "sse" : undefined;
  if (!type || !/^https:\/\/[^\s/]/.test(url)) return undefined;
  const address: Filled = value({ value: url, isRequired: true, variables: r.variables }, "address");
  const headers = named(list(r.headers));
  return {
    where: "online", word: /^https:\/\/([^/?#{}]+)(?=[/?#]|$)/.exec(url)?.[1] ?? "an address you fill in", mark: url, inputs: once([address, ...headers.map(([, v]) => v)]),
    config: (values) => ({ type, url: address.fill(values), headers: pairs(headers, values) }),
  };
}

const HOME: Record<string, string> = { npm: "https://registry.npmjs.org", pypi: "https://pypi.org" };
/** The words that start a package of each kind: the program, what goes first, and the package at exactly this version. */
const KINDS: Record<string, { command: string; word: string; name: RegExp; first: string[]; at(id: string, version: string): string; from?: RegExp }> = {
  npm: { command: "npx", word: "Node.js", name: /^(@[\w.~-]+\/)?[\w.~][\w.~-]*$/, first: ["-y"], at: (id, v) => `${id}@${v}`, from: /^(-p|--package)(=|$)/ },
  pypi: { command: "uvx", word: "uv", name: /^\w[\w.-]*$/, first: [], at: (id, v) => `${id}@${v}`, from: /^--from(=|$)/ },
  oci: { command: "docker", word: "Docker", name: /^\w[\w./:@-]*$/, first: ["run", "-i", "--rm"], at: (id, v) => (v && !/[:@][^/]*$/.test(id) ? `${id}:${v}` : id) },
};

function here(p: any): Way | undefined {
  const kind = Object.hasOwn(KINDS, str(p.registryType)) ? KINDS[p.registryType] : undefined;
  const id = str(p.identifier);
  const version = str(p.version);
  const base = str(p.registryBaseUrl).replace(/\/$/, "");
  // Others have to be started by hand first, or come from a place the usual programs do not look.
  if (!kind || (p.transport?.type ?? "stdio") !== "stdio" || !kind.name.test(id) || (kind.command !== "docker" && (!/^\d[\w.+-]*$/.test(version) || (base && base !== HOME[p.registryType])))) return undefined;
  const before = words(list(p.runtimeArguments));
  const after = words(list(p.packageArguments));
  const env = named(list(p.environmentVariables));
  return {
    where: "here", word: kind.word, mark: kind.command === "docker" ? id.replace(/[:@][^/]*$/, "") : id, inputs: once([...env.map(([, v]) => v), ...before, ...after]),
    config: (values) => {
      const first = before.map((w) => w.fill(values)).filter((w) => !(w.length === 1 && kind.first.includes(w[0])));
      const set = pairs(env, values);
      // When the package is named beforehand, what follows is only the name of the program in it.
      const inside = kind.from && first.some((w) => kind.from!.test(w[0] ?? ""));
      const what = !inside ? [kind.at(id, version)] : first.some((w) => w.length === 1 && !w[0].startsWith("-")) ? [] : [id];
      const args = [...kind.first, ...(kind.command === "docker" ? Object.keys(set ?? {}).flatMap((k) => ["-e", k]) : []), ...first.flat(), ...what, ...after.flatMap((w) => w.fill(values))];
      // Windows starts npx only through its own command program.
      const cmd = process.platform === "win32" && kind.command === "npx";
      return { type: "stdio", command: cmd ? "cmd" : kind.command, args: cmd ? ["/c", kind.command, ...args] : args, env: set };
    },
  };
}

/** Makes sense of what the registry answers about one server. */
export function read(entry: any): Server | undefined {
  const s = entry?.server;
  const id = str(s?.name);
  if (!/^[\w.-]+\/[\w.-]+$/.test(id)) return undefined;
  const note = entry._meta?.["io.modelcontextprotocol.registry/official"];
  const remotes = list(s.remotes).map(online).filter((w) => w !== undefined);
  // One way of each kind is enough to choose from. The older kind of address is for those that have no other.
  const all = [remotes.find((w) => !w.inputs.some((i) => i.required)) ?? remotes[0], ...["npm", "pypi", "oci"].map((k) => list(s.packages).filter((p) => p.registryType === k).map(here).find(Boolean))];
  return {
    id, name: line(s.title) || called(id), about: line(s.description), maker: maker(id), version: line(s.version), updated: Date.parse(note?.updatedAt) || undefined,
    site: web(s.websiteUrl), code: web(s.repository?.url), gone: note?.status !== "active", ways: all.filter((w) => w !== undefined),
  };
}

/** What will run or be reached, as one line to read before saying yes. What is secret is named, never shown. */
export function shown(way: Way, values: Values): string {
  const c = way.config(Object.fromEntries(Object.entries(values).map(([k, v]) => [k, way.inputs.find((i) => i.key === k)?.secret ? `(${k})` : v])));
  return c.url ? line(c.url) : [c.command, ...(c.args ?? [])].map((w) => (/^[\w@%+=:,./()-]+$/.test(w!) ? w : JSON.stringify(line(w)))).join(" ");
}

/** Servers from the Official MCP Registry, best known first. */
export class Servers extends Daily<{ total: number; servers: Listed[] }> {
  constructor(own: string, folder: string, url?: string, ask?: Ask) {
    super(own, folder, "servers.json.gz", url, ask);
  }

  protected read({ total, servers }: { total: number; servers: [string, string, string][] }) {
    const all = servers.map(([id, name, about]) => ({ id: String(id), name: String(name || called(id)), about: String(about) }));
    if (!all.length || !all.every((s) => /^[\w.-]+\/[\w.-]+$/.test(s.id))) throw new Error("This is not a list of servers.");
    return { total: Number(total), servers: all };
  }

  private async get(where: string): Promise<any> {
    const r = await this.ask(REGISTRY + where);
    if (r.status === 404) return undefined;
    if (!r.ok) throw new Error(`The MCP Registry answered ${r.status}.`);
    return r.json();
  }

  /** One server as it is in the registry now. */
  async one(id: string): Promise<Server | undefined> {
    return read(await this.get(`/${encodeURIComponent(id)}/versions/latest`));
  }

  /** Searches the names of all servers in the registry itself, so what was typed is sent there. Only for when the person asks. */
  async everywhere(query: string): Promise<Listed[]> {
    const longest = query.split(/[^\p{L}\d]+/u).sort((a, b) => b.length - a.length)[0];
    const found: Listed[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < PAGES && (page === 0 || cursor); page++) {
      const got = await this.get(`?${new URLSearchParams({ search: longest, version: "latest", limit: "100", ...(cursor && { cursor }) })}`);
      for (const s of list(got?.servers).map(read)) if (s && !s.gone) found.push({ id: s.id, name: s.name, about: s.about });
      cursor = str(got?.metadata?.nextCursor) || undefined;
    }
    return ranked(query, found);
  }
}

/** Those that fit, the closest first. Of two that fit as well, one from the company of that name goes first. */
export function ranked(query: string, all: Listed[]): Listed[] {
  const low = query.trim().toLowerCase();
  return best(all, (s) => {
    const score = fits(query, s.name, `${s.about} ${s.id.replace(/^io\.github\./i, "").replace("/", " ")}`);
    return score && low && !/^io\.github\./i.test(s.id) && s.id.split("/")[0].split(".")[1]?.toLowerCase() === low ? score + 5 : score;
  });
}

const json = (f: string) => {
  try {
    return JSON.parse(fs.readFileSync(f, "utf8"));
  } catch {
    return undefined;
  }
};
/** Claude's settings lie in its folder when that was moved, and beside it when not. */
const settings = () => json(path.join(claudeHome(), ".claude.json")) ?? (claudeHome() === path.join(os.homedir(), ".claude") ? json(path.join(os.homedir(), ".claude.json")) : undefined);

function setUp(folders: string[]): (Mine & { config: any })[] {
  const all = settings();
  const from = (servers: unknown, scope: Mine["scope"], dir?: string) => Object.entries<any>(servers && typeof servers === "object" ? servers : {}).filter(([, c]) => c && typeof c === "object")
    .map(([name, config]) => ({ id: `mine/${scope}/${dir ?? ""}/${name}`, name, online: typeof config.url === "string", scope, dir, config }));
  return [...from(all?.mcpServers, "user"), ...folders.flatMap((d) => [...from(all?.projects?.[d]?.mcpServers, "local", d), ...from(json(path.join(d, ".mcp.json"))?.mcpServers, "project", d)])];
}

/** The servers set up for all projects, and for the ones that are open. */
export const mine = (folders: string[]): Mine[] => setUp(folders).map(({ config, ...m }) => m).sort((a, b) => a.name.localeCompare(b.name));

/** The one of them that is this server, if it was added before. */
export function already(s: Server, folders: string[]): Mine | undefined {
  const same = (c: any) => s.ways.some((w) => (w.where === "online" ? c.url === w.mark : Array.isArray(c.args) && c.args.some((a: unknown) => str(a) === w.mark || (str(a).startsWith(w.mark) && /^[@:=]/.test(str(a).slice(w.mark.length))))));
  const found = setUp(folders).find((m) => same(m.config));
  return found && mine(folders).find((m) => m.id === found.id);
}

/** Adds a server for all projects, and says what it is called there. Keys go to Claude Code alone, which keeps them in its settings. */
export async function add(s: Server, way: Way, values: Values, folders: string[], exe = program()): Promise<string> {
  const base = (s.name.length <= 30 ? s.name : called(s.id)).toLowerCase().replace(/[^a-z\d]+/g, "-").replace(/^-|-$/g, "") || "server";
  const taken = new Set(mine(folders).map((m) => m.name));
  let name = base;
  for (let i = 2; taken.has(name); i++) name = `${base}-${i}`;
  await claude(exe, ["mcp", "add-json", "-s", "user", name, "-"], { input: JSON.stringify(way.config(values)) });
  return name;
}

export const remove = (m: Mine, exe = program()) => claude(exe, ["mcp", "remove", "-s", m.scope, "--", m.name], { cwd: m.dir });
