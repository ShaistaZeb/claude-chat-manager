import { mkdir, readFile, rename, writeFile } from "fs/promises";
import * as path from "path";
import { promisify } from "util";
import { gunzip } from "zlib";
import { near } from "./search";

/** A skill somebody shares on GitHub. */
export interface Shared {
  name: string;
  /** Owner and name of the repository, and the folder it lies in there. */
  repo: string;
  dir: string;
  /** Its open licence. Without one the text is its author's alone, so it is not shown here. */
  licence?: string;
  about?: string;
}

type Row = [name: string, repo: number, dir: string, licence: string, about: string];
interface List {
  made: string;
  skills: Shared[];
}
const DAY = 86_400_000;

/** Reads a list, and refuses one that is not what it should be: it may come from the internet. */
async function open(packed: Buffer): Promise<List> {
  const { made, repos, skills } = JSON.parse(String(await promisify(gunzip)(packed, { maxOutputLength: 50_000_000 })));
  const all = (skills as Row[]).map(([name, repo, dir, licence, about]) => ({ name: String(name), repo: String(repos[repo]), dir: String(dir), licence: licence ? String(licence) : undefined, about: about ? String(about) : undefined }));
  if (!(Date.parse(made) > 0) || !all.length || !all.every((s) => /^[\w.-]+\/[\w.-]+$/.test(s.repo) && !s.dir.split("/").includes(".."))) throw new Error("This is not a list of skills.");
  return { made, skills: all };
}

/** Where the new list is put every night: a branch of the extension's own repository. */
export function nightly(repository: unknown): string | undefined {
  const url = typeof repository === "string" ? repository : (repository as { url?: string } | undefined)?.url;
  const [, name] = /github\.com[/:]([\w.-]+\/[\w.-]+?)(\.git)?\/?$/.exec(url ?? "") ?? [];
  return name && raw(name, "skills.json.gz", "list");
}

/**
 * Skills people share, best known first. A list comes with the extension, so there is always one. A newer one is fetched
 * once a day, when somebody looks. What is searched for never leaves the computer.
 */
export class Skills {
  private list?: Promise<List>;
  private fetching = false;
  private next = 0;
  private kept: string;
  constructor(private own: string, folder: string, private url?: string, private ask: (url: string, how?: RequestInit) => Promise<Response> = (url, how) => fetch(url, { ...how, signal: AbortSignal.timeout(30_000) })) {
    this.kept = path.join(folder, "list.json.gz");
  }

  async all(): Promise<Shared[]> {
    void this.renew();
    return (await (this.list ??= this.newest())).skills;
  }

  private async newest(): Promise<List> {
    const own = await open(await readFile(this.own));
    const kept = await readFile(this.kept).then(open).catch(() => undefined);
    return kept && kept.made > own.made ? kept : own;
  }

  /** Fetches today's list, if there is a newer one. Without a connection the last one stays, and it tries again in an hour. */
  async renew(now = Date.now()): Promise<void> {
    if (!this.url || this.fetching || now < this.next) return;
    this.fetching = true;
    const note = `${this.kept}.txt`;
    try {
      const [at, tag] = (await readFile(note, "utf8").catch(() => "")).split("\n");
      this.next = Number(at) + DAY;
      if (now < this.next) return;
      const r = await this.ask(this.url, tag ? { headers: { "if-none-match": tag } } : undefined);
      if (!r.ok && r.status !== 304) throw new Error(`GitHub answered ${r.status}.`);
      await mkdir(path.dirname(this.kept), { recursive: true });
      if (r.ok) {
        const packed = Buffer.from(await r.arrayBuffer());
        await open(packed);
        // Another window may be reading it.
        await writeFile(`${this.kept}.${process.pid}`, packed);
        await rename(`${this.kept}.${process.pid}`, this.kept);
        this.list = this.newest();
      }
      await writeFile(note, `${now}\n${r.headers.get("etag") ?? tag ?? ""}`);
      this.next = now + DAY;
    } catch {
      this.next = now + 3_600_000;
    } finally {
      this.fetching = false;
    }
  }

  /** What its author wrote, as it is on GitHub now. */
  async text(s: Shared): Promise<string> {
    if (!s.licence) throw new Error(`${s.name} has no open licence.`);
    const r = await this.ask(raw(s.repo, inDir(s, "SKILL.md")));
    if (!r.ok) throw new Error(`GitHub answered ${r.status}.`);
    return r.text();
  }
}

/** A file that lies with a skill. */
export const inDir = (s: Shared, file: string) => (s.dir === "." ? file : `${s.dir}/${file}`);

/** The skill's own place on GitHub. */
export const placeOf = (s: Shared) => `https://github.com/${s.repo}${s.dir === "." ? "" : `/tree/HEAD/${s.dir.split("/").map(encodeURIComponent).join("/")}`}`;

/** A file in a repository, as it is now. */
export const raw = (repo: string, file: string, branch = "HEAD") => `https://raw.githubusercontent.com/${repo}/${branch}/${file.split("/").map(encodeURIComponent).join("/")}`;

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
