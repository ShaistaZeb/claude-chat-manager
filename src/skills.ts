import { Ask, Daily, raw } from "./daily";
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

/** Skills people share, best known first. */
export class Skills extends Daily<Shared[]> {
  constructor(own: string, folder: string, url?: string, ask?: Ask) {
    super(own, folder, "list.json.gz", url, ask);
  }

  protected read({ repos, skills }: { repos: string[]; skills: Row[] }): Shared[] {
    const all = skills.map(([name, repo, dir, licence, about]) => ({ name: String(name), repo: String(repos[repo]), dir: String(dir), licence: licence ? String(licence) : undefined, about: about ? String(about) : undefined }));
    if (!all.length || !all.every((s) => /^[\w.-]+\/[\w.-]+$/.test(s.repo) && !s.dir.split("/").includes(".."))) throw new Error("This is not a list of skills.");
    return all;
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
