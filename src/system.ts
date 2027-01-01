import { execFile } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

// Everything that differs between macOS, Linux and Windows is in this file.

let home = "";
/** Claude Code's own folder. People can move it with CLAUDE_CONFIG_DIR. */
export const claudeHome = () => home || process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude");
/** Only when it was moved: naming the usual folder makes Claude look for its settings elsewhere. */
export const homeEnv = () => (home ? { CLAUDE_CONFIG_DIR: home } : {});
export const useHome = (dir: string | undefined) => (home = (dir ?? "").replace(/^~(?=$|[\\/])/, os.homedir()));

export interface Proc {
  pid: number;
  ppid: number;
  started: number;
  command: string;
}
export interface Open {
  logs: Set<string>;
  port?: number;
}

export function run(cmd: string, args: string[], timeout = 10_000): Promise<string> {
  // lsof exits 1 when any process has gone away, and its output is still good.
  return new Promise((ok) =>
    execFile(cmd, args, { maxBuffer: 64 << 20, timeout, windowsHide: true, env: { ...process.env, LC_ALL: "C" } }, (_e, out) => ok(out ?? "")),
  );
}

export function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

const real = (p: string) => {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return path.resolve(p);
  }
};
export function samePath(a: string, b: string): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const [x, y] = [real(a), real(b)];
  return x === y || (process.platform === "win32" && x.toLowerCase() === y.toLowerCase());
}

export function age(etime: string): number {
  const m = etime.match(/^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)$/);
  return m ? (((+(m[1] ?? 0) * 24 + +(m[2] ?? 0)) * 60 + +m[3]) * 60 + +m[4]) * 1000 : 0;
}

/** Every running program, or nothing on a system that does not say. */
export async function processes(now = Date.now()): Promise<Map<number, Proc> | undefined> {
  if (process.platform === "win32") return undefined;
  if (process.platform === "linux") return procfs();
  const all = new Map<number, Proc>();
  for (const line of (await run("/bin/ps", ["-axww", "-o", "pid=,ppid=,etime=,command="])).split("\n")) {
    const m = line.match(/^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/);
    if (m) all.set(+m[1], { pid: +m[1], ppid: +m[2], started: now - age(m[3]), command: m[4] });
  }
  // An empty list means ps failed. Taking it as "nothing runs" would call every job cut off.
  return all.size ? all : undefined;
}

/** Which chat started each program. Programs hand this on to whatever they start. Nothing else from their settings is kept. */
export async function startedBy(root = "/proc"): Promise<Map<number, { chat: string; claude?: number }>> {
  const all = new Map<number, { chat: string; claude?: number }>();
  const look = (pid: number, text: string) => {
    const chat = /(?:^|[\s\0])CLAUDE_CODE_SESSION_ID=([\w-]{8,64})(?=[\s\0]|$)/.exec(text)?.[1];
    if (chat) all.set(pid, { chat, claude: Number(/[\s\0]CLAUDE_PID=(\d+)/.exec(text)?.[1]) || undefined });
  };
  if (process.platform === "linux") {
    for (const n of fs.readdirSync(root).filter((x) => /^\d+$/.test(x))) {
      try {
        look(+n, fs.readFileSync(`${root}/${n}/environ`, "utf8"));
      } catch {
        // someone else's program, or it ended
      }
    }
  } else if (process.platform === "darwin") {
    for (const line of (await run("/bin/ps", ["-xwwE", "-o", "pid=,command="])).split("\n")) look(parseInt(line, 10), line);
  }
  return all;
}

const TICKS = 100; // per second, on every Linux in use

export function procfs(root = "/proc"): Map<number, Proc> | undefined {
  try {
    const boot = +(fs.readFileSync(`${root}/stat`, "utf8").match(/^btime (\d+)/m)?.[1] ?? 0) * 1000;
    const all = new Map<number, Proc>();
    for (const n of fs.readdirSync(root)) {
      if (!/^\d+$/.test(n)) continue;
      try {
        const stat = fs.readFileSync(`${root}/${n}/stat`, "utf8");
        // The name sits in brackets and may itself hold spaces and brackets.
        const f = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
        const command = fs.readFileSync(`${root}/${n}/cmdline`, "utf8").replace(/\0+$/, "").replace(/\0/g, " ");
        all.set(+n, { pid: +n, ppid: +f[1], started: boot + (+f[19] * 1000) / TICKS, command });
      } catch {
        // ended while we were looking
      }
    }
    return all.size ? all : undefined;
  } catch {
    return undefined;
  }
}

const isLog = (fd: string, file: string) =>
  // 000003.log is a browser's own
  fd === "1" || fd === "2" || (/\.(log|txt|out|output)$/.test(file) && !/\/\d{6}\.log$/.test(file));

