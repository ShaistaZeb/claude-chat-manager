import { execFile } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { fromFiles, fromText, Pace, Progress } from "./progress";
import { currentStep, findJob, JobInfo, Step, tail } from "./transcript";

export interface Job {
  id: string;
  title: string;
  started: number;
  log: string;
  output: string;
  pid: number;
  progress?: Progress;
  /** The counted work is one command inside a longer script, so more may follow. */
  partOfMore?: boolean;
  port?: number;
  ended?: { at: number; result: "done" | "failed" | "stopped" };
}
export interface Helper {
  id: string;
  title: string;
  doing?: string;
}
export interface Session {
  id: string;
  name: string;
  pid: number;
  cwd: string;
  /** Runs inside this VS Code window, so reloading the window ends it. */
  own: boolean;
  busy: boolean;
  /** Stopped until the person answers: "permission prompt" and the like. */
  waiting?: string;
  step?: Step;
  stepProgress?: Progress;
  jobs: Job[];
  helpers: Helper[];
}
export interface Snapshot {
  now: number;
  sessions: Session[];
}

export interface Proc {
  pid: number;
  ppid: number;
  started: number;
  command: string;
}
interface Open {
  logs: Set<string>;
  port?: number;
}

export const HOME = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude");
const TASK = /\/tasks\/([\w-]+)\.output$/;
const KEEP_ENDED = 10 * 60_000;

function run(cmd: string, args: string[]): Promise<string> {
  // lsof exits 1 when any process has gone away, and its output is still good.
  return new Promise((ok) =>
    execFile(cmd, args, { maxBuffer: 64 << 20, timeout: 10_000, env: { ...process.env, LC_ALL: "C" } }, (_e, out) => ok(out ?? "")),
  );
}

export function age(etime: string): number {
  const m = etime.match(/^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)$/);
  return m ? (((+(m[1] ?? 0) * 24 + +(m[2] ?? 0)) * 60 + +m[3]) * 60 + +m[4]) * 1000 : 0;
}

export async function processes(now: number): Promise<Map<number, Proc>> {
  const all = new Map<number, Proc>();
  for (const line of (await run("ps", ["-axww", "-o", "pid=,ppid=,etime=,command="])).split("\n")) {
    const m = line.match(/^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/);
    if (m) all.set(+m[1], { pid: +m[1], ppid: +m[2], started: now - age(m[3]), command: m[4] });
  }
  return all;
}

async function openFiles(pids: number[]): Promise<Map<number, Open>> {
  const found = new Map<number, Open>();
  if (!pids.length) return found;
  const out = await run("lsof", ["-nP", "-w", "-FpfatnT", "-p", pids.join(",")]);
  let pid = 0;
  let f = { fd: "", access: "", type: "", name: "", listen: false };
  const flush = () => {
    const o = found.get(pid);
    if (!o || !f.fd) return;
    if (f.listen) o.port ??= +(f.name.match(/:(\d+)$/)?.[1] ?? 0) || undefined;
    const output = f.fd === "1" || f.fd === "2" || (/\.(log|txt|out|output)$/.test(f.name) && !/\/\d{6}\.log$/.test(f.name)); // 000003.log is a browser's own
    if (f.type === "REG" && /[wu]/.test(f.access) && output) o.logs.add(f.name);
  };
  for (const line of out.split("\n")) {
    const v = line.slice(1);
    if (line[0] === "p") {
      flush();
      f = { fd: "", access: "", type: "", name: "", listen: false };
      found.set((pid = +v), { logs: new Set() });
    } else if (line[0] === "f") {
      flush();
      f = { fd: v, access: "", type: "", name: "", listen: false };
    } else if (line[0] === "a") f.access = v;
    else if (line[0] === "t") f.type = v;
    else if (line[0] === "n") f.name = v;
    else if (line === "TST=LISTEN") f.listen = true;
  }
  flush();
  return found;
}

export interface Chat {
  pid: number;
  sessionId: string;
  name?: string;
  cwd?: string;
  status?: string;
  waitingFor?: string;
  statusUpdatedAt?: number;
  startedAt?: number;
}

/** The open chats, from the small status files Claude Code keeps. */
export function chats(): Chat[] {
  const dir = path.join(HOME, "sessions");
  let names: string[] = [];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  return names.filter((n) => n.endsWith(".json")).flatMap((n) => {
    try {
      const s = JSON.parse(fs.readFileSync(path.join(dir, n), "utf8"));
      process.kill(s.pid, 0);
      return s.sessionId ? [s] : [];
    } catch {
      return [];
    }
  });
}

