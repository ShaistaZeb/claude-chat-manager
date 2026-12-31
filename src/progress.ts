import * as fs from "fs";
import * as path from "path";

export interface Progress {
  done: number;
  total?: number;
  unit: "count" | "percent" | "files";
  msLeft?: number;
  lastChange?: number;
}

const FRACTION = /(?<![\d/]|\d[.:-])(\d{1,9})(?:\s?\/\s?|\s+of\s+)(\d{1,9})(?![\d/]|[.:-]\d)/g;
const PERCENT = /(?<![\d.])(\d{1,3}(?:\.\d+)?)\s?%/g;
const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g;

/**
 * Reads "12/40", "12 of 40" or "30%" from the end of a log. One such line proves nothing
 * ("0 of 32 leaves touch"), so the number must have been seen moving towards the same total.
 */
export function fromText(text: string): Progress | undefined {
  const lines = text.replace(ANSI, "").split(/[\r\n]+/);
  const fractions: [number, number, number][] = [];
  const percents: [number, number, number][] = [];
  lines.forEach((line, i) => {
    for (const m of line.matchAll(FRACTION)) {
      const [done, total] = [+m[1], +m[2]];
      if (total > 1 && done <= total) fractions.push([i, done, total]);
    }
    for (const m of line.matchAll(PERCENT)) if (+m[1] <= 100) percents.push([i, +m[1], 100]);
  });
  const f = moving(fractions);
  const p = moving(percents);
  if (f && (!p || f.line >= p.line)) return { done: f.done, total: f.total, unit: "count" };
  if (p) return { done: p.done, total: 100, unit: "percent" };
  return undefined;
}

function moving(seen: [number, number, number][]) {
  const last = seen[seen.length - 1];
  if (!last) return undefined;
  let next = last[1];
  for (let i = seen.length - 2; i >= 0; i--) {
    if (seen[i][2] !== last[2]) continue;
    if (seen[i][1] > next) return undefined;
    if (seen[i][1] < next) return { line: last[0], done: last[1], total: last[2] };
    next = seen[i][1];
  }
  return undefined;
}

/** How many items a command was asked to make: "only=0,1,2" or "frames=200". */
export function wanted(command: string): { list?: Set<number>; total?: number } {
  const lists = [...command.matchAll(/(?:^|[=\s])(\d+(?:,\d+){2,})(?=\s|$)/g)].map((m) => m[1]);
  if (lists.length) {
    const longest = lists.reduce((a, b) => (b.length > a.length ? b : a));
    return { list: new Set(longest.split(",").map(Number)) };
  }
  const flag = command.match(/(?:^|[\s-])(?:frames|total|count|steps|epochs)[=\s](\d+)(?=\s|$)/i);
  return flag ? { total: +flag[1] } : {};
}

/** Counts numbered files (f0001.png, f0002.png) a process is writing into one of the folders. */
export function fromFiles(dirs: Iterable<string>, command: string, since: number, now: number): Progress | undefined {
  let best: { times: number[]; numbers: Map<number, number> } | undefined;
  for (const dir of dirs) {
    let names: string[];
    try {
      names = fs.readdirSync(dir);
    } catch {
      continue;
    }
    if (names.length > 5000) continue;
    const groups = new Map<string, Map<number, number>>();
    for (const name of names) {
      const m = name.match(/^(.*?)(\d+)\.(\w+)$/);
      if (!m) continue;
      try {
        const key = m[1] + "." + m[3];
        if (!groups.has(key)) groups.set(key, new Map());
        groups.get(key)!.set(+m[2], fs.statSync(path.join(dir, name)).mtimeMs);
      } catch {
        // removed while we were looking
      }
    }
    for (const numbers of groups.values()) {
      const times = [...numbers.values()].filter((t) => t >= since).sort((a, b) => a - b);
      if (times.length >= 2 && (!best || times.length > best.times.length)) best = { times, numbers };
    }
  }
  if (!best) return undefined;

  const { list, total: flagged } = wanted(command);
  const total = list?.size ?? flagged;
  let done = best.times.length;
  if (list) {
    const there = [...list].filter((n) => best!.numbers.has(n));
    // A full folder with the job still writing means it is making them again, so old files do not count.
    done = there.length < list.size ? there.length : there.filter((n) => best!.numbers.get(n)! >= since).length;
  }
  const lastChange = best.times[best.times.length - 1];
  if (total === undefined || done > total) return { done: best.times.length, unit: "files", lastChange };
  const recent = best.times.slice(-11);
  const each = (lastChange - recent[0]) / (recent.length - 1);
  return { done, total, unit: "count", lastChange, msLeft: Math.max(0, (total - done) * each - (now - lastChange)) };
}

/** Works out the time left for text progress from how fast the number has moved while we watched. */
export class Pace {
  private seen = new Map<string, { t: number; done: number; total: number }[]>();

  add(id: string, p: Progress, now: number): Progress {
    if (p.total === undefined) return p;
    let s = this.seen.get(id) ?? [];
    const last = s[s.length - 1];
    if (last && (last.total !== p.total || p.done < last.done)) s = [];
    if (!s.length || s[s.length - 1].done !== p.done) s.push({ t: now, done: p.done, total: p.total });
    s = s.slice(-20);
    this.seen.set(id, s);
    const [a, b] = [s[0], s[s.length - 1]];
    if (s.length < 3) return p;
    const each = (b.t - a.t) / (b.done - a.done);
    return { ...p, lastChange: b.t, msLeft: Math.max(0, (p.total - p.done) * each - (now - b.t)) };
  }

  keep(ids: Set<string>) {
    for (const id of this.seen.keys()) if (!ids.has(id)) this.seen.delete(id);
  }
}
