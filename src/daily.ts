import { mkdir, readFile, rename, writeFile } from "fs/promises";
import * as path from "path";
import { promisify } from "util";
import { gunzip } from "zlib";

const DAY = 86_400_000;
export type Ask = (url: string, how?: RequestInit) => Promise<Response>;
const online: Ask = (url, how) => fetch(url, { ...how, signal: AbortSignal.timeout(30_000) });

/** A file in a repository on GitHub, as it is now. */
export const raw = (repo: string, file: string, branch = "HEAD") => `https://raw.githubusercontent.com/${repo}/${branch}/${file.split("/").map(encodeURIComponent).join("/")}`;

/** Where a new list is put every night: a branch of the extension's own repository. */
export function nightly(repository: unknown, file: string): string | undefined {
  const url = typeof repository === "string" ? repository : (repository as { url?: string } | undefined)?.url;
  const [, name] = /github\.com[/:]([\w.-]+\/[\w.-]+?)(\.git)?\/?$/.exec(url ?? "") ?? [];
  return name && raw(name, file, "list");
}

/**
 * A list that comes with the extension, so there is always one. A newer one is fetched once a day, when somebody looks.
 * What is searched for never leaves the computer.
 */
export abstract class Daily<T> {
  private list?: Promise<{ made: string; all: T }>;
  private fetching = false;
  private next = 0;
  private kept: string;
  constructor(private own: string, folder: string, kept: string, private url?: string, protected ask: Ask = online) {
    this.kept = path.join(folder, kept);
  }

  /** Reads what is in a list, and throws when it is not what it should be: it may come from the internet. */
  protected abstract read(list: any): T;

  async all(): Promise<T> {
    void this.renew();
    return (await (this.list ??= this.newest())).all;
  }

  private open = async (packed: Buffer) => {
    const list = JSON.parse(String(await promisify(gunzip)(packed, { maxOutputLength: 50_000_000 })));
    if (!(Date.parse(list.made) > 0)) throw new Error("This is not a list.");
    return { made: String(list.made), all: this.read(list) };
  };

  private async newest() {
    const own = await this.open(await readFile(this.own));
    const kept = await readFile(this.kept).then(this.open).catch(() => undefined);
    return kept && kept.made > own.made ? kept : own;
  }

  /** Fetches today's list, if there is a newer one. Without a connection the last one stays, and it tries again in an hour. */
  async renew(now = Date.now()): Promise<void> {
    if (!this.url || this.fetching || now < this.next) return;
    this.fetching = true;
    const note = `${this.kept}.txt`;
    try {
      const [at, tag] = (await readFile(note, "utf8").catch(() => "")).split("\n");
      this.next = Number(at) + DAY;
      if (now < this.next) return;
      const r = await this.ask(this.url, tag ? { headers: { "if-none-match": tag } } : undefined);
      if (!r.ok && r.status !== 304) throw new Error(`GitHub answered ${r.status}.`);
      await mkdir(path.dirname(this.kept), { recursive: true });
      if (r.ok) {
        const packed = Buffer.from(await r.arrayBuffer());
        await this.open(packed);
        // Another window may be reading it.
        await writeFile(`${this.kept}.${process.pid}`, packed);
        await rename(`${this.kept}.${process.pid}`, this.kept);
        this.list = this.newest();
      }
      await writeFile(note, `${now}\n${r.headers.get("etag") ?? tag ?? ""}`);
      this.next = now + DAY;
    } catch {
      this.next = now + 3_600_000;
    } finally {
      this.fetching = false;
    }
  }
}