/**
 * The port of a job that is only a server. A test run also starts a server, but next to its
 * workers and browsers, so every branch above the listener has to lead to one.
 */
export function serves(pid: number, kids: (pid: number) => number[], port: (pid: number) => number | undefined): number | undefined {
  const own = port(pid);
  if (own) return own;
  const below = kids(pid).map((k) => serves(k, kids, port));
  return below.every(Boolean) ? below[0] : undefined;
}

/** The code a job ended with, or nothing when it is running or was cut off. */
export async function exitCode(output: string): Promise<string | undefined> {
  return (await tail(output, 200).catch(() => "")).match(/\[exited with code (\d+)\]\s*$/)?.[1];
}

export class Probe {
  private info = new Map<string, JobInfo>();
  private looked = new Set<string>();
  private pace = new Pace();
  private running = new Map<string, { session: string; job: Job }>();
  private ended = new Map<string, { session: string; job: Job }>();
  private steps = new Map<string, { stamp: string; step?: Step }>();
  private transcripts = new Map<string, string>();

  async look(): Promise<Snapshot> {
    const now = Date.now();
    const procs = await processes(now);
    const kids = new Map<number, number[]>();
    for (const p of procs.values()) kids.set(p.ppid, [...(kids.get(p.ppid) ?? []), p.pid]);
    const below = (pid: number): number[] => (kids.get(pid) ?? []).flatMap((k) => [k, ...below(k)]);

    const live = chats().filter((s) => /claude/i.test(procs.get(s.pid)?.command ?? ""));
    const trees = new Map(live.map((s) => [s.pid, below(s.pid)]));
    const open = await openFiles([...new Set([...trees.values()].flat())]);

    const inside = (pid: number): boolean => pid === process.pid || (pid > 1 && procs.has(pid) && inside(procs.get(pid)!.ppid));
    const stillRunning = new Set<string>();
    const watched = new Set<string>();
    const sessions: Session[] = [];
    for (const s of live) {
      const file = this.transcript(s.sessionId);
      const session: Session = { id: s.sessionId, pid: s.pid, cwd: s.cwd ?? "", own: inside(s.pid), name: s.name || path.basename(s.cwd ?? "") || "Claude", busy: s.status === "busy" || s.status === "waiting", waiting: s.status === "waiting" ? s.waitingFor || "answer" : undefined, jobs: [], helpers: [] };
      if (file && session.busy) session.step = await this.step(file);

      const byTask = new Map<string, number[]>();
      const outputs = new Map<string, string>();
      for (const pid of trees.get(s.pid) ?? []) {
        for (const log of open.get(pid)?.logs ?? []) {
          const id = log.includes(s.sessionId) && log.match(TASK)?.[1];
          if (!id) continue;
          outputs.set(id, log);
          byTask.set(id, [...(byTask.get(id) ?? []), pid]);
        }
      }
      for (const [id, holders] of byTask) {
        const output = outputs.get(id)!;
        const pids = [...new Set(holders.flatMap((p) => [p, ...below(p)]))].filter((p) => procs.has(p));
        const root = procs.get(pids.reduce((a, b) => (procs.get(b)!.started < procs.get(a)!.started ? b : a)))!;
        const found = await this.measure(id, output, pids, procs, open, now);
        watched.add(id);
        const info = file ? await this.jobInfo(file, id, output) : undefined;
        if (!info) {
          // A command Claude is waiting for, not a background job: it belongs to the current step.
          if (found.progress) session.stepProgress = found.progress;
          continue;
        }
        const port = serves(root.pid, (p) => kids.get(p) ?? [], (p) => open.get(p)?.port);
        const job: Job = {
          id, title: tidy(info.title), started: root.started, pid: root.pid, output, log: found.log, progress: found.progress,
          partOfMore: found.counter !== undefined && found.counter !== root.pid,
          port: found.progress ? undefined : port,
        };
        session.jobs.push(job);
        stillRunning.add(id);
        this.running.set(id, { session: s.sessionId, job });
      }
      if (file) session.helpers = await this.helpers(file, s.startedAt ?? 0, now);
      sessions.push(session);
    }

    for (const [id, was] of this.running) {
      if (stillRunning.has(id)) continue;
      this.running.delete(id);
      const code = await exitCode(was.job.output);
      was.job.ended = { at: now, result: code === undefined ? "stopped" : code === "0" ? "done" : "failed" };
      this.ended.set(id, was);
    }
    for (const [id, was] of this.ended) {
      if (now - was.job.ended!.at > KEEP_ENDED) this.ended.delete(id);
      else sessions.find((s) => s.id === was.session)?.jobs.push(was.job);
    }
    this.pace.keep(watched);
    return { now, sessions };
  }

