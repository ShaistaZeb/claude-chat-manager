import { execFile } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { chats } from "./probe";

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

/** Every VS Code window runs its own copy, so the first to claim a call is the one that sounds. */
export function claim(key: string, dir = os.tmpdir()): boolean {
  const mine = /^kettle-call-/;
  try {
    for (const n of fs.readdirSync(dir)) {
      if (!mine.test(n)) continue;
      const f = path.join(dir, n);
      if (Date.now() - fs.statSync(f).mtimeMs > 3_600_000) fs.unlinkSync(f);
    }
  } catch {
    // another window tidied it first
  }
  try {
    fs.writeFileSync(path.join(dir, `kettle-call-${key.replace(/[^\w-]/g, "_")}`), "", { flag: "wx" });
    return true;
  } catch {
    return false;
  }
}

const out = (cmd: string, args: string[]) =>
  new Promise<string>((ok) => execFile(cmd, args, { timeout: 5_000 }, (_e, o) => ok(o ?? "")));

/** True when another app is in front. Elsewhere than macOS, this window's own focus has to do. */
export async function away(windowFocused: boolean): Promise<boolean> {
  if (process.platform !== "darwin") return !windowFocused;
  const front = (await out("/usr/bin/lsappinfo", ["front"])).trim();
  const id = (await out("/usr/bin/lsappinfo", ["info", "-only", "bundleID", front])).match(/="([^"]+)"/)?.[1];
  return id ? id !== (process.env.__CFBundleIdentifier ?? "com.microsoft.VSCode") : !windowFocused;
}

export function play(file: string, volume: number): Promise<string> {
  if (process.platform === "darwin") return out("/usr/bin/afplay", ["-v", String(volume), file]);
  return out("paplay", [`--volume=${Math.round(volume * 65536)}`, file]);
}

export function watch(onCall: (c: { id: string; call: Call; key: string }) => void): () => void {
  const changes = new Changes();
  const timer = setInterval(() => {
    const now = chats();
    for (const c of changes.look(now.map((s) => ({ id: s.sessionId, status: s.status ?? "idle" })))) {
      const at = now.find((s) => s.sessionId === c.id)?.statusUpdatedAt ?? "";
      onCall({ ...c, key: `${c.id}-${c.call}-${at}` });
    }
  }, 1_000);
  return () => clearInterval(timer);
}
