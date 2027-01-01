// Collects MCP servers from the Official MCP Registry into list/servers.json.gz, the list the MCP tab searches, and copies
// it to media/ to come with the extension. Run: node tools/servers.js   (signs in to GitHub like tools/skills.js)
// .github/workflows/list.yml runs it every night, and people's editors fetch the new list once a day.
//
// The registry checks who made a server but not whether it is any good, and holds over a hundred thousand, many of them made
// in bulk. So the list has only those whose own code has stars on GitHub, and those of companies that other makers mention by
// name, best known first. The rest can still be found: the tab offers to search the registry itself. The registry's data is in the public domain (CC0).
const fs = require("fs");
const path = require("path");
const { ask, each, load, save, wait } = require("./github");

const LIST = path.join(__dirname, "../list/servers.json.gz");
const SEEN = path.join(__dirname, "../list/seen-servers.json.gz");
const STARS = 5;
const MENTIONS = 5; // other makers that name a company
const WORTH = 50; // stars, for each of them up to a hundred
const EACH = 10; // from one maker
const MOST = 10_000; // everybody fetches the list once a day, so it has to stay small
const NIGHTS = 14; // stars change slowly: each night a part of them is looked up again
const AT_ONCE = 100;

/** A page of the registry. */
async function page(cursor) {
  for (let turn = 1; turn < 6; turn++) {
    const r = await fetch(`https://registry.modelcontextprotocol.io/v0.1/servers?${new URLSearchParams({ limit: 100, version: "latest", ...(cursor && { cursor }) })}`, { headers: { "user-agent": "nightly-list" }, signal: AbortSignal.timeout(40_000) }).catch(() => undefined);
    const got = r?.ok && (await r.json().catch(() => undefined));
    if (got) return got;
    await wait((Number(r?.headers.get("retry-after")) || turn * 5) * 1000);
  }
  throw new Error("The MCP Registry did not answer.");
}

