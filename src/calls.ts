import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { chats } from "./probe";
import { alive } from "./system";

export type Call = "needsYou" | "done";

/** Turns the chats' status changes into calls. A state must last two looks, so a flicker makes no sound. */
export class Changes {
  private was = new Map<string, { settled: string; next: string }>();

  look(now: { id: string; status: string }[]): { id: string; call: Call }[] {
    const calls: { id: string; call: Call }[] = [];
    const seen = new Set<string>();
    for (const { id, status } of now) {
      seen.add(id);
      const w = this.was.get(id);
      if (!w) {
        this.was.set(id, { settled: status, next: status });
        continue;
      }
      if (status !== w.settled && status === w.next) {
        if (status === "waiting") calls.push({ id, call: "needsYou" });
        if (status === "idle" && w.settled === "busy") calls.push({ id, call: "done" });
        w.settled = status;
      }
      w.next = status;
    }
    for (const id of this.was.keys()) if (!seen.has(id)) this.was.delete(id);
    return calls;
  }
}

const HOUR = 3_600_000;
export const deskDir = () => path.join(os.tmpdir(), `claude-chats-${process.getuid?.() ?? os.userInfo().username}`);

/**
 * Every editor window runs its own copy of this extension. They agree through small files here: which window
 * is in front, and which one makes the sound for a call.
 */
export class Desk {
  // Other people on a shared computer have their own folder.
  constructor(private dir = deskDir()) {
    try {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    } catch {
      // without it, each window decides for itself
    }
  }

  private mine = () => path.join(this.dir, `front-${process.pid}`);

  front(yes: boolean) {
    try {
      if (yes) fs.writeFileSync(this.mine(), "");
      else fs.rmSync(this.mine(), { force: true });
    } catch {
      // same as above
    }
  }

  /** True while any of the windows is the one being used. */
  watched(): boolean {
    return this.names().some((n) => {
      const pid = n.match(/^front-(\d+)$/)?.[1];
      if (!pid) return false;
      if (alive(+pid)) return true;
      fs.rmSync(path.join(this.dir, n), { force: true }); // that window crashed
      return false;
    });
  }

  claim(key: string): boolean {
    for (const n of this.names()) {
      if (!n.startsWith("call-")) continue;
      const f = path.join(this.dir, n);
      try {
        if (Date.now() - fs.statSync(f).mtimeMs > HOUR) fs.unlinkSync(f);
      } catch {
        // another window tidied it first
      }
    }
    try {
      fs.writeFileSync(path.join(this.dir, `call-${key.replace(/[^\w-]/g, "_")}`), "", { flag: "wx" });
      return true;
    } catch (e) {
      return (e as NodeJS.ErrnoException).code !== "EEXIST";
    }
  }

  private names(): string[] {
    try {
      return fs.readdirSync(this.dir);
    } catch {
      return [];
    }
  }
}

export interface Ring {
  call: Call;
  name: string;
  key: string;
}

/** Looks at the chats every second. `onChange` hears of any change, `onCall` of those worth a sound. */
export function watch(onChange: () => void, onCall: (r: Ring) => void): () => void {
  const changes = new Changes();
  let was: string | undefined;
  const timer = setInterval(() => {
    const now = chats();
    const is = now.map((s) => `${s.sessionId} ${s.status}`).join();
    if (was !== undefined && is !== was) onChange();
    was = is;
    // Chats run by a script answer nobody, so they never call.
    const people = now.filter((s) => !/^sdk/.test(s.entrypoint ?? ""));
    for (const c of changes.look(people.map((s) => ({ id: s.sessionId, status: s.status ?? "idle" })))) {
      const s = people.find((x) => x.sessionId === c.id)!;
      onCall({ call: c.call, name: s.name || path.basename(s.cwd ?? "") || "Claude", key: `${c.id}-${c.call}-${s.statusUpdatedAt ?? ""}` });
    }
  }, 1_000);
  return () => clearInterval(timer);
}
