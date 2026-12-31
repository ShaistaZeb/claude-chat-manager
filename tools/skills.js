// Collects the skills people share on GitHub into list/skills.json.gz, the list the Skills tab searches, and copies it to
// media/ to come with the extension. Run: node tools/skills.js   (signs in with GITHUB_TOKEN, or with the program `gh`)
// .github/workflows/list.yml runs it every night, and people's editors fetch the new list once a day.
//
// It asks GitHub's own API and nothing else, slowly. list/seen.json.gz holds what it saw last time, so it asks only about
// repositories that have changed. The list holds each skill's name, place and licence. A line about what it does is kept
// only when its licence is an open one; the rest of its text is never kept.
const { execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

const LIST = path.join(__dirname, "../list/skills.json.gz");
const SEEN = path.join(__dirname, "../list/seen.json.gz");
const LABELS = ["claude-skills", "claude-code-skills", "agent-skills", "claude-skill", "claude-code-skill", "agent-skill", "skill-md", "skills-sh", "anthropic-skills", "claude-code-plugins", "claude-plugins"];
const SEARCHES = [...LABELS.map((l) => `topic:${l}`), '"claude skills" in:name,description', '"agent skills" in:name,description', "user:anthropics skills"];
const STARS = 200; // about two thousand repositories: under half of what GitHub answers in an hour
const SPARE = 50; // questions left over each hour, so that nothing else that signs in the same way is stopped
const SAME_NAME = 3;
const EACH = 200; // from one repository: a few hold thousands, copied from all over
const MOST = 20_000; // everybody fetches the list once a day, so it has to stay small
const ABOUT = 180;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** Open licences: anybody may pass the text on, with credit. */
const OPEN = [
  ["Apache-2.0", /apache(\s+licen[sc]e)?[\s,-]*(version\s*)?2/i],
  ["AGPL", /\bagpl|affero general public/i],
  ["LGPL", /\blgpl|lesser general public/i],
  ["GPL", /\bgpl|gnu general public/i],
  ["MPL", /\bmpl|mozilla public/i],
  ["CC0", /\bcc0\b|cc0 1\.0/i],
  ["CC BY-SA", /cc[- ]by[- ]sa|attribution-sharealike/i],
  ["CC BY", /cc[- ]by(?![- ](nc|nd|sa))|creative commons attribution \d/i],
  ["BSD", /\bbsd|redistribution and use in source and binary forms/i],
  ["ISC", /\bisc\b/i],
  ["Unlicense", /\bunlicense\b|released into the public domain/i],
  ["MIT", /\bmit\b|permission is hereby granted, free of charge/i],
];
const CLOSED = /all rights reserved(?![\s\S]*(redistribution and use|permission is hereby|apache license))|non-?commercial|\b(nc|nd)\b|proprietary|commons clause/i;
/** The open licence a text names, if any. Only its start counts: long ones mention others further down. */
function licence(text) {
  const start = (text ?? "").trim().slice(0, 1200);
  return CLOSED.test(start) ? undefined : OPEN.find(([, is]) => is.test(start))?.[0];
}

/** `name`, `description` and `license` from the top of a SKILL.md. */
function top(md) {
  const head = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/.exec(md)?.[1] ?? "";
  const value = (key) => {
    const [, mark, rest] = new RegExp(`^${key}:[ \\t]*([|>][+-]?[ \\t]*(?=\\r?\\n))?((?:.*)(?:\\r?\\n(?:[ \\t]+.*|(?=\\r?\\n[ \\t\\r\\n])))*)`, "m").exec(head) ?? [];
    const text = (rest ?? "").replace(/\s+/g, " ").trim();
    return text.replace(/^(["'])(.*)\1$/, "$2").replace(/\\"/g, '"').replace(/''/g, "'").trim();
  };
  return { name: value("name"), about: value("description"), license: value("license") };
}

function short(text) {
  if (text.length <= ABOUT) return text;
  const sentence = /^.{40,}?[.!?](?=\s)/.exec(text)?.[0];
  return sentence && sentence.length <= ABOUT ? sentence : `${text.slice(0, ABOUT).replace(/\s+\S*$/, "")}...`;
}

let token;
let left; // how many more questions GitHub answers this hour
/** Asks GitHub's API, and waits as long as GitHub says when that was too often. */
async function ask(where, body) {
  token ??= process.env.GITHUB_TOKEN || execFileSync("gh", ["auth", "token"], { encoding: "utf8" }).trim();
  for (let turn = 1; turn < 6; turn++) {
    const r = await fetch(`https://api.github.com/${where}`, { method: body ? "POST" : "GET", body: body && JSON.stringify(body), signal: AbortSignal.timeout(40_000),
      headers: { authorization: `Bearer ${token}`, "user-agent": "skills-list", accept: "application/vnd.github+json" } }).catch(() => undefined);
    if (!body && r) left = Number(r.headers.get("x-ratelimit-remaining"));
    if (r?.ok) {
      const answer = await r.json().catch(() => undefined);
      if (body ? answer?.data : answer) return body ? answer.data : answer;
    }
    if (r?.status === 401) throw new Error("GitHub did not accept the sign-in.");
    if ([404, 409, 451].includes(r?.status)) return undefined; // gone, empty or blocked
    const reset = r?.headers.get("x-ratelimit-remaining") === "0" && Number(r.headers.get("x-ratelimit-reset")) - Date.now() / 1000 + 1;
    const pause = Math.ceil(Number(r?.headers.get("retry-after")) || reset || turn * 5);
    if (pause > 600) throw new Error(`GitHub has been asked too much. Try again in ${Math.ceil(pause / 60)} min.`);
    if (pause > 30) console.log(`GitHub asked for a pause of ${pause} s`);
    await wait(pause * 1000);
  }
  throw new Error(`GitHub did not answer ${where}.`);
}

/** Does the same to every item, a few at a time, and says how far it is. */
async function each(what, items, few, act) {
  let next = 0, done = 0;
  await Promise.all(Array.from({ length: few }, async () => {
    while (next < items.length) {
      await act(items[next++]);
      if (++done % Math.ceil(items.length / 20) === 0 || done === items.length) console.log(`${what} ${done}/${items.length}`);
    }
  }));
}

async function repositories(ask) {
  const all = new Map();
  await each("searches", SEARCHES, 2, async (q) => {
    let after = null;
    do {
      const { search } = await ask("graphql", { variables: { q: `${q} stars:>=${STARS} archived:false sort:stars-desc`, after }, query: `query($q: String!, $after: String) {
        search(type: REPOSITORY, query: $q, first: 100, after: $after) { pageInfo { hasNextPage endCursor }
          nodes { ... on Repository { nameWithOwner stargazerCount licenseInfo { spdxId } defaultBranchRef { target { oid } } } } } }` });
      for (const r of search.nodes) if (r?.defaultBranchRef) all.set(r.nameWithOwner, { repo: r.nameWithOwner, head: r.defaultBranchRef.target.oid, stars: r.stargazerCount, licence: licence(r.licenseInfo?.spdxId) });
      after = search.pageInfo.hasNextPage && search.pageInfo.endCursor;
    } while (after);
  });
  return [...all.values()].sort((a, b) => b.stars - a.stars);
}

const NOT = /(^|\/)(node_modules|tests?|fixtures|examples?|templates?|archived?|deprecated)\//i;

/** Looks for skills in the repositories that have changed, best known first. What GitHub has no time for waits for the next run. */
async function look(ask, repos, seen) {
  const changed = repos.filter((r) => seen.repos[r.repo]?.head !== r.head);
  let waiting = 0;
  await each("changed repositories", changed, 4, async (r) => {
    if (left < SPARE) return void waiting++;
    const tree = ((await ask(`repos/${r.repo}/git/trees/${r.head}?recursive=1`))?.tree ?? []).filter((f) => f.type === "blob");
    const licences = new Map(tree.filter((f) => /\/licen[sc]e(\.\w+)?$/i.test(f.path)).map((f) => [path.posix.dirname(f.path), f.sha]));
    const skills = tree.filter((f) => /(^|\/)SKILL\.md$/.test(f.path) && !NOT.test(f.path)).map((f) => [path.posix.dirname(f.path), f.sha, licences.get(path.posix.dirname(f.path)) ?? ""]);
    seen.repos[r.repo] = { head: r.head, skills };
  });
  if (waiting) console.log(`${waiting} repositories wait for the next run`);
}

/** Every skill that was seen. The same file in two places counts once: where it has the most stars. */
function once(repos, seen) {
  const all = new Map();
  const hidden = (dir) => /(^|\/)\./.test(dir);
  for (const r of repos) for (const [dir, sha, own] of [...(seen.repos[r.repo]?.skills ?? [])].sort(([a], [b]) => hidden(a) - hidden(b) || a.length - b.length).slice(0, EACH)) if (!all.has(sha)) all.set(sha, { repo: r.repo, licence: r.licence, dir, sha, own });
  return [...all.values()];
}

/** Which licence counts for a skill: the nearest word on it. The file beside the skill, then the skill's own line, then the repository. */
const counts = (s, t) => (t.licence === undefined ? s.licence : t.licence || undefined);

/** Reads the top of each file not read before, and the licence that lies beside it. */
async function read(ask, skills, seen) {
  const key = (s) => `${s.sha} ${s.own}`;
  const known = (t, s) => t && (t.about || t.empty || !counts(s, t));
  const lots = [];
  for (const [, own] of Map.groupBy(skills.filter((s) => !known(seen.texts[key(s)], s)), (s) => s.repo)) for (let i = 0; i < own.length; i += 40) lots.push(own.slice(i, i + 40));
  // Small repositories share a question.
  const questions = [];
  for (const lot of lots) {
    const last = questions.at(-1);
    if (last && last.flat().length + lot.length <= 40) last.push(lot);
    else questions.push([lot]);
  }
  await each("reading", questions, 2, async (q) => {
    const text = (sha) => `object(oid: "${sha}") { ... on Blob { text } }`;
    const query = `{${q.map((lot, i) => `r${i}: repository(owner: "${lot[0].repo.split("/")[0]}", name: "${lot[0].repo.split("/")[1]}") {${lot.map((s, j) => `s${j}: ${text(s.sha)}${s.own ? ` l${j}: ${text(s.own)}` : ""}`).join(" ")}}`).join(" ")}}`;
    const got = await ask("graphql", { query });
    q.forEach((lot, i) => lot.forEach((s, j) => {
      const md = got?.[`r${i}`]?.[`s${j}`]?.text;
      if (typeof md !== "string") return; // asked again next time
      const { name, about, license } = top(md);
      const t = { name, licence: s.own ? (licence(got[`r${i}`][`l${j}`]?.text) ?? "") : license ? (licence(license) ?? "") : undefined };
      seen.texts[key(s)] = !name || !about ? { empty: true } : counts(s, t) ? { ...t, about: short(about) } : t;
    }));
  });
  return skills.flatMap((s) => {
    const t = seen.texts[key(s)];
    return t && !t.empty ? [{ ...s, name: t.name, about: t.about, licence: counts(s, t) }] : [];
  });
}

/** The list as it is today. `seen` is brought up to date and rid of what is no longer there. */
async function collect(ask, seen) {
  const repos = await repositories(ask);
  await look(ask, repos, seen);
  const skills = once(repos, seen);
  const made = list(await read(ask, skills, seen));
  const here = new Set(repos.map((r) => r.repo));
  const used = new Set(skills.map((s) => `${s.sha} ${s.own}`));
  seen.repos = Object.fromEntries(Object.entries(seen.repos).filter(([r]) => here.has(r)));
  seen.texts = Object.fromEntries(Object.entries(seen.texts).filter(([t]) => used.has(t)));
  return made;
}

/** The best known few of each name, written small. The same name with the same words is a copy, and is left out. */
function list(skills) {
  const names = new Map();
  const repos = new Map();
  const rows = [];
  for (const s of skills) {
    if (rows.length === MOST) break;
    if (!/^[\p{L}\d][\p{L}\d ._:-]{0,63}$/u.test(s.name ?? "")) continue;
    const key = s.name.toLowerCase();
    const others = names.get(key) ?? names.set(key, []).get(key);
    if (others.length >= SAME_NAME || (s.about && others.includes(s.about))) continue;
    others.push(s.about);
    if (!repos.has(s.repo)) repos.set(s.repo, repos.size);
    rows.push([s.name, repos.get(s.repo), s.dir, s.licence ?? "", (s.licence && s.about) || ""]);
  }
  return { made: new Date().toISOString(), repos: [...repos.keys()], skills: rows };
}

module.exports = { licence, top, short, list, collect };

const load = (f) => (fs.existsSync(f) ? JSON.parse(zlib.gunzipSync(fs.readFileSync(f))) : undefined);
const save = (f, what) => (fs.mkdirSync(path.dirname(f), { recursive: true }), fs.writeFileSync(f, zlib.gzipSync(JSON.stringify(what), { level: 9 })));

if (require.main === module) (async () => {
  const seen = load(SEEN) ?? { repos: {}, texts: {} };
  const before = load(LIST)?.skills.length ?? 0;
  const made = await collect(ask, seen).finally(() => save(SEEN, seen)); // what was seen is worth keeping even when the run stops halfway
  if (made.skills.length < Math.max(1000, Math.min(before, MOST) * 0.7)) throw new Error(`Only ${made.skills.length} skills were found, and there were ${before}. The list was left as it was.`);
  save(LIST, made);
  fs.copyFileSync(LIST, path.join(__dirname, "../media/skills.json.gz"));
  console.log(`${made.skills.length} skills from ${made.repos.length} repositories, ${made.skills.filter((s) => s[3]).length} with an open licence, ${Math.round(fs.statSync(LIST).size / 1024)} KB`);
})().catch((e) => (console.error(e.message), process.exit(1)));
