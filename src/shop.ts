import { execFile } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { claudeHome, homeEnv } from "./system";

export interface Plugin {
  id: string;
  name: string;
  about: string;
  kind: string;
  added: boolean;
}

const read = (f: string) => {
  try {
    return JSON.parse(fs.readFileSync(f, "utf8"));
  } catch {
    return undefined;
  }
};
const text = (v: unknown) => (typeof v === "string" ? v : "");

/** Everything in the marketplaces this person has already added to Claude Code, from Claude's own copy on disk. */
export function plugins(): Plugin[] {
  const base = path.join(claudeHome(), "plugins");
  const have = read(path.join(base, "installed_plugins.json"))?.plugins ?? {};
  const all: Plugin[] = [];
  for (const [market, m] of Object.entries<any>(read(path.join(base, "known_marketplaces.json")) ?? {})) {
    const found = read(path.join(text(m?.installLocation), ".claude-plugin", "marketplace.json"))?.plugins;
    for (const p of Array.isArray(found) ? found : []) {
      if (!text(p?.name)) continue;
      const id = `${p.name}@${market}`;
      all.push({ id, name: text(p.displayName) || p.name, about: text(p.description), kind: text(p.category), added: Boolean(have[id]?.length) });
    }
  }
  return all.sort((a, b) => Number(b.added) - Number(a.added) || a.name.localeCompare(b.name));
}

/** The claude program: the one inside its editor extension, or wherever its installers put it. */
export function program(extension?: string): string {
  const exe = process.platform === "win32" ? "claude.exe" : "claude";
  const places = [
    ...(extension ? [path.join(extension, "resources", "native-binary")] : []),
    path.join(os.homedir(), ".local", "bin"),
    path.join(claudeHome(), "local"),
    // Editors opened from the Dock do not get the shell's PATH.
    ...(process.platform === "win32" ? [] : ["/opt/homebrew/bin", "/usr/local/bin"]),
  ];
  return places.map((d) => path.join(d, exe)).find((f) => fs.existsSync(f)) ?? exe;
}

export function change(action: "install" | "uninstall", id: string, claude = program()): Promise<string> {
  return new Promise((ok, no) =>
    execFile(claude, ["plugin", action, id], { timeout: 120_000, windowsHide: true, env: { ...process.env, ...homeEnv() } }, (e, o, err) => {
      if (!e) return ok(o.trim());
      no(new Error((e as NodeJS.ErrnoException).code === "ENOENT" ? "Claude Code was not found on this computer." : (err || o || e.message).trim()));
    }),
  );
}
