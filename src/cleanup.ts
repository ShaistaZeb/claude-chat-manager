import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { chats } from "./probe";
import { claudeHome, openPaths, Proc, processes } from "./system";

/** What this system calls the place things can be fetched back from. */
export const BIN = process.platform === "win32" ? "Recycle Bin" : "Trash";
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const { lstat, readdir, rename, rm } = fs.promises;

export interface Item {
  path: string;
  bytes: number;
}
export interface Pile {
  title: string;
  /** Goes to the Trash, because it could hold something of the person's. The rest is deleted. */
  trash?: boolean;
  items: Item[];
  browsers?: number[];
}
export interface Where {
  home: string;
  /** Claude Code's own temp folder. */
  temp: string;
  /** Where test browsers put their profiles. */
  profiles: string[];
  keep: string[];
}

export function where(keep: string[] = []): Where {
  const windows = process.platform === "win32";
  const base = process.env.CLAUDE_CODE_TMPDIR || (windows ? os.tmpdir() : "/tmp");
  return {
    home: claudeHome(),
    temp: real(path.join(base, windows ? "claude" : `claude-${process.getuid!()}`)),
    profiles: [...new Set([os.tmpdir(), ...(windows ? [] : ["/tmp"])].map(real))],
    keep: keep.map((k) => real(k.replace(/^~(?=$|[\\/])/, os.homedir()))),
  };
}

function real(p: string): string {
  try {
    return fs.realpathSync(p);
  } catch {
    return p;
  }
}

const under = (p: string, root: string) => p === root || p.startsWith(root.endsWith(path.sep) ? root : root + path.sep);
const list = (dir: string) => readdir(dir).then((n) => n.map((x) => path.join(dir, x)), () => []);

/**
 * How big something is, or nothing if any part of it changed after `before`, if it holds a git
 * worktree or a socket, or if part of it cannot be read. Links are never followed.
 */
async function idle(p: string, before: number): Promise<number | undefined> {
  let bytes = 0;
  const todo = [p];
  while (todo.length) {
    const batch = await Promise.all(todo.splice(-64).map(async (f) => {
      const st = await lstat(f);
      if (st.mtimeMs > before || st.isSocket() || (st.isFile() && path.basename(f) === ".git")) return undefined;
      bytes += st.blocks ? st.blocks * 512 : st.size;
      return st.isDirectory() ? (await readdir(f)).map((n) => path.join(f, n)) : [];
    })).catch(() => [undefined]);
    for (const more of batch) {
      if (!more) return undefined;
      todo.push(...more);
    }
  }
  return bytes;
}

/** Browsers a chat started for testing whose chat has since closed. Never the person's own browser. */
export function strayBrowsers(procs: Map<number, Proc>): Proc[] {
  const test = /--(user-data-dir|profile)[= ]\S*(\/T\/|\/tmp\/|\/\.claude\/|ms-playwright|puppeteer|playwright)/;
  return [...procs.values()].filter((p) => {
    if (!/chrom|webkit|firefox/i.test(p.command) || / --type=/.test(p.command) || !test.test(p.command)) return false;
    const seen = new Set<number>();
    for (let up = procs.get(p.ppid); up && !seen.has(up.pid); up = procs.get(up.ppid)) {
      seen.add(up.pid);
      // Still under a chat, an editor or a test somebody is running.
      if (/claude|mcp|node|python|java|code helper|\bcode\b|cursor|codium/i.test(up.command)) return false;
    }
    return true;
  });
}

