import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { Worker } from "worker_threads";
import { deskDir } from "./calls";
import type { Made } from "./made";
import { family, hidden, leftRunning, Opened, said } from "./opened";
import { chats } from "./probe";
import { claudeHome, openFiles, openPaths, Proc, processes, startedBy } from "./system";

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
  /** Not ticked at first, because only the person can say whether it is still wanted. */
  ask?: boolean;
  items: Item[];
  /** Programs to stop, or editor windows to close. */
  running?: Running[];
}
export interface Running {
  pid: number;
  what: string;
  window?: boolean;
}
export interface Where {
  home: string;
  /** Claude Code's own temp folder. */
  temp: string;
  /** Where test browsers put their profiles. */
  profiles: string[];
  keep: string[];
  /** The person's own folder, and where this system keeps caches. */
  user: string;
  cache: string;
  /** Where editor windows leave notes for each other. */
  desk: string;
}

export function where(keep: string[] = []): Where {
  const windows = process.platform === "win32";
  const base = process.env.CLAUDE_CODE_TMPDIR || (windows ? os.tmpdir() : "/tmp");
  return {
    home: claudeHome(),
    temp: real(path.join(base, windows ? "claude" : `claude-${process.getuid!()}`)),
    profiles: [...new Set([os.tmpdir(), ...(windows ? [] : ["/tmp"])].map(real))],
    user: os.homedir(),
    desk: deskDir(),
    cache: windows ? process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local")
      : process.platform === "darwin" ? path.join(os.homedir(), "Library", "Caches") : process.env.XDG_CACHE_HOME || path.join(os.homedir(), ".cache"),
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
 * worktree or a socket (unless nothing can be listening), or if part of it cannot be read. Links are never followed.
 */
async function idle(p: string, before: number, sockets = false): Promise<number | undefined> {
  let bytes = 0;
  const todo = [p];
  while (todo.length) {
    const batch = await Promise.all(todo.splice(-64).map(async (f) => {
      const st = await lstat(f);
      if (st.mtimeMs > before || (st.isSocket() && !sockets) || (st.isFile() && path.basename(f) === ".git")) return undefined;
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

/** Compares versions such as 2.1.9 and 2.1.10, or mac_arm-131.0.1 and mac_arm-131.0.2. */
export const newer = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true });

/** Versions of Claude Code older than the one in use, and of plugins nothing points to any more. */
async function oldPrograms(at: Where): Promise<{ claude: string[]; plugins: string[] }> {
  const versions = path.join(at.user, ".local", "share", "claude", "versions");
  const now = real(path.join(at.user, ".local", "bin", "claude"));
  const known = path.dirname(now) === real(versions); // otherwise it cannot be told which one is in use
  const claude = known ? (await list(versions)).filter((v) => newer(path.basename(v), path.basename(now)) < 0) : [];
  let used: Set<string>;
  try {
    const all = Object.values<any>(JSON.parse(await fs.promises.readFile(path.join(at.home, "plugins", "installed_plugins.json"), "utf8")).plugins).flat();
    used = new Set(all.map((p) => real(p.installPath)));
  } catch {
    return { claude, plugins: [] };
  }
  const deeper = async (dirs: string[]) => (await Promise.all(dirs.map(list))).flat();
  const plugins = (await deeper(await deeper(await list(path.join(at.home, "plugins", "cache"))))).filter((v) => /^\d/.test(path.basename(v)) && !used.has(real(v)));
  return { claude, plugins };
}

/** Browsers downloaded for tests of which a newer one is there too. */
async function oldBrowsers(at: Where): Promise<string[]> {
  const puppeteer = (await Promise.all((await list(path.join(at.user, ".cache", "puppeteer"))).map(list))).flat();
  const kinds = new Map<string, string[]>();
  for (const p of [...(await list(path.join(at.cache, "ms-playwright"))), ...puppeteer]) {
    const kind = /^([a-z_\d]+)-\d[\d.]*$/i.exec(path.basename(p))?.[1];
    if (kind) kinds.set(path.dirname(p) + kind, [...(kinds.get(path.dirname(p) + kind) ?? []), p]);
  }
  return [...kinds.values()].flatMap((k) => k.sort((a, b) => newer(path.basename(a), path.basename(b))).slice(0, -1));
}

/** Profiles that test browsers use again and again. They hold sign-ins, so only what the browser can fetch again goes. */
async function profileCaches(at: Where, busy: (profile: string) => boolean): Promise<string[]> {
  const mcp = (await list(path.join(at.cache, "ms-playwright"))).filter((p) => path.basename(p).startsWith("mcp-"));
  const all = [...(await list(at.home)), ...mcp, ...(await list(path.join(at.cache, "ms-playwright-mcp"))), ...(await list(path.join(at.user, ".cache", "chrome-devtools-mcp")))];
  const profiles = all.filter((p) => fs.existsSync(path.join(p, "Local State")) && !busy(p));
  const inside = await Promise.all(profiles.map(async (p) => {
    const people = (await list(p)).filter((d) => /^(Default|Profile \d+)$/.test(path.basename(d)));
    return [
      ...people.flatMap((d) => ["Cache", "Code Cache", "GPUCache", "DawnGraphiteCache", "DawnWebGPUCache"].map((n) => path.join(d, n))),
      ...["GrShaderCache", "ShaderCache", "GraphiteDawnCache", "component_crx_cache", "extensions_crx_cache"].map((n) => path.join(p, n)),
    ];
  }));
  return inside.flat().filter((p) => fs.existsSync(p));
}

/** Copies of Claude's settings but for the newest, and kept file versions of chats that no longer exist. */
async function oldCopies(at: Where): Promise<string[]> {
  const settings = (await list(path.join(at.home, "backups"))).filter((p) => /^\.claude\.json\./.test(path.basename(p))).sort(newer).slice(0, -1);
  const logs = (await Promise.all((await list(path.join(at.home, "projects"))).map(list))).flat().filter((p) => p.endsWith(".jsonl"));
  const there = new Set(logs.map((p) => path.basename(p, ".jsonl")));
  const history = there.size ? (await list(path.join(at.home, "file-history"))).filter((p) => !there.has(path.basename(p))) : [];
  return [...settings, ...history];
}

/** Pictures, videos and backup copies Claude made. Which command made what does not change, so it is looked up once per list. */
let proof: Made[] = [];
function madeByClaude(at: Where): Promise<Made[]> {
  const never = [at.home, at.temp, at.cache, ...["Library", "AppData", ".Trash", ".cache", ".local"].map((d) => path.join(at.user, d))];
  return new Promise((ok) => {
    const w = new Worker(path.join(__dirname, "madeWorker.js"), { workerData: { logs: path.join(at.home, "projects"), home: at.user, never } });
    w.once("message", (m: Made[]) => ok(m));
    w.once("error", () => ok([]));
    w.once("exit", () => ok([]));
  });
}

/** Browsers and editors a chat started for testing whose chat has since closed. Never the person's own. */
export function strayBrowsers(procs: Map<number, Proc>): Proc[] {
  const test = /--(user-data-dir|profile)[= ]\S*(\/T\/|\/tmp\/|\/\.claude\/|ms-playwright|puppeteer|playwright)/;
  return [...procs.values()].filter((p) => {
    if (!/chrom|webkit|firefox|electron|\bcode\b|cursor|codium|windsurf/i.test(p.command) || / --type=/.test(p.command) || !test.test(p.command)) return false;
    const seen = new Set<number>();
    for (let up = procs.get(p.ppid); up && !seen.has(up.pid); up = procs.get(up.ppid)) {
      seen.add(up.pid);
      // Still under a chat, an editor or a test somebody is running.
      if (/claude|mcp|node|python|java|code helper|\bcode\b|cursor|codium/i.test(up.command)) return false;
    }
    return true;
  });
}

export async function find(at: Where, now = Date.now(), again = false): Promise<Pile[]> {
  const making = again ? Promise.resolve(proof) : madeByClaude(at);
  const live = chats();
  const ids = new Set(live.map((s) => s.sessionId));
  // Nothing an open chat made or touched can be older than the chat itself.
  const oldest = Math.min(now, ...live.map((s) => s.startedAt ?? 0));
  const [procs, open] = await Promise.all([processes(), openPaths()]);
  const inUse = (p: string) => (open ? open.some((o) => under(o, p)) : process.platform !== "win32"); // cannot tell: leave it

  const pick = async (paths: string[], before: number, sockets = false): Promise<Item[]> => {
    const items: Item[] = [];
    for (const p of paths) {
      if (inUse(p) || at.keep.some((k) => under(p, k) || under(k, p))) continue;
      const bytes = await idle(p, before, sockets);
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

  // An editor started with a folder of its own. It keeps its people's settings in User, and has sockets even when closed.
  const inProfiles = (await Promise.all(at.profiles.map(list))).flat().filter((p) => !under(p, at.temp) && !under(at.temp, p));
  const isEditor = (p: string) => fs.existsSync(path.join(p, "User", "globalStorage")) && fs.existsSync(path.join(p, "logs"));
  const editors = [...inProfiles, ...(await Promise.all(inProfiles.map(list))).flat()].filter(isEditor);

  const running = (p: string) => inUse(p) || [...(procs?.values() ?? [])].some((x) => x.command.includes(p));
  const [programs, browsers, caches, copies] = await Promise.all([oldPrograms(at), oldBrowsers(at), profileCaches(at, running), oldCopies(at)]);
  const closed = async (dir: string) => (await list(path.join(at.home, dir))).filter((p) => !ids.has(path.basename(p).replace(/\.\w+$/, "")));
  const logs = (await Promise.all((await list(path.join(at.cache, "claude-cli-nodejs"))).map(list))).flat();
  proof = await making;
  const mine = proof.filter((m) => !ids.has(m.chat));
  const media = new Map<string, string[]>();
  for (const m of mine) if (!m.backup) media.set(m.root, [...(media.get(m.root) ?? []), m.path]);

  const stray = strayBrowsers(procs ?? new Map());
  const people = live.flatMap((s) => (s.pid ? [s.pid] : []));
  const left = procs ? leftRunning(procs, await startedBy(), ids, people).filter((p) => !stray.some((s) => s.pid === p.pid)) : [];
  const ports = await openFiles(left.flatMap((p) => family(procs!, p.pid)));
  const port = (p: Proc) => {
    const at = family(procs!, p.pid).map((x) => ports.get(x)?.port).find(Boolean);
    return at && !p.command.includes(String(at)) ? `, on port ${at}` : "";
  };
  // A window in which somebody is talking to Claude is being used, whoever opened it.
  const windows = procs && at.desk ? new Opened(at.desk).all().filter((w) => !family(procs, w.pid).some((p) => people.includes(p))) : [];

  const piles: Pile[] = [
    {
      title: "Work folders of closed chats",
      items: [...(await pick(chatFolders, now - DAY)), ...(await pick(await list(path.join(at.temp, "s")), week))],
    },
    {
      title: "Claude's old temp files",
      items: [
        ...(await pick([...loose, ...(await list(path.join(at.temp, "bash-edit-diff"))), ...[...inHome, ...(await list(path.join(at.home, "plugins")))].filter((p) => /\.tmp\./.test(path.basename(p)))], now - DAY)),
        ...(await pick([
          ...(await list(path.join(at.home, "shell-snapshots"))).filter((p) => /^snapshot-.*\.sh$/.test(path.basename(p))),
          ...(await list(path.join(at.home, "session-env"))).filter((p) => !ids.has(path.basename(p))),
        ], week)),
      ],
    },
    { title: "Profiles left by test browsers and editors", trash: true, items: [...(await pick(profiles, now - HOUR)), ...(procs ? await pick(editors.filter((p) => !running(p)), now - HOUR, true) : [])] },
    { title: "Caches of test browsers", items: await pick(caches, now - HOUR) },
    { title: "Old logs and pasted pictures of closed chats", items: await pick([...logs, ...(await closed("debug")), ...(await closed("image-cache"))], week) },
    { title: "Old versions of Claude Code and plugins", items: [...(await pick(programs.claude, now - DAY)), ...(await pick(programs.plugins, week))] },
    { title: "Old backup copies", trash: true, items: await pick([...copies, ...mine.filter((m) => m.backup).map((m) => m.path)], now - DAY) },
    { title: "Older test browsers", ask: true, items: await pick(browsers, now - DAY) },
    ...(await Promise.all([...media].map(async ([root, paths]) => (
      { title: `Pictures and videos Claude made in ${path.basename(root)}`, trash: true, ask: true, items: await pick(paths, now - DAY) })))),
    { title: "Test browsers and editors still open", items: [], running: stray.map((p) => ({ pid: p.pid, what: hidden(p.command) })) },
    ...left.map((p): Pile => ({ title: `Left running by a closed chat: ${said(p.command)}${port(p)}`, ask: true, items: [], running: [{ pid: p.pid, what: hidden(p.command) }] })),
    ...windows.map((w): Pile => ({ title: `Editor window a chat opened: ${w.name}`, ask: true, items: [], running: [{ pid: w.pid, what: w.name, window: true }] })),
  ];
  return piles.filter((p) => p.items.length || p.running?.length);
}

export interface Cleared {
  bytes: number;
  trashed: number;
  kept: number;
  stopped: number;
  windows: number;
}

/** Clears the chosen piles. Everything is looked at again first, and anything in use by now is kept. */
export async function clear(piles: Pile[], at: Where, toTrash: (p: string) => PromiseLike<void>): Promise<Cleared> {
  const now = await find(at, Date.now(), true);
  const still = new Map(now.flatMap((p) => p.items.map((i) => [i.path, i])));
  const open = new Set(now.flatMap((p) => p.running ?? []).map((r) => r.pid));
  const procs = (await processes()) ?? new Map<number, Proc>();
  const done: Cleared = { bytes: 0, trashed: 0, kept: 0, stopped: 0, windows: 0 };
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
    for (const { pid, window } of pile.running ?? []) {
      if (!open.has(pid)) continue; // closed by itself, and the number may be someone else's by now
      if (window) {
        new Opened(at.desk).close(pid);
        done.windows++;
        continue;
      }
      const all = family(procs, pid).filter(stop);
      if (all.length) done.stopped++;
    }
  }
  return done;
}

const stop = (pid: number) => {
  try {
    return process.kill(pid);
  } catch {
    return false; // it ended by itself
  }
};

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
  p.running?.length ? (p.running[0].window ? "1 window" : many(p.running.length, "program")) : `${many(p.items.length, "item")}, ${size(p.items.reduce((n, i) => n + i.bytes, 0))}${p.trash ? `, goes to the ${BIN}` : ""}`;