/** The files these programs are writing to, and the port they listen on. */
export async function openFiles(pids: number[]): Promise<Map<number, Open>> {
  if (!pids.length) return new Map();
  return process.platform === "linux" ? procfsOpen(pids) : lsofOpen(await run("/usr/sbin/lsof", ["-nP", "-w", "-FpfatnT", "-p", pids.join(",")]));
}

export function lsofOpen(out: string): Map<number, Open> {
  const found = new Map<number, Open>();
  const blank = { fd: "", access: "", type: "", name: "", listen: false };
  let pid = 0;
  let f = { ...blank };
  const flush = () => {
    const o = found.get(pid);
    if (!o || !f.fd) return;
    if (f.listen) o.port ??= +(f.name.match(/:(\d+)$/)?.[1] ?? 0) || undefined;
    if (f.type === "REG" && /[wu]/.test(f.access) && isLog(f.fd, f.name)) o.logs.add(f.name);
  };
  for (const line of out.split("\n")) {
    const v = line.slice(1);
    if (line[0] === "p") {
      flush();
      f = { ...blank };
      found.set((pid = +v), { logs: new Set() });
    } else if (line[0] === "f") {
      flush();
      f = { ...blank, fd: v };
    } else if (line[0] === "a") f.access = v;
    else if (line[0] === "t") f.type = v;
    else if (line[0] === "n") f.name = v;
    else if (line === "TST=LISTEN") f.listen = true;
  }
  flush();
  return found;
}

export function procfsOpen(pids: number[], root = "/proc"): Map<number, Open> {
  const ports = new Map<string, number>();
  for (const f of ["tcp", "tcp6"]) {
    try {
      for (const line of fs.readFileSync(`${root}/net/${f}`, "utf8").split("\n").slice(1)) {
        const c = line.trim().split(/\s+/);
        if (c[3] === "0A") ports.set(c[9], parseInt(c[1].split(":").pop()!, 16));
      }
    } catch {
      // no such network here
    }
  }
  const found = new Map<number, Open>();
  for (const pid of pids) {
    const o: Open = { logs: new Set() };
    found.set(pid, o);
    let fds: string[] = [];
    try {
      fds = fs.readdirSync(`${root}/${pid}/fd`);
    } catch {
      continue;
    }
    for (const fd of fds) {
      try {
        const to = fs.readlinkSync(`${root}/${pid}/fd/${fd}`);
        const socket = to.match(/^socket:\[(\d+)\]$/)?.[1];
        if (socket) o.port ??= ports.get(socket);
        else if (to[0] === "/" && isLog(fd, to) && fs.statSync(to).isFile()) {
          const flags = parseInt(fs.readFileSync(`${root}/${pid}/fdinfo/${fd}`, "utf8").match(/^flags:\s*(\d+)/m)?.[1] ?? "0", 8);
          if (flags & 3) o.logs.add(to);
        }
      } catch {
        // closed while we were looking
      }
    }
  }
  return found;
}

/** Every path this person's programs hold open, or nothing when that cannot be known. */
export async function openPaths(root = "/proc"): Promise<string[] | undefined> {
  if (process.platform === "win32") return undefined;
  if (process.platform !== "linux") {
    const out = await run("/usr/sbin/lsof", ["-nP", "-w", "-u", String(os.userInfo().uid), "-Fn"], 30_000);
    const all = out.split("\n").filter((l) => l.startsWith("n/")).map((l) => l.slice(1));
    return all.length ? all : undefined;
  }
  const all = new Set<string>();
  for (const n of fs.readdirSync(root).filter((x) => /^\d+$/.test(x))) {
    try {
      for (const l of ["cwd", ...fs.readdirSync(`${root}/${n}/fd`).map((f) => `fd/${f}`)]) {
        const to = fs.readlinkSync(`${root}/${n}/${l}`);
        if (to[0] === "/") all.add(to);
      }
    } catch {
      // someone else's program, or it ended
    }
  }
  return all.size ? [...all] : undefined;
}

/** Plays a sound here. False when this computer has nothing to play it with. */
export async function play(file: string, volume: number): Promise<boolean> {
  const tries: [string, string[]][] =
    process.platform === "darwin" ? [["/usr/bin/afplay", ["-v", String(volume), file]]]
    : process.platform === "win32" ? [["powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `(New-Object System.Media.SoundPlayer '${file.replace(/'/g, "''")}').PlaySync()`]]]
    : [["paplay", [`--volume=${Math.round(volume * 65536)}`, file]], ["pw-play", [`--volume=${volume}`, file]], ["aplay", ["-q", file]]];
  for (const [cmd, args] of tries) {
    if (await new Promise((ok) => execFile(cmd, args, { timeout: 10_000, windowsHide: true }, (e) => ok(!e)))) return true;
  }
  return false;
}
