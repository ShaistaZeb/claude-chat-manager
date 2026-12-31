import * as fs from "fs";
import * as path from "path";
import { near } from "./search";

export const SITE = "skillsclaude.org";
/** The list the site publishes for programs to read. Its pages are for people only. */
const LIST = `https://${SITE}/sitemap/skills.xml`;
/** The same kind of list from skills.sh, which also says whose repository each skill is in. */
const AUTHORS = "https://www.skills.sh/sitemap.xml";
const DAY = 86_400_000;

type Get = (url: string) => Promise<Response>;
export type Authors = Record<string, string[]>;
export interface Source {
  /** Owner and name of the repository on GitHub. */
  repo: string;
  /** The folder it lies in there. */
  dir: string;
  md: string;
}

export const pageOf = (skill: string) => `https://${SITE}/skills/${encodeURIComponent(skill)}`;
const places = (xml: string) => [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((m) => m[1]);

/** The names in the site's list, in its own order: best known first. */
export function names(xml: string): string[] {
  return [...new Set(places(xml).flatMap((u) => /^https:\/\/[^/]+\/skills\/([a-z0-9][\w.-]*)$/i.exec(u)?.[1] ?? []))];
}

/** Which repositories have a skill of each name, best known first. */
export function authors(xml: string): Authors {
  const all = new Map<string, string[]>();
  for (const u of places(xml)) {
    const [, repo, skill] = /^https:\/\/[^/]+\/([\w.-]+\/[\w.-]+)\/([a-z0-9][\w.-]*)$/i.exec(u) ?? [];
    if (!skill) continue;
    const known = all.get(skill) ?? [];
    if (known.length < 3) all.set(skill, [...known, repo]);
  }
  return Object.fromEntries(all);
}

/** A list from the internet, fetched at most once a day and kept in a file. */
class Kept<T extends object> {
  private last?: { at: number; list: T };
  private fetching?: Promise<T>;
  constructor(private file: string, private fetched: () => Promise<T>) {}

  get(): Promise<T> {
    try {
      this.last ??= JSON.parse(fs.readFileSync(this.file, "utf8"));
    } catch {
      // not fetched yet
    }
    if (this.last?.list && Date.now() - this.last.at < DAY) return Promise.resolve(this.last.list);
    return (this.fetching ??= this.fresh().finally(() => (this.fetching = undefined)));
  }

  private async fresh(): Promise<T> {
    try {
      const list = await this.fetched();
      if (!Object.keys(list).length) throw new Error("The list came back empty.");
      this.last = { at: Date.now(), list };
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file, JSON.stringify(this.last));
    } catch (e) {
      // Yesterday's list is better than none.
      if (!this.last?.list) throw e;
    }
    return this.last.list;
  }
}

/** Every skill on the site. What is searched for never leaves the computer; only choosing one asks GitHub for it. */
export class Catalogue {
  private list: Kept<string[]>;
  private authors: Kept<Authors>;

  constructor(folder: string, private ask: Get = (url) => fetch(url, { signal: AbortSignal.timeout(20_000) })) {
    this.list = new Kept(path.join(folder, "skills.json"), async () => names(await this.text(LIST)));
    this.authors = new Kept(path.join(folder, "authors.json"), async () => {
      const lists = places(await this.text(AUTHORS)).filter((u) => /\/sitemap-skills-\d+\.xml$/.test(u));
      return authors((await Promise.all(lists.map((u) => this.text(u)))).join(""));
    });
  }

  all = () => this.list.get();

  /** What its author wrote about a skill. Nothing when nobody is known to have one of exactly this name. */
  async source(skill: string): Promise<Source | undefined> {
    const known = await this.authors.get();
    for (const repo of Object.hasOwn(known, skill) ? known[skill] : []) {
      const usual = await Promise.all([`skills/${skill}`, skill, `.claude/skills/${skill}`].map((dir) => this.at(repo, dir)));
      const found = usual.find(Boolean) ?? (await this.lookFor(repo, skill));
      if (found) return found;
    }
    return undefined;
  }

  private async text(url: string): Promise<string> {
    const r = await this.ask(url);
    if (!r.ok) throw new Error(`${new URL(url).host} answered ${r.status}.`);
    return r.text();
  }

  private at = (repo: string, dir: string): Promise<Source | undefined> =>
    this.text(raw(repo, `${dir}/SKILL.md`)).then((md) => ({ repo, dir, md }), () => undefined);

  /** Some keep their skills deeper down. */
  private async lookFor(repo: string, skill: string): Promise<Source | undefined> {
    try {
      const { tree } = JSON.parse(await this.text(`https://api.github.com/repos/${repo}/git/trees/HEAD?recursive=1`));
      const file = (tree as { path: string }[]).map((f) => f.path).find((f) => f.endsWith(`/${skill}/SKILL.md`));
      return file ? await this.at(repo, path.posix.dirname(file)) : undefined;
    } catch {
      return undefined;
    }
  }
}

/** A file in a repository, as it is now. */
export const raw = (repo: string, file: string) => `https://raw.githubusercontent.com/${repo}/HEAD/${file.split("/").map(encodeURIComponent).join("/")}`;

const parts = (s: string) => s.toLowerCase().split(/[^\p{L}\d]+/u).filter(Boolean);

/** How well a name and its description answer a search: 0 is not at all. Every word has to be there, one slip allowed. */
export function fits(query: string, name: string, about = ""): number {
  const words = parts(query);
  const inName = parts(name);
  const inAbout = parts(about);
  let score = 1;
  for (const w of words) {
    if (inName.includes(w)) score += 8;
    else if (inName.some((n) => n.startsWith(w))) score += 5;
    else if (inName.join("").includes(w)) score += 3;
    else if (inAbout.some((n) => n.startsWith(w))) score += 2;
    else if (w.length >= 5 && [...inName, ...inAbout].some((n) => near(n, w))) score += 1;
    else return 0;
  }
  // Of two that fit, the one with less around it is the closer one. A number at the end marks one more of the same name.
  const copy = /-\d+$/.test(name) && !/\d/.test(query) ? 0.5 : 0;
  return words.length ? score + 1 / (1 + inName.length) - copy : 1;
}

export function best<T>(all: T[], score: (x: T) => number): T[] {
  return all.map((x, i) => ({ x, i, s: score(x) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s || a.i - b.i).map((x) => x.x);
}
