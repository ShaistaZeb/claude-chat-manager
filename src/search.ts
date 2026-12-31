import * as fs from "fs";
import * as os from "os";
import * as path from "path";

export interface Said {
  you: boolean;
  text: string;
  /** The same in small letters, so a search does not have to make it each time. */
  low: string;
}
export interface Chat {
  id: string;
  file: string;
  title: string;
  cwd: string;
  last: number;
  said: Said[];
}
export interface Hit {
  id: string;
  file: string;
  title: string;
  cwd: string;
  last: number;
  you: boolean;
  text: string;
  /** What to pick out in the title and text. */
  words: string[];
}

interface Read extends Chat {
  /** How far into the file we have read, so the next search only reads what is new. */
  offset: number;
  script: boolean;
  named: boolean;
}

const CHUNK = 8 << 20;
const TAGS = /<(system-reminder|ide_\w+|task-notification|command-[\w-]+|local-command[\w-]*|pasted_content)\b[^>]*>[\s\S]*?<\/\1>/g;

const slash = (p: string) => p.replace(/\\/g, "/");
const temp = [slash(os.tmpdir()), "/tmp", "/private/tmp", "/var/folders", "/private/var/folders"];
/**
 * Chats run by scripts, in temp folders or deep inside a hidden one are errands, not the person's.
 * "~/.dotfiles", "~/.config/nvim" and Claude's own worktrees are places people do work in.
 */
const errand = (c: Read) =>
  c.script || !c.cwd || temp.some((t) => slash(c.cwd).startsWith(t + "/")) || /\/\.(?!claude\/worktrees\/)[^/]+\/[^/]+\//.test(slash(c.cwd));

const blank = (file: string): Read => ({ id: path.basename(file, ".jsonl"), file, title: "", cwd: "", last: 0, said: [], offset: 0, script: false, named: false });

/** The files Claude Code keeps chats in. */
async function saved(root: string): Promise<string[]> {
  const files: string[] = [];
  for (const dir of await fs.promises.readdir(root).catch(() => [])) {
    for (const n of await fs.promises.readdir(path.join(root, dir)).catch(() => [])) if (n.endsWith(".jsonl")) files.push(path.join(root, dir, n));
  }
  return files;
}

export type Closed = Pick<Chat, "id" | "title" | "cwd" | "last">;

/** The chats that were closed last. A chat can be a gigabyte, so only the start and the end of each are read, and once. */
export class Recent {
  private seen = new Map<string, { stamp: string; chat?: Closed }>();
  constructor(private root: string, private most = 20, private ends = 256 << 10) {}

  async look(open: Set<string>): Promise<Closed[]> {
    const files = await Promise.all((await saved(this.root)).filter((f) => !open.has(path.basename(f, ".jsonl"))).map(async (file) => {
      const s = await fs.promises.stat(file).catch(() => undefined);
      return { file, size: s?.size ?? 0, at: s?.mtimeMs ?? 0 };
    }));
    let out: Closed[] = [];
    for (const { file, size, at } of files.filter((f) => f.size).sort((a, b) => b.at - a.at)) {
      // A file can be touched after its last message, never before it. So once enough are newer than this file, the rest are older too.
      if (out.length === this.most && out[this.most - 1].last > at) break;
      const stamp = `${size} ${at}`;
      let known = this.seen.get(file);
      if (known?.stamp !== stamp) this.seen.set(file, (known = { stamp, chat: await this.glance(file, size).catch(() => undefined) }));
      if (known.chat) out = [...out, known.chat].sort((a, b) => b.last - a.last).slice(0, this.most);
    }
    return out;
  }

  private async glance(file: string, size: number): Promise<Closed | undefined> {
    const c = blank(file);
    const h = await fs.promises.open(file, "r");
    try {
      for (const from of size > this.ends * 2 ? [0, size - this.ends] : [0]) {
        const buf = Buffer.alloc(size > this.ends * 2 ? this.ends : size);
        const { bytesRead } = await h.read(buf, 0, buf.length, from);
        // A line cut in half does not parse, and is passed over.
        for (let at = 0, nl; at < bytesRead; at = nl + 1) {
          nl = buf.indexOf(10, at);
          if (nl < 0) nl = bytesRead;
          line(c, buf.subarray(at, nl));
        }
        if (c.script || (c.cwd && errand(c))) return undefined;
      }
    } finally {
      await h.close();
    }
    return errand(c) || !c.title || !c.last ? undefined : { id: c.id, title: c.title, cwd: c.cwd, last: c.last };
  }
}

export class Library {
  private chats = new Map<string, Read>();
  private words?: Set<string>;
  constructor(private root: string) {}

  /** Every longer word that was said, for finding what a mistyped one was meant to be. */
  vocabulary = () => (this.words ??= vocabulary(this.all()));

  async refresh(): Promise<number> {
    const files = new Set(await saved(this.root));
    for (const f of this.chats.keys()) if (!files.has(f) && this.chats.delete(f)) this.words = undefined;
    for (const f of files) await this.read(f).catch(() => undefined);
    return this.all().length;
  }

  all(): Chat[] {
    return [...this.chats.values()].filter((c) => !errand(c) && c.said.length).sort((a, b) => b.last - a.last);
  }

