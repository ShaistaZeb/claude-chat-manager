import { execFile } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

/** A picture, video, sound or backup copy that Claude made and nobody has used since. */
export interface Made {
  path: string;
  /** The chat that made it. */
  chat: string;
  /** The project it lies in. */
  root: string;
  backup: boolean;
}

const MEDIA = "png|jpe?g|gif|webp|avif|heic|bmp|tiff?|mp3|wav|m4a|aiff?|ogg|flac|mp4|mov|webm|mkv|avi";
const BACKUP = "bak|backup|orig|old";
const isMedia = new RegExp(`\\.(${MEDIA})$`, "i");
const isBackup = new RegExp(`\\.(${BACKUP})([-_.]?[\\w-]+)?$`, "i");
/** A path inside a command. One with a space in it is missed, and so is left alone. */
const PATHS = new RegExp(`(?<![\\w@%+.,~/\\\\-])((?:[A-Za-z]:)?[\\w@%+.,~/\\\\-]*\\.(?:(?:${MEDIA})|(?:${BACKUP})(?:[-_.]?[\\w-]+)?))(?![\\w/\\\\])`, "gi");
const HINT = new RegExp(`\\.(?:${MEDIA}|${BACKUP})\\b`, "i");
/** Tools that can make a file. Reading one proves nothing. */
const MAKES = /^(Bash|PowerShell|Write|NotebookEdit|mcp__.+)$/;
const CHUNK = 8 << 20;
/** Reading more than this to see whether a project mentions a file is not worth it: the file is kept. */
const MOST_FILES = 20_000;

const under = (p: string, root: string) => p === root || p.startsWith(root + path.sep);
const real = (p: string) => {
  try {
    return path.join(fs.realpathSync(path.dirname(p)), path.basename(p));
  } catch {
    return p;
  }
};

function* strings(v: unknown): Generator<string> {
  if (typeof v === "string") yield v;
  else if (v && typeof v === "object") for (const x of Object.values(v)) yield* strings(x);
}

async function* lines(file: string): AsyncGenerator<string> {
  const h = await fs.promises.open(file, "r");
  try {
    const buf = Buffer.alloc(CHUNK);
    let carry: Buffer[] = [];
    for (;;) {
      const { bytesRead } = await h.read(buf, 0, CHUNK, null);
      if (!bytesRead) break;
      let from = 0;
      for (let nl = buf.indexOf(10); nl >= 0 && nl < bytesRead; nl = buf.indexOf(10, from)) {
        const piece = Buffer.concat([...carry, buf.subarray(from, nl)]);
        carry = [];
        from = nl + 1;
        // Only what Claude did counts, and most of a log is something else.
        if (piece.includes('"tool_use"')) yield piece.toString("utf8");
      }
      if (from < bytesRead) carry.push(Buffer.from(buf.subarray(from, bytesRead)));
    }
  } finally {
    await h.close();
  }
}

/** Files that a command of Claude's names, and that came into being while that command ran. */
async function born(logs: string): Promise<Map<string, { chat: string; cwd: string }>> {
  const found = new Map<string, { chat: string; cwd: string }>();
  const files = (await fs.promises.readdir(logs, { recursive: true }).catch(() => [] as string[])).filter((f) => f.endsWith(".jsonl"));
  for (const f of files) {
    try {
      for await (const text of lines(path.join(logs, f))) {
        if (!HINT.test(text)) continue;
        let d: any;
        try {
          d = JSON.parse(text);
        } catch {
          continue;
        }
        const at = Date.parse(d.timestamp);
        const cwd = d.cwd || os.homedir();
        for (const c of Array.isArray(d.message?.content) ? d.message.content : []) {
          if (c?.type !== "tool_use" || !MAKES.test(c.name ?? "") || !at) continue;
          const names = new Set<string>();
          for (const s of strings(c.input)) {
            if (s.length < 1024 && (isMedia.test(s) || isBackup.test(s)) && !/[\n"']/.test(s)) names.add(s);
            for (const m of s.matchAll(PATHS)) names.add(m[1]);
          }
          for (const n of names) {
            const p = real(path.resolve(cwd, n.replace(/^~(?=[\\/])/, os.homedir())));
            if (found.has(p)) continue;
            const st = await fs.promises.lstat(p).catch(() => undefined);
            if (st?.isFile() && st.birthtimeMs >= at - 5_000 && st.birthtimeMs <= at + 900_000) found.set(p, { chat: d.sessionId ?? "", cwd });
          }
        }
      }
    } catch {
      // a log that went away or cannot be read proves nothing
    }
  }
  return found;
}

const git = (dir: string, ...args: string[]) =>
  new Promise<string | undefined>((ok) => execFile("git", ["-C", dir, ...args], { maxBuffer: 256 << 20, windowsHide: true, timeout: 30_000 }, (e, out) => ok(e ? undefined : out)));

/** Which of these names the project's own text mentions. All of them, when it is too big to say. */
async function mentioned(root: string, names: Set<string>): Promise<Set<string>> {
  const seen = new Set<string>();
  const todo = [root];
  let read = 0;
  while (todo.length) {
    const dir = todo.pop()!;
    for (const e of await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (e.name !== "node_modules" && e.name !== ".git") todo.push(p);
        continue;
      }
      if (!e.isFile() || isMedia.test(e.name)) continue;
      if (++read > MOST_FILES) return names;
      const text = await fs.promises.stat(p).then((s) => (s.size < 4 << 20 ? fs.promises.readFile(p) : undefined)).catch(() => undefined);
      if (!text || text.subarray(0, 8000).includes(0)) continue;
      for (const n of names) if (!seen.has(n) && text.includes(n)) seen.add(n);
    }
  }
  return seen;
}

/** `logs` is where Claude keeps its chats, `home` the only place looked in, `never` the folders to stay out of. */
export async function made(logs: string, home: string, never: string[]): Promise<Made[]> {
  const byRoot = new Map<string, Made[]>();
  const roots = new Map<string, { root?: string; kept: Set<string> }>();
  for (const [p, { chat, cwd }] of await born(logs)) {
    if (!under(p, home) || never.some((n) => under(p, n)) || p.includes(`${path.sep}node_modules${path.sep}`) || p.includes(`${path.sep}.git${path.sep}`)) continue;
    const dir = path.dirname(p);
    if (!roots.has(dir)) {
      const top = (await git(dir, "rev-parse", "--show-toplevel"))?.trim();
      const root = top ? path.resolve(top) : undefined;
      roots.set(dir, { root, kept: new Set((root && (await git(dir, "ls-files", "-z", "--full-name", "."))?.split("\0").filter(Boolean).map((f) => path.join(root, f))) || []) });
    }
    const { root: top, kept } = roots.get(dir)!;
    if (kept.has(p)) continue; // committed, so it is part of the project
    const root = top ?? (under(p, cwd) && cwd !== home ? cwd : dir);
    byRoot.set(root, [...(byRoot.get(root) ?? []), { path: p, chat, root, backup: !isMedia.test(p) }]);
  }
  const all: Made[] = [];
  for (const [root, list] of byRoot) {
    const used = root === home ? new Set<string>() : await mentioned(root, new Set(list.map((m) => path.basename(m.path))));
    all.push(...list.filter((m) => !used.has(path.basename(m.path))));
  }
  return all.sort((a, b) => a.path.localeCompare(b.path));
}
