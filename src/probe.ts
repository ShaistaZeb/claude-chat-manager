import * as fs from "fs";
import * as path from "path";
import { fromFiles, fromText, Pace, Progress } from "./progress";
import { alive, claudeHome, Open, openFiles, Proc, processes, samePath } from "./system";
import { currentStep, findJob, JobInfo, Ledger, Step, tail } from "./transcript";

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
  /** Open in an editor, not in a terminal. */
  tab: boolean;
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

const TASK = /[\\/]tasks[\\/]([\w-]+)\.output$/;
const KEEP_ENDED = 10 * 60_000;

export interface Chat {
  pid: number;
  sessionId: string;
  name?: string;
  cwd?: string;
  status?: string;
  waitingFor?: string;
  statusUpdatedAt?: number;
  startedAt?: number;
  entrypoint?: string;
}

/** The open chats, from the small status files Claude Code keeps. */
export function chats(): Chat[] {
  const dir = path.join(claudeHome(), "sessions");
  let names: string[] = [];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  return names.filter((n) => n.endsWith(".json")).flatMap((n) => {
    try {
      const s = JSON.parse(fs.readFileSync(path.join(dir, n), "utf8"));
      return typeof s.sessionId === "string" && alive(s.pid) ? [s] : [];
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
  private finished = new Set<string>();
  private ledger = new Ledger();

  /** `here` names this window's folders, for systems that do not say which window a chat runs in. */
  constructor(private here: () => string[] = () => []) {}

  async look(): Promise<Snapshot> {
    const now = Date.now();
    const chatting = chats();
    if (!chatting.length) {
      for (const m of [this.running, this.ended, this.steps, this.transcripts, this.info]) m.clear();
      return { now, sessions: [] };
    }
    const procs = await processes(now);
    const kids = new Map<number, number[]>();
    for (const p of procs?.values() ?? []) {
      const k = kids.get(p.ppid);
      if (k) k.push(p.pid);
      else kids.set(p.ppid, [p.pid]);
    }
    const below = (pid: number): number[] => (kids.get(pid) ?? []).flatMap((k) => (k === pid ? [] : [k, ...below(k)]));

    // Numbers are used again, so the program has to be Claude too.
    const live = procs ? chatting.filter((s) => /claude/i.test(procs.get(s.pid)?.command ?? "")) : chatting;
    const trees = new Map(live.map((s) => [s.pid, below(s.pid)]));
    const open = await openFiles([...new Set([...trees.values()].flat())]);

    const stillRunning = new Set<string>();
    const watched = new Set<string>();
    const sessions: Session[] = [];
    for (const s of live) {
      const file = this.transcript(s);
      const session: Session = {
        id: s.sessionId, pid: s.pid, cwd: s.cwd ?? "", own: this.own(s, procs), tab: s.entrypoint === "claude-vscode",
        name: s.name || path.basename(s.cwd ?? "") || "Claude",
        busy: s.status === "busy" || s.status === "waiting",
        waiting: s.status === "waiting" ? s.waitingFor || "answer" : undefined,
        jobs: [], helpers: [],
      };
      if (file && session.busy) session.step = await this.step(file);

      const add = (job: Job) => {
        session.jobs.push(job);
        stillRunning.add(job.id);
        this.running.set(job.id, { session: s.sessionId, job });
      };
      if (procs) {
        const tasks = new Map<string, { output: string; holders: number[] }>();
        for (const pid of trees.get(s.pid) ?? []) {
          for (const log of open.get(pid)?.logs ?? []) {
            const id = log.includes(s.sessionId) && log.match(TASK)?.[1];
            if (!id) continue;
            const t = tasks.get(id);
            if (t) t.holders.push(pid);
            else tasks.set(id, { output: log, holders: [pid] });
          }
        }
        for (const [id, { output, holders }] of tasks) {
          const pids = [...new Set(holders.flatMap((p) => [p, ...below(p)]))].filter((p) => procs.has(p));
          const root = procs.get(pids.reduce((a, b) => (procs.get(b)!.started < procs.get(a)!.started ? b : a)))!;
          const found = await this.measure(id, output, pids, procs, open, now);
          watched.add(id);
          const info = file ? await this.jobInfo(file, id, root.started) : undefined;
          if (!info) {
            // A command Claude is waiting for, not a background job: it belongs to the current step.
            if (found.progress) session.stepProgress = found.progress;
            continue;
          }
          add({
            id, title: tidy(info.title), started: root.started, pid: root.pid, output, log: found.log, progress: found.progress,
            partOfMore: found.counter !== undefined && found.counter !== root.pid,
            port: found.progress ? undefined : serves(root.pid, (p) => kids.get(p) ?? [], (p) => open.get(p)?.port),
          });
        }
      } else if (file) {
        for (const { id, output, started } of await this.ledger.running(file, s.startedAt ?? 0).catch(() => [])) {
          if ((await exitCode(output)) !== undefined) continue;
          const found = await this.measure(id, output, [], new Map(), open, now);
          watched.add(id);
          const info = await this.jobInfo(file, id, started);
          const port = found.progress ? undefined : saysPort(await tail(output, 16 << 10).catch(() => ""));
          add({ id, title: tidy(info?.title ?? "Background job"), started, pid: 0, output, log: found.log, progress: found.progress, port });
        }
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
      const session = sessions.find((s) => s.id === was.session);
      if (!session || now - was.job.ended!.at > KEEP_ENDED) this.ended.delete(id);
      else session.jobs.push(was.job);
    }
    this.pace.keep(watched);
    return { now, sessions };
  }

  private own(s: Chat, procs?: Map<number, Proc>): boolean {
    if (!procs) return s.entrypoint === "claude-vscode" && this.here().some((f) => samePath(f, s.cwd ?? ""));
    for (let p = procs.get(s.pid), left = 50; p && p.pid > 1 && left; p = procs.get(p.ppid), left--) if (p.pid === process.pid) return true;
    return false;
  }

  private transcript({ sessionId: id, cwd }: Chat): string | undefined {
    const known = this.transcripts.get(id);
    if (known) return known;
    const root = path.join(claudeHome(), "projects");
    try {
      const likely = (cwd ?? "").replace(/[^A-Za-z0-9]/g, "-");
      for (const dir of [likely, ...fs.readdirSync(root)]) {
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

  private async jobInfo(file: string, id: string, started: number): Promise<JobInfo | undefined> {
    const known = this.info.get(id);
    if (known) return known;
    try {
      // After one full look, only new lines can still name it.
      const born = this.looked.has(id) ? Date.now() : started;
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
      const note = path.join(dir, n);
      if (!id || this.finished.has(note)) continue;
      try {
        const meta = JSON.parse(fs.readFileSync(note, "utf8"));
        if (meta.finished) {
          this.finished.add(note);
          continue;
        }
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

/** The address a server prints when it starts. */
export const saysPort = (text: string): number | undefined =>
  +(text.match(/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]):(\d{2,5})\b/)?.[1] ?? 0) || undefined;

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
  return String(title).replace(/\s+in the background$/i, "").split("\n")[0].slice(0, 140);
}
