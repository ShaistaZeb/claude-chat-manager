import * as fs from "fs";
import * as path from "path";
import { alive, Proc } from "./system";

/** The chat a program was started by, and the Claude Code it ran in. */
export interface By {
  chat: string;
  claude?: number;
}

/** Programs that are the person's own or serve many others, even when a chat was the first to start them. */
const OWN = /^((\/System)?\/Applications|\/Users\/[^/]+\/Applications)\/([^/]+\/)?[^/]+\.app\/Contents\/MacOS\/|(^|\/)(tmux|screen|ssh-agent|gpg-agent|launchctl|code|cursor|codium|windsurf|chrome|chromium(-browser)?|google-chrome\S*|firefox|brave\S*|msedge|microsoft-edge\S*)(\s|:|$)/;
const SHELL = /^\S*\b(ba|da|z|fi)?sh\s+(-\w+\s+)*-\w*c\b/;

/**
 * Programs a chat started that run on though the chat has closed: nothing but the same kind is above them. Only the
 * topmost of each. Whatever still belongs to an editor, a terminal or an open chat is left out.
 */
export function leftRunning(procs: Map<number, Proc>, by: Map<number, By>, live: Set<string>, chats: number[] = []): Proc[] {
  const gone = (pid: number) => {
    const b = by.get(pid);
    return b && !live.has(b.chat) && !(b.claude && /claude/i.test(procs.get(b.claude)?.command ?? ""));
  };
  const tops = new Map<number, Proc>();
  for (const pid of by.keys()) {
    let top = procs.get(pid);
    const seen = new Set<number>();
    while (top && !seen.has(top.pid)) {
      seen.add(top.pid);
      if (!(gone(top.pid) || (!by.has(top.pid) && SHELL.test(top.command))) || OWN.test(top.command)) top = undefined;
      else {
        const up = procs.get(top.ppid);
        if (!up || up.pid <= 1 || /(^|\/)(systemd|init)(\s|$)/.test(up.command)) break;
        top = up;
      }
    }
    if (top) tops.set(top.pid, top);
  }
  return [...tops.values()].filter((t) => !family(procs, t.pid).some((p) => chats.includes(p)));
}

/** A program and all it started. */
export function family(procs: Map<number, Proc>, pid: number): number[] {
  const all = [pid];
  for (const p of all) for (const c of procs.values()) if (c.ppid === p && !all.includes(c.pid)) all.push(c.pid);
  return all;
}

/** A command without what looks like a password. */
export const hidden = (command: string) => command.replace(/([\w-]*(token|key|secret|passw\w*|auth\w*)[\w-]*)([= ])\S+/gi, "$1$3...").replace(/(:\/\/[^\s/:@]*:)[^\s/@]+@/g, "$1...@");

/** The same as a person would say it, without long paths. */
export function said(command: string): string {
  const short = hidden(command).replace(/^(\/\S*\/)([^/\s]+)/, "$2").replace(/(\s|=)\/\S*\/([^/\s]+)/g, "$1$2").replace(/\s+/g, " ").trim();
  return short.length > 60 ? `${short.slice(0, 57)}...` : short;
}

/* ---- Editor windows a chat opened ---- */

/** Each window a chat opened leaves a note, and closes itself when another window asks it to. Only it can. */
export class Opened {
  constructor(private dir: string) {}
  private note = (pid: number) => path.join(this.dir, `window-${pid}`);
  private ask = (pid: number) => path.join(this.dir, `close-${pid}`);

  /** Says that this window was opened by a chat, and waits to be asked to close. */
  here(name: string, close: () => void): () => void {
    try {
      fs.rmSync(this.ask(process.pid), { force: true });
      fs.writeFileSync(this.note(process.pid), name);
    } catch {
      return () => {};
    }
    const timer = setInterval(() => {
      if (!fs.existsSync(this.ask(process.pid))) return;
      fs.rmSync(this.ask(process.pid), { force: true });
      close();
    }, 2_000);
    return () => {
      clearInterval(timer);
      for (const f of [this.note, this.ask]) fs.rmSync(f(process.pid), { force: true });
    };
  }

  /** The windows that left a note, but not this one. */
  all(): { pid: number; name: string }[] {
    try {
      return fs.readdirSync(this.dir).flatMap((n) => {
        const pid = Number(/^window-(\d+)$/.exec(n)?.[1]);
        if (!pid || pid === process.pid) return [];
        if (alive(pid)) return [{ pid, name: fs.readFileSync(this.note(pid), "utf8") }];
        fs.rmSync(this.note(pid), { force: true }); // that window crashed
        return [];
      });
    } catch {
      return [];
    }
  }

  close(pid: number) {
    fs.writeFileSync(this.ask(pid), "");
  }
}
