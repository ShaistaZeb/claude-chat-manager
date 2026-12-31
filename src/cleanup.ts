import { execFile } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { HOME, Proc, processes } from "./probe";

// The rules for what is safe to remove live in this one tool, which the nightly clean-up uses too.
const TOOL = path.join(HOME, "bin", "claude-temp-cleanup");
const PLAN = path.join(process.env.CLEANUP_STATE ?? path.join(os.homedir(), "Library/Caches/claude-temp-cleanup"), "plan.json");

interface Item {
  path: string;
  reason: string;
  kb: number;
  action: "delete" | "trash";
}
export interface Pile {
  title: string;
  detail: string;
  files?: Item[];
  browsers?: number[];
}

const tool = (args: string[]) =>
  new Promise<string>((ok, no) => execFile(TOOL, args, { timeout: 180_000, maxBuffer: 32 << 20 }, (e, o) => (e ? no(e) : ok(o))));

export const size = (kb: number) =>
  kb >= 1 << 20 ? `${(kb / (1 << 20)).toFixed(1)} GB` : kb >= 1024 ? `${Math.round(kb / 1024)} MB` : `${kb} KB`;

/** Browsers a chat started for testing whose chat has since closed. Never the person's own browser. */
export function strayBrowsers(procs: Map<number, Proc>): Proc[] {
  const test = /--user-data-dir=\S*(\/T\/|\/tmp\/|\/\.claude\/|ms-playwright|puppeteer|playwright)/;
  return [...procs.values()].filter((p) => {
    if (!/chrom|webkit|firefox/i.test(p.command) || / --type=/.test(p.command) || !test.test(p.command)) return false;
    for (let up = procs.get(p.ppid); up; up = procs.get(up.ppid)) {
      if (/claude|mcp|Code Helper/i.test(up.command)) return false;
      if (up.pid <= 1) break;
    }
    return true;
  });
}

export async function find(): Promise<Pile[]> {
  const piles: Pile[] = [];
  const procs = await processes(Date.now());
  const stray = strayBrowsers(procs);
  if (stray.length) piles.push({ title: "Test browsers left open", detail: many(stray.length, "browser"), browsers: stray.map((p) => p.pid) });
  if (fs.existsSync(TOOL)) {
    await tool([]);
    const items: Item[] = JSON.parse(fs.readFileSync(PLAN, "utf8"));
    const add = (title: string, end: string, files: Item[]) => {
      if (files.length) piles.push({ title, detail: `${many(files.length, "item")}, ${size(files.reduce((n, i) => n + i.kb, 0))}${end}`, files });
    };
    add("Old temp files and browser profiles", "", items.filter((i) => i.action === "delete"));
    add("Pictures, sound and video Claude made and nothing uses", ", goes to the Trash", items.filter((i) => i.action === "trash"));
  }
  return piles;
}

/** Clears the chosen piles and returns what was freed, in KB. The tool checks each file again before it goes. */
export async function clear(piles: Pile[]): Promise<{ kb: number; kept: number; browsers: number }> {
  const files = piles.flatMap((p) => p.files ?? []);
  let gone: Item[] = [];
  if (files.length) {
    fs.writeFileSync(PLAN, JSON.stringify(files));
    await tool(["--apply"]);
    gone = files.filter((f) => !fs.existsSync(f.path));
  }
  // Pids are reused, so only stop one that is still a stray browser now.
  const chosen = new Set(piles.flatMap((p) => p.browsers ?? []));
  const still = chosen.size ? strayBrowsers(await processes(Date.now())).filter((p) => chosen.has(p.pid)) : [];
  let browsers = 0;
  for (const p of still) {
    try {
      process.kill(p.pid);
      browsers++;
    } catch {
      // closed by itself
    }
  }
  return { kb: gone.reduce((n, i) => n + i.kb, 0), kept: files.length - gone.length, browsers };
}

export const many = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