  private async read(file: string) {
    const { size } = await fs.promises.stat(file);
    let c = this.chats.get(file);
    if (!c || size < c.offset) {
      c = blank(file);
      this.chats.set(file, c);
    }
    if (size === c.offset) return;
    this.words = undefined;
    const h = await fs.promises.open(file, "r");
    try {
      let carry: Buffer[] = [];
      let at = c.offset;
      while (at < size && !c.script) {
        const buf = Buffer.alloc(Math.min(CHUNK, size - at));
        const { bytesRead } = await h.read(buf, 0, buf.length, at);
        if (!bytesRead) break;
        at += bytesRead;
        const got = buf.subarray(0, bytesRead);
        let from = 0;
        for (let nl = got.indexOf(10); nl >= 0; nl = got.indexOf(10, from)) {
          const piece = got.subarray(from, nl);
          line(c, carry.length ? Buffer.concat([...carry, piece]) : piece);
          carry = [];
          from = nl + 1;
          c.offset = at - bytesRead + from;
        }
        if (from < got.length) carry.push(got.subarray(from));
      }
      if (c.script) c.offset = size;
    } finally {
      await h.close();
    }
  }
}

function line(c: Read, raw: Buffer) {
  // Most of a log is pictures and tool output; the first bytes are enough to skip it unread.
  const head = raw.toString("latin1", 0, 1500);
  const named = /"type":"(ai|custom)-title"/.exec(head);
  const speaks = /"role":"(user|assistant)"/.test(head) && !/"content":\[\{("tool_use_id"|"type":"(tool_result|tool_use|thinking)")/.test(head);
  if (!named && !speaks) return;
  let d: any;
  try {
    d = JSON.parse(raw.toString("utf8"));
  } catch {
    return;
  }
  if (named) {
    if (d.type === "custom-title" && d.customTitle) [c.title, c.named] = [d.customTitle, true];
    else if (!c.named && d.aiTitle) c.title = d.aiTitle;
    return;
  }
  if (d.isSidechain || d.isMeta || d.isCompactSummary) return;
  if (/^sdk/.test(d.entrypoint ?? "")) c.script = true;
  c.cwd ||= d.cwd ?? "";
  c.last = Math.max(c.last, Date.parse(d.timestamp) || 0);
  const content = d.message?.content;
  const parts = typeof content === "string" ? [content] : Array.isArray(content) ? content.filter((b: any) => b.type === "text").map((b: any) => b.text) : [];
  const text = parts.join("\n").replace(TAGS, " ").trim();
  if (!text || text.startsWith("[Request interrupted")) return;
  const you = d.type === "user";
  c.said.push({ you, text, low: text.toLowerCase() });
  if (!c.title && you) c.title = text.split("\n")[0].slice(0, 80);
}

/** One slip apart: a letter wrong, missing, extra, or two swapped. */
export function near(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  let j = 0;
  while (j < a.length - i && j < b.length - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++;
  const [x, y] = [a.slice(i, a.length - j), b.slice(i, b.length - j)];
  return (x.length <= 1 && y.length <= 1) || (x.length === 2 && y.length === 2 && x[0] === y[1] && x[1] === y[0]);
}

function vocabulary(chats: Chat[]): Set<string> {
  const all = new Set<string>();
  for (const c of chats) for (const s of c.said) for (const w of s.low.match(/[\p{L}\d]{4,}/gu) ?? []) all.add(w);
  return all;
}

export function search(chats: Chat[], query: string, known = () => vocabulary(chats), max = 50): Hit[] {
  const words = [...new Set(query.toLowerCase().split(/\s+/).filter(Boolean))];
  // Allow one slip in longer words, in the search or in what was typed back then.
  const forms = words.map((w) => [w, ...(w.length >= 5 ? [...known()].filter((v) => !v.includes(w) && near(v, w)) : [])]);
  const hit = (c: Chat, s: Said, text: string): Hit => {
    const low = `${c.title}\n${text}`.toLowerCase();
    return { id: c.id, file: c.file, title: c.title, cwd: c.cwd, last: c.last, you: s.you, text, words: forms.flat().filter((w) => low.includes(w)) };
  };
  if (!words.length) return chats.slice(0, max).map((c) => hit(c, c.said[c.said.length - 1], snippet(c.said[c.said.length - 1].text, 0)));

  const phrase = words.join(" ");

  const found: { score: number; hit: Hit }[] = [];
  for (const c of chats) {
    const missing = new Set(forms);
    const title = c.title.toLowerCase();
    let inTitle = 0;
    for (const f of forms) {
      if (title.includes(f[0])) {
        inTitle++;
        missing.delete(f);
      }
    }
    let best: { score: number; said: Said; at: number } | undefined;
    for (const s of c.said) {
      const text = s.low;
      let score = 0;
      let at = -1;
      for (const f of forms) {
        const i = f.findIndex((v) => text.includes(v));
        if (i < 0) continue;
        missing.delete(f);
        score += i === 0 ? 2 : 1;
        const p = text.indexOf(f[i]);
        if (at < 0 || p < at) at = p;
      }
      if (!score) continue;
      if (words.length > 1 && text.includes(phrase)) {
        score += 3;
        at = text.indexOf(phrase);
      }
      if (s.you) score += 0.5;
      if (!best || score >= best.score) best = { score, said: s, at };
    }
    if (missing.size) continue;
    const said = best?.said ?? c.said[0];
    found.push({ score: (best?.score ?? 0) + inTitle * 2, hit: hit(c, said, snippet(said.text, best?.at ?? 0)) });
  }
  return found.sort((a, b) => b.score - a.score || b.hit.last - a.hit.last).slice(0, max).map((f) => f.hit);
}

function snippet(text: string, at: number): string {
  let from = Math.max(0, at - 50);
  if (from) from = text.indexOf(" ", from) + 1 || from;
  const cut = text.slice(from, from + 160).replace(/\*\*|`/g, "").replace(/\s+/g, " ").trim();
  return `${from ? "…" : ""}${cut}${from + 160 < text.length ? "…" : ""}`;
}
