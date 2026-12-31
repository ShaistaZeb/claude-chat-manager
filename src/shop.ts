import { execFile } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { HOME } from "./probe";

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

/** Everything in the marketplaces this person has already added to Claude Code, from Claude's own copy on disk. */
export function plugins(): Plugin[] {
  const base = path.join(HOME, "plugins");
  const have = read(path.join(base, "installed_plugins.json"))?.plugins ?? {};
  const all: Plugin[] = [];
  for (const [market, m] of Object.entries<any>(read(path.join(base, "known_marketplaces.json")) ?? {})) {
    const list = read(path.join(m.installLocation ?? "", ".claude-plugin", "marketplace.json"));
    for (const p of list?.plugins ?? []) {
      const id = `${p.name}@${market}`;
      all.push({ id, name: p.displayName ?? p.name, about: p.description ?? "", kind: p.category ?? "", added: Boolean(have[id]?.length) });
    }
  }
  return all.sort((a, b) => Number(b.added) - Number(a.added) || a.name.localeCompare(b.name));
}

function claude(): string {
  const dir = path.join(os.homedir(), ".vscode", "extensions");
  try {
    const found = fs.readdirSync(dir).filter((n) => n.startsWith("anthropic.claude-code-"))
      .map((n) => path.join(dir, n, "resources", "native-binary", "claude")).filter((f) => fs.existsSync(f))
      .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
    if (found[0]) return found[0];
  } catch {
    // no extension folder: use the one on the path
  }
  return "claude";
}

export function change(action: "install" | "uninstall", id: string): Promise<string> {
  return new Promise((ok, no) =>
    execFile(claude(), ["plugin", action, id], { timeout: 120_000 }, (e, o, err) => (e ? no(new Error((err || o || e.message).trim())) : ok(o.trim()))),
  );
}