  private transcript(id: string): string | undefined {
    const known = this.transcripts.get(id);
    if (known) return known;
    const root = path.join(HOME, "projects");
    try {
      for (const dir of fs.readdirSync(root)) {
        const file = path.join(root, dir, id + ".jsonl");
        if (fs.existsSync(file)) {
          this.transcripts.set(id, file);
          return file;
        }
      }
    } catch {
      // no projects folder yet
    }
    return undefined;
  }

  private async step(file: string): Promise<Step | undefined> {
    try {
      const st = await fs.promises.stat(file);
      const stamp = `${st.size}:${st.mtimeMs}`;
      const known = this.steps.get(file);
      if (known?.stamp === stamp) return known.step;
      const step = await currentStep(file);
      this.steps.set(file, { stamp, step });
      return step;
    } catch {
      return undefined;
    }
  }

  private async jobInfo(file: string, id: string, output: string): Promise<JobInfo | undefined> {
    const known = this.info.get(id);
    if (known) return known;
    try {
      // After one full look, only new lines can still name it.
      const born = this.looked.has(id) ? Date.now() : (await fs.promises.stat(output)).birthtimeMs;
      this.looked.add(id);
      const found = await findJob(file, id, born);
      if (found) this.info.set(id, found);
      return found;
    } catch {
      return undefined;
    }
  }

  private async measure(id: string, output: string, pids: number[], procs: Map<number, Proc>, open: Map<number, Open>, now: number) {
    const logs = [...new Set([output, ...pids.flatMap((p) => [...(open.get(p)?.logs ?? [])])])]
      .flatMap((file) => {
        try {
          const st = fs.statSync(file);
          return [{ file, at: st.mtimeMs, size: st.size }];
        } catch {
          return [];
        }
      })
      .sort((a, b) => b.at - a.at);
    const log = (logs.find((l) => l.size > 0) ?? { file: output }).file;

    const texts = new Map<string, string>();
    for (const l of logs) texts.set(l.file, await tail(l.file, 16 << 10).catch(() => ""));
    for (const text of texts.values()) {
      const p = fromText(text);
      if (p) return { log, progress: this.pace.add(id, p, now) };
    }
    for (const pid of pids) {
      const proc = procs.get(pid)!;
      const mine = [...(open.get(pid)?.logs ?? [])].map((f) => texts.get(f) ?? "").join("\n");
      const p = fromFiles(folders(proc.command + "\n" + mine), proc.command, proc.started, now);
      if (p) return { log, progress: p, counter: pid };
    }
    return { log };
  }

  private async helpers(file: string, sessionStarted: number, now: number): Promise<Helper[]> {
    const dir = path.join(file.replace(/\.jsonl$/, ""), "subagents");
    let names: string[];
    try {
      names = fs.readdirSync(dir);
    } catch {
      return [];
    }
    const out: Helper[] = [];
    for (const n of names) {
      const id = n.match(/^agent-(.+)\.meta\.json$/)?.[1];
      if (!id) continue;
      try {
        const meta = JSON.parse(fs.readFileSync(path.join(dir, n), "utf8"));
        if (meta.finished) continue;
        const log = path.join(dir, `agent-${id}.jsonl`);
        const at = fs.statSync(log).mtimeMs;
        // Helpers cut off with their chat never get marked finished, so quiet ones are left out.
        if (at < sessionStarted || now - at > 15 * 60_000) continue;
        out.push({ id, title: tidy(meta.description || "Helper"), doing: (await this.step(log))?.text });
      } catch {
        // half written
      }
    }
    return out;
  }
}

/** Real folders named in a command line or a log. */
export function folders(text: string): Set<string> {
  const dirs = new Set<string>();
  const seen = new Set<string>();
  for (const m of text.matchAll(/\/[^\s'"`,;:=()<>|]+/g)) {
    if (seen.has(m[0])) continue;
    seen.add(m[0]);
    if (m[0].split("/").length < 4 || /\/(node_modules|\.git)(\/|$)/.test(m[0])) continue;
    for (const p of [m[0], path.dirname(m[0])]) {
      try {
        if (fs.statSync(p).isDirectory()) {
          dirs.add(p);
          break;
        }
      } catch {
        // not a path after all
      }
    }
  }
  return dirs;
}

function tidy(title: string): string {
  return title.replace(/\s+in the background$/i, "").split("\n")[0].slice(0, 140);
}