export async function find(at: Where, now = Date.now()): Promise<Pile[]> {
  const live = chats();
  const ids = new Set(live.map((s) => s.sessionId));
  // Nothing an open chat made or touched can be older than the chat itself.
  const oldest = Math.min(now, ...live.map((s) => s.startedAt ?? 0));
  const [procs, open] = await Promise.all([processes(), openPaths()]);
  const inUse = (p: string) => (open ? open.some((o) => under(o, p)) : process.platform !== "win32"); // cannot tell: leave it

  const pick = async (paths: string[], before: number): Promise<Item[]> => {
    const items: Item[] = [];
    for (const p of paths) {
      if (inUse(p) || at.keep.some((k) => under(p, k) || under(k, p))) continue;
      const bytes = await idle(p, before);
      if (bytes) items.push({ path: p, bytes }); // empty ones free nothing, and may be waiting to be used
    }
    return items;
  };

  const inTemp = await list(at.temp);
  const projects = inTemp.filter((p) => path.basename(p).startsWith("-"));
  const chatFolders = (await Promise.all(projects.map(list))).flat().filter((p) => !ids.has(path.basename(p)));
  const loose = inTemp.filter((p) => !projects.includes(p) && !["s", "bash-edit-diff"].includes(path.basename(p)));
  const week = Math.min(now - 7 * DAY, oldest);
  const inHome = await list(at.home);
  const profiles = (await Promise.all(at.profiles.map(list))).flat()
    .filter((p) => /^(puppeteer_dev_\w+_profile-|playwright_\w+dev_profile-)/.test(path.basename(p)))
    .filter((p) => ![...(procs?.values() ?? [])].some((x) => x.command.includes(path.basename(p))));

  const piles: Pile[] = [
    {
      title: "Work folders of closed chats",
      items: [...(await pick(chatFolders, now - DAY)), ...(await pick(await list(path.join(at.temp, "s")), week))],
    },
    {
      title: "Claude's old temp files",
      items: [
        ...(await pick([...loose, ...(await list(path.join(at.temp, "bash-edit-diff"))), ...inHome.filter((p) => /\.tmp\./.test(path.basename(p)))], now - DAY)),
        ...(await pick([
          ...(await list(path.join(at.home, "shell-snapshots"))).filter((p) => /^snapshot-.*\.sh$/.test(path.basename(p))),
          ...(await list(path.join(at.home, "session-env"))).filter((p) => !ids.has(path.basename(p))),
        ], week)),
      ],
    },
    { title: "Browser profiles left by tests", trash: true, items: await pick(profiles, now - HOUR) },
    { title: "Test browsers still open", items: [], browsers: strayBrowsers(procs ?? new Map()).map((p) => p.pid) },
  ];
  return piles.filter((p) => p.items.length || p.browsers?.length);
}

export interface Cleared {
  bytes: number;
  trashed: number;
  kept: number;
  browsers: number;
}

/** Clears the chosen piles. Everything is looked at again first, and anything in use by now is kept. */
export async function clear(piles: Pile[], at: Where, toTrash: (p: string) => PromiseLike<void>): Promise<Cleared> {
  const now = await find(at);
  const still = new Map(now.flatMap((p) => p.items.map((i) => [i.path, i])));
  const stray = new Set(now.flatMap((p) => p.browsers ?? []));
  const done: Cleared = { bytes: 0, trashed: 0, kept: 0, browsers: 0 };
  for (const pile of piles) {
    for (const { path: p } of pile.items) {
      const item = still.get(p);
      try {
        if (!item) throw new Error("in use again");
        if (pile.trash) {
          await toTrash(p);
          done.trashed += item.bytes;
        } else {
          await remove(p);
          done.bytes += item.bytes;
        }
      } catch {
        done.kept++;
      }
    }
    for (const pid of pile.browsers ?? []) {
      if (!stray.has(pid)) continue; // closed by itself, and the number may be someone else's by now
      try {
        process.kill(pid);
        done.browsers++;
      } catch {
        // closed by itself
      }
    }
  }
  return done;
}

async function remove(p: string) {
  // Windows will not rename a folder with an open file in it, so nothing is half deleted there.
  const from = process.platform === "win32" ? `${p}.old` : p;
  if (from !== p) await rename(p, from);
  await rm(from, { recursive: true, force: true });
}

export const size = (bytes: number) =>
  bytes >= 1 << 30 ? `${(bytes / (1 << 30)).toFixed(1)} GB` : bytes >= 1 << 20 ? `${Math.round(bytes / (1 << 20))} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
export const many = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
export const about = (p: Pile) =>
  p.browsers ? many(p.browsers.length, "browser") : `${many(p.items.length, "item")}, ${size(p.items.reduce((n, i) => n + i.bytes, 0))}${p.trash ? `, goes to the ${BIN}` : ""}`;
