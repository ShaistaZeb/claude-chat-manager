import * as path from "path";
import type { Job, Session, Snapshot } from "./probe";
import type { Progress } from "./progress";
import type { Closed } from "./search";

export function span(ms: number): string {
  const min = Math.round(ms / 60_000);
  if (min < 1) return "under a minute";
  if (min < 60) return `${min} min`;
  const [h, m] = [Math.floor(min / 60), min % 60];
  return h >= 24 ? `${Math.floor(h / 24)} d ${h % 24} h` : m ? `${h} h ${m} min` : `${h} h`;
}

export function ago(ms: number): string {
  const min = Math.floor(ms / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  if (min < 48 * 60) return min < 120 ? "1 hour ago" : `${Math.floor(min / 60)} hours ago`;
  return `${Math.floor(min / 1440)} days ago`;
}

export function amount(p: Progress): string {
  if (p.unit === "percent") return `${Math.round(p.done)}%`;
  if (p.total === undefined) return `${p.done} files made`;
  return `${p.done} of ${p.total}`;
}

export function left(p: Progress | undefined, now: number, part?: boolean): string {
  // Silent for much longer than its usual pace: say so instead of promising a time.
  if (p?.lastChange && now - p.lastChange > 5 * 60_000) return `Nothing new for ${span(now - p.lastChange)}`;
  if (p?.msLeft === undefined || p.done === p.total) return "";
  return `${p.msLeft < 60_000 ? "" : "~"}${span(p.msLeft)} left${part ? " in this step" : ""}`;
}

export interface Row {
  id: string;
  title: string;
  /** Beside the title: how long it has been going, or where a server listens. */
  time?: string;
  share?: number;
  note?: string;
  end?: string;
  tone?: "bad" | "asks";
  log?: string;
}
export interface Chat {
  id: string;
  name: string;
  /** Pressing it can open the chat. One running in a terminal is already where the person put it. */
  opens: boolean;
  rows: Row[];
  /** For a closed chat: how long ago it was last used, and in which folder. */
  when?: string;
  folder?: string;
}
/** One section of the panel. */
export interface Group {
  id: "asks" | "running" | "finished" | "idle" | "recent";
  name: string;
  chats: Chat[];
}
export interface Screen {
  groups: Group[];
}

const share = (p?: Progress) => (p?.total ? p.done / p.total : undefined);
const since = (ms: number) => (ms < 60_000 ? undefined : span(ms));

function jobRow(j: Job, now: number, over: boolean): Row {
  const row = { id: j.id, title: j.title, log: j.log };
  if (j.ended) {
    // Under "Finished" the word would be said twice.
    if (over && j.ended.result === "done") return { ...row, time: ago(now - j.ended.at) };
    const word = { done: "Finished", failed: "Failed", stopped: "Stopped" }[j.ended.result];
    return { ...row, note: `${word} ${ago(now - j.ended.at)}`, tone: j.ended.result === "failed" ? "bad" : undefined };
  }
  if (j.progress) return { ...row, share: share(j.progress), note: amount(j.progress), end: left(j.progress, now, j.partOfMore) };
  return { ...row, time: j.port ? `Port ${j.port}` : since(now - j.started) };
}

function rows(s: Session, now: number): Row[] {
  const out: Row[] = [];
  if (s.busy) {
    const p = s.waiting ? undefined : s.stepProgress;
    const ask = /permission/.test(s.waiting ?? "") ? "Needs your yes or no" : "Needs your answer";
    out.push({
      id: "step", title: s.step?.text ?? "Thinking", time: s.step && since(now - s.step.since), share: share(p),
      note: s.waiting ? ask : p && amount(p), end: left(p, now), tone: s.waiting ? "asks" : undefined,
    });
  }
  for (const h of s.helpers) out.push({ id: h.id, title: h.title, note: h.doing });
  // Work with an end first, servers last.
  const jobs = [...s.jobs].sort((a, b) => rank(a) - rank(b) || a.started - b.started);
  return out.concat(jobs.map((j) => jobRow(j, now, group(s) === "finished")));
}
const rank = (j: Job) => (j.ended ? 2 : j.progress ? 0 : j.port ? 3 : 1);

const GROUPS: [Group["id"], string][] = [["asks", "Needs you"], ["running", "Running"], ["finished", "Finished"], ["idle", "Idle"]];

function group(s: Session): Group["id"] {
  if (s.waiting) return "asks";
  if (s.busy || s.helpers.length || s.jobs.some((j) => !j.ended)) return "running";
  return s.jobs.length ? "finished" : "idle";
}

export function screen(snap: Snapshot, closed: Closed[] = []): Screen {
  const of = (id: Group["id"]) => snap.sessions.filter((s) => group(s) === id).map((s) => ({ id: s.id, name: s.name, opens: s.tab, rows: rows(s, snap.now) }));
  const recent = closed.map((c) => ({ id: c.id, name: c.title, opens: true, rows: [], when: ago(snap.now - c.last), folder: path.basename(c.cwd) }));
  const groups: Group[] = [...GROUPS.map(([id, name]) => ({ id, name, chats: of(id) })), { id: "recent", name: "Recent", chats: recent }];
  return { groups: groups.filter((g) => g.chats.length) };
}

export interface Bar {
  text: string;
  tip: string;
  /** How full the loader is, or "moving" when there is work without a count. */
  loader?: number | "moving";
  asks?: boolean;
  /** No chat is open, so there is nothing to say. */
  empty?: boolean;
}

export function statusBar(snap: Snapshot): Bar {
  const asks = snap.sessions.filter((s) => s.waiting);
  if (asks.length) return { text: "Claude needs you", tip: asks.map((s) => s.name).join("\n"), asks: true };
  const jobs = snap.sessions.flatMap((s) => s.jobs).filter((j) => !j.ended && !j.port);
  const steps = snap.sessions.filter((s) => s.busy).map((s) => ({ title: `${s.name}: ${s.step?.text ?? "Thinking"}`, progress: s.stepProgress }));
  const tip = [...jobs, ...steps].map((w) => w.title).join("\n");
  const measured = [...jobs, ...steps].find((w) => share(w.progress) !== undefined);
  if (measured) {
    const p = measured.progress!;
    return { loader: share(p), text: [`${Math.floor(share(p)! * 100)}%`, left(p, snap.now)].filter(Boolean).join(", "), tip };
  }
  if (steps.length || jobs.length) return { loader: "moving", text: steps.length ? "Claude is working" : jobs.length === 1 ? "1 job running" : `${jobs.length} jobs running`, tip };
  return { text: "Claude is idle", tip: "Nothing is running", empty: !snap.sessions.length };
}