/** Every server in the registry that has not been withdrawn, with only what is needed here. */
async function registry(page) {
  const all = [];
  let cursor, pages = 0;
  do {
    const { servers, metadata } = await page(cursor);
    for (const { server: s, _meta } of servers) if (_meta?.["io.modelcontextprotocol.registry/official"]?.status === "active") {
      const [, owner, repo] = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:[/?#].*)?$/i.exec(s.repository?.url ?? "") ?? [];
      all.push({ id: s.name, title: line(s.title), about: line(s.description), code: owner && `${owner}/${repo}`.toLowerCase(), starts: starts(s) });
    }
    cursor = metadata?.nextCursor;
    if (++pages % 100 === 0) console.log(`registry: ${all.length} servers`);
  } while (cursor);
  return all;
}

const line = (text) => (typeof text === "string" ? text : "").replace(/[\p{C}\p{Zl}\p{Zp}\s]+/gu, " ").trim();
/** Whether Claude Code can start it: see src/servers.ts. */
const starts = (s) => Boolean(s.remotes?.some((r) => ["streamable-http", "sse"].includes(r.type)) || s.packages?.some((p) => ["npm", "pypi", "oci"].includes(p.registryType) && (p.transport?.type ?? "stdio") === "stdio"));

/** Looks up the stars of repositories not seen before, and of those seen longest ago. */
async function stars(ask, codes, seen, today) {
  const old = codes.filter((c) => c in seen).sort((a, b) => seen[a][2] - seen[b][2]).filter((c) => seen[c][2] < today).slice(0, Math.ceil(codes.length / NIGHTS));
  const wanted = [...codes.filter((c) => !(c in seen)), ...old];
  const lots = [];
  for (let i = 0; i < wanted.length; i += AT_ONCE) lots.push(wanted.slice(i, i + AT_ONCE));
  await each("stars", lots, 2, async (lot) => {
    const got = await ask("graphql", { query: `{${lot.map((c, i) => `r${i}: repository(owner: "${c.split("/")[0]}", name: "${c.split("/")[1]}") { stargazerCount homepageUrl }`).join(" ")}}` });
    lot.forEach((c, i) => (seen[c] = [got?.[`r${i}`]?.stargazerCount ?? 0, got?.[`r${i}`]?.homepageUrl ?? "", today]));
  });
}

/**
 * Whether the code a server names is its maker's own, and not somebody else's well-known repository. The registry has checked
 * the first part of the name: it is either a GitHub account, or a web address turned around.
 */
function own(id, code, home) {
  const from = id.split("/")[0].toLowerCase();
  const owner = code.split("/")[0];
  if (from.startsWith("io.github.")) return from.slice("io.github.".length) === owner;
  const [end, name = ""] = from.split(".");
  const letters = (s) => s.replace(/[^a-z\d]/g, "");
  const host = /^(?:https?:\/\/)?([^/?#:]+)/i.exec(home)?.[1].toLowerCase() ?? "";
  return host === `${name}.${end}` || host.endsWith(`.${name}.${end}`) || letters(owner) === letters(name);
}

const maker = (id) => id.split("/")[0].toLowerCase();
/**
 * How many other makers name the company a server belongs to: "Syncs Stripe with Notion". Many companies name no code. A
 * company's name is written with a capital. A word that often goes without one, like "data", says nothing about who owns data.com.
 */
function mentions(servers) {
  const [big, small] = [new Map(), new Map()];
  for (const s of servers) for (const [, word] of `${s.title} . ${s.about}`.matchAll(/(?<![\p{L}\d./@_-])(\p{L}[\p{L}\d]{2,})(?![\w-]*[./@_]\w)/gu)) {
    const m = /^\p{Lu}/u.test(word) ? big : small;
    const key = word.toLowerCase();
    (m.get(key) ?? m.set(key, new Set()).get(key)).add(maker(s.id));
  }
  return (id) => {
    const [end, ...rest] = maker(id).split(".");
    const [name, more] = rest.filter((p) => !/^(www|mcp|api|app|server|docs|developers?)$/.test(p));
    // Other endings are cheap, and full of ordinary words.
    if (!name || more || !/^(com|org|net|io|ai|dev|app|co|so)$/.test(end)) return 0;
    const n = [...(big.get(name) ?? [])].filter((m) => m !== maker(id)).length;
    return n >= MENTIONS && n >= 2 * (small.get(name)?.size ?? 0) ? n : 0;
  };
}

/** The list, best known first, written small. */
function list(servers, seen) {
  const makers = new Map();
  const named = mentions(servers);
  const worth = (s) => Math.max(s.code && seen[s.code] && own(s.id, s.code, seen[s.code][1]) ? seen[s.code][0] : 0, Math.min(named(s.id), 100) * WORTH);
  const rows = servers.filter((s) => s.starts && s.about).map((s) => ({ ...s, worth: worth(s) })).filter((s) => s.worth >= STARS)
    .sort((a, b) => b.worth - a.worth || a.id.length - b.id.length || (a.id < b.id ? -1 : 1))
    .filter((s) => {
      makers.set(maker(s.id), (makers.get(maker(s.id)) ?? 0) + 1);
      return makers.get(maker(s.id)) <= EACH;
    }).slice(0, MOST).map((s) => [s.id, s.title, s.about]);
  return { made: new Date().toISOString(), total: servers.length, servers: rows };
}

/** The list as it is today. `seen` is brought up to date and rid of what is no longer there. */
async function collect(page, ask, seen, today = Math.floor(Date.now() / 86_400_000)) {
  const servers = await registry(page);
  const codes = [...new Set(servers.filter((s) => s.starts).map((s) => s.code).filter(Boolean))];
  await stars(ask, codes, seen, today);
  const here = new Set(codes);
  for (const c of Object.keys(seen)) if (!here.has(c)) delete seen[c];
  return list(servers, seen);
}

module.exports = { collect, own };

if (require.main === module) (async () => {
  const seen = load(SEEN) ?? {};
  const before = load(LIST)?.servers.length ?? 0;
  const made = await collect(page, ask, seen).finally(() => save(SEEN, seen)); // what was seen is worth keeping even when the run stops halfway
  if (made.servers.length < Math.max(500, before * 0.7)) throw new Error(`Only ${made.servers.length} servers were found, and there were ${before}. The list was left as it was.`);
  save(LIST, made);
  fs.copyFileSync(LIST, path.join(__dirname, "../media/servers.json.gz"));
  console.log(`${made.servers.length} of ${made.total} servers, ${Math.round(fs.statSync(LIST).size / 1024)} KB`);
})().catch((e) => (console.error(e.message), process.exit(1)));
