import * as fs from "fs";
import * as path from "path";
import { exitCode, Job, Session, Snapshot } from "./probe";
import { fromText } from "./progress";
import { alive, Proc, samePath } from "./system";
import { tail } from "./transcript";
import { amount, left } from "./words";

const FORGET = 3 * 86_400_000;

/** One running job, written down so it can be offered again if its chat is cut off. */
export interface Note {
  id: string;
  title: string;
  at?: string;
  pid: number;
  started: number;
  output: string;
  chat: string;
  chatName: string;
  chatPid: number;
  cwd: string;
  seen: number;
}

const unfinished = (s: Session) => s.jobs.filter((j) => !j.ended);
/** Servers have no end to wait for, so they never hold a restart back. */
const worthWaiting = (j: Job) => !j.port;

/** What a restart would stop, one line each. */
export function atRisk(snap: Snapshot, everyWindow: boolean): string[] {
  return snap.sessions.filter((s) => everyWindow || s.own).flatMap((s) => {
    const jobs = unfinished(s).filter(worthWaiting).map((j) => {
      const facts = j.progress ? [amount(j.progress), left(j.progress, snap.now)].filter(Boolean).join(", ") : "";
      return facts ? `${j.title}: ${facts}` : j.title;
    });
    return s.busy ? [...jobs, s.waiting ? `${s.name}: waiting for your answer` : `${s.name}: Claude is working`] : jobs;
  });
}

export class Notes {
  private written = new Map<string, string>();
  constructor(private dir: string) {}

  private file = (id: string) => path.join(this.dir, `${id.replace(/[^\w-]/g, "_")}.json`);

  write(snap: Snapshot) {
    for (const s of snap.sessions) {
      // Ended while its chat stayed open: nothing was cut off.
      for (const j of s.jobs) if (j.ended && this.written.delete(j.id)) fs.rmSync(this.file(j.id), { force: true });
      for (const j of unfinished(s)) {
        const at = j.progress && amount(j.progress);
        if (this.written.get(j.id) === `${at}`) continue;
        const note: Note = { id: j.id, title: j.title, at, pid: j.pid, started: j.started, output: j.output, chat: s.id, chatName: s.name, chatPid: s.pid, cwd: s.cwd, seen: snap.now };
        try {
          fs.mkdirSync(this.dir, { recursive: true });
          fs.writeFileSync(this.file(j.id), JSON.stringify(note));
          this.written.set(j.id, `${at}`);
        } catch (e) {
          console.error("Claude Chats could not note a job", e);
        }
      }
    }
  }

  /**
   * Jobs that ended because their chat was closed under them. A job that finished, or that was stopped
   * while its chat stayed open, is simply forgotten. Only notes for these folders are taken, once.
   */
  async cutOff(look: () => Promise<Map<number, Proc> | undefined>, folders: string[], now: number): Promise<Note[]> {
    let names: string[] = [];
    try {
      names = fs.readdirSync(this.dir).filter((n) => n.endsWith(".json"));
    } catch {
      return [];
    }
    const cut: Note[] = [];
    if (!names.length) return cut;
    const procs = await look();
    for (const n of names) {
      const file = path.join(this.dir, n);
      let note: Note;
      try {
        note = JSON.parse(fs.readFileSync(file, "utf8"));
      } catch {
        continue;
      }
      let stopped = false;
      if (procs) {
        // ps counts whole seconds, and numbers are used again, so the start has to match too.
        const same = procs.get(note.pid);
        if (same && Math.abs(same.started - note.started) < 5_000) continue;
        const chat = procs.get(note.chatPid);
        stopped = Boolean(chat && /claude/i.test(chat.command) && chat.started < note.started + 5_000);
      } else if (alive(note.chatPid)) continue;
      const over = stopped || now - note.seen > FORGET || (await exitCode(note.output)) !== undefined;
      if (!over && !folders.some((f) => samePath(f, note.cwd))) continue;
      try {
        fs.unlinkSync(file);
      } catch {
        continue; // another window took it
      }
      this.written.delete(note.id);
      if (over) continue;
      // The note is a few seconds old, and the job's own output may have got further.
      const end = fromText(await tail(note.output, 16 << 10).catch(() => ""));
      cut.push({ ...note, at: end ? amount(end) : note.at });
    }
    return cut;
  }
}

const named = (n: Note) => (n.at ? `${n.title} (${n.at})` : n.title);

export function offer(notes: Note[]): string {
  const [n] = notes;
  if (notes.length === 1) return `“${n.title}” was cut off${n.at ? ` at ${n.at}` : ""}.`;
  return `${notes.length} jobs were cut off in “${n.chatName}”: ${notes.map(named).join(", ")}.`;
}

export function carryOn(notes: Note[]): string {
  return [
    `${notes.length === 1 ? "This background job was" : "These background jobs were"} cut off when the chat was closed:`,
    ...notes.map((n) => `- ${n.title}${n.at ? ` (was at ${n.at})` : ""}`),
    `Please carry on from where ${notes.length === 1 ? "it" : "each one"} stopped. Check what is already finished first, and do not redo it.`,
  ].join("\n");
}
