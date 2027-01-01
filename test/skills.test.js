const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

const home = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "claude-chats-"));
process.env.CLAUDE_CONFIG_DIR = home;
const zlib = require("zlib");
const { nightly } = require("../out/daily");
const { Skills, fits, best, placeOf } = require("../out/skills");
const collect = require("../tools/skills");
const { arranged, skill, inside, ownSkills, readme, untitled } = require("../out/shop");
test.after(() => fs.rmSync(home, { recursive: true, force: true }));

const put = (f, text) => (fs.mkdirSync(path.dirname(path.join(home, f)), { recursive: true }), fs.writeFileSync(path.join(home, f), text));
const row = (name, more) => ({ name, about: `What ${name} does`, repo: "a/one", dir: `skills/${name}`, licence: "MIT", ...more });

const pack = (made) => zlib.gzipSync(JSON.stringify(made));
const file = (name, made) => (fs.writeFileSync(path.join(home, name), pack(made)), path.join(home, name));

test("the list goes into its file and comes out the same, with nobody's words unless the licence is open", async () => {
  const made = collect.list([row("docx"), row("pdf", { repo: "b/two", licence: undefined }), row("bad\nname"), row("root", { dir: "." })]);
  const skills = new Skills(file("own.gz", made), path.join(home, "none"));
  assert.deepEqual(await skills.all(), [
    { name: "docx", repo: "a/one", dir: "skills/docx", licence: "MIT", about: "What docx does" },
    { name: "pdf", repo: "b/two", dir: "skills/pdf", licence: undefined, about: undefined },
    { name: "root", repo: "a/one", dir: ".", licence: "MIT", about: "What root does" },
  ]);
  assert(!JSON.stringify(made).includes("What pdf does"));
  assert.deepEqual((await skills.all()).map(placeOf), ["https://github.com/a/one/tree/HEAD/skills/docx", "https://github.com/b/two/tree/HEAD/skills/pdf", "https://github.com/a/one"]);
});

test("a new list is fetched once a day, and a bad one or no connection leaves the old one", async () => {
  const on = (day, name) => ({ ...collect.list([row(name)]), made: `2027-01-0${day}T00:00:00.000Z` });
  const own = file("daily.gz", on(1, "first"));
  const folder = path.join(home, "daily");
  let answer = () => new Response(pack(on(2, "second")), { headers: { etag: '"two"' } });
  const asked = [];
  const make = () => new Skills(own, folder, "https://list", async (_, how) => (asked.push(how?.headers?.["if-none-match"]), answer()));
  const has = async (s) => (await s.all()).map((x) => x.name).join();
  const day = 86_400_000, now = Date.now();
  const a = make();
  assert.equal(await has(new Skills(own, folder)), "first");
  await a.renew(now);
  await a.renew(now + day / 2);
  assert.equal(await has(a), "second");
  assert.equal(await has(make()), "second"); // the next window asks nobody again
  assert.deepEqual(asked, [undefined]);
  answer = () => new Response(null, { status: 304 });
  await a.renew(now + 1.1 * day);
  assert.deepEqual(asked, [undefined, '"two"']);
  const bad = [() => new Response("<html>", {}), () => new Response("", { status: 500 }), () => { throw new Error("offline"); }, () => new Response(pack({ ...on(3, "x"), repos: ["../../etc"] })), () => new Response(pack({ ...on(3, "x"), skills: [] }))];
  let at = now + 3 * day;
  for (answer of bad) {
    const n = asked.length;
    await a.renew(at);
    await a.renew(at + 60_000); // not again within the hour
    assert.equal(asked.length, n + 1);
    assert.equal(await has(a), "second");
    at += 2 * 3_600_000;
  }
  // An update of the extension can bring a newer list than the one fetched.
  assert.equal(await has(new Skills(file("newer.gz", on(4, "fourth")), folder)), "fourth");
});

test("the nightly list is looked for in the extension's own repository, once it has one", () => {
  const at = "https://raw.githubusercontent.com/me/chat.manager/list/skills.json.gz";
  for (const r of ["https://github.com/me/chat.manager", { type: "git", url: "https://github.com/me/chat.manager.git" }, "git@github.com:me/chat.manager.git"]) assert.equal(nightly(r, "skills.json.gz"), at);
  for (const r of [undefined, {}, "https://example.com/me/x"]) assert.equal(nightly(r, "skills.json.gz"), undefined);
});

/** A pretend GitHub: repositories with their files, and a note of every tree and text asked for. */
function hub(repos) {
  const asked = { trees: [], texts: [] };
  const ask = async (where, body) => {
    if (!body) {
      const [, repo] = /^repos\/(.+)\/git\/trees\//.exec(where);
      asked.trees.push(repo);
      return { tree: Object.entries(repos[repo].files).map(([path, text]) => ({ type: "blob", path, sha: Buffer.from(text).toString("hex") })) };
    }
    if (body.variables) return { search: { pageInfo: {}, nodes: Object.entries(repos).map(([nameWithOwner, r]) => ({ nameWithOwner, stargazerCount: r.stars, licenseInfo: r.licence && { spdxId: r.licence }, defaultBranchRef: { target: { oid: r.head } } })) } };
    const answer = {};
    for (const [, r, inside] of body.query.matchAll(/(r\d+): repository\([^)]*\) \{(.*?\} \})\}/g)) {
      answer[r] = {};
      for (const [, k, sha] of inside.matchAll(/(\w+): object\(oid: "(\w+)"\)/g)) asked.texts.push((answer[r][k] = { text: Buffer.from(sha, "hex").toString() }).text);
    }
    return answer;
  };
  return { ask, asked };
}
const md = (name, more = "") => `---\nname: ${name}\ndescription: What ${name} does\n${more}---\nBody`;

test("the collector credits the best known place, obeys the nearest licence, and next time asks only about what changed", async (t) => {
  t.mock.method(console, "log", () => {});
  const repos = {
    "small/copy": { stars: 300, licence: "MIT", head: "1", files: { "skills/docx/SKILL.md": md("docx") } },
    "big/shop": { stars: 900, licence: "MIT", head: "1", files: { ".claude/skills/docx/SKILL.md": md("docx"), "skills/docx/SKILL.md": md("docx"), "skills/shut/SKILL.md": md("shut"), "skills/shut/LICENSE.txt": "All rights reserved", "tests/x/SKILL.md": md("x"), "skills/mute/SKILL.md": "Body" } },
    "no/licence": { stars: 500, head: "1", files: { "a/SKILL.md": md("a"), "b/SKILL.md": md("b", "license: Apache-2.0\n") } },
  };
  const seen = { repos: {}, texts: {} };
  const rows = (made) => made.skills.map(([name, r, dir, licence, about]) => [name, made.repos[r], dir, licence, about].join(" | "));
  const { ask, asked } = hub(repos);
  const first = rows(await collect.collect(ask, seen));
  assert.deepEqual(first, ["docx | big/shop | skills/docx | MIT | What docx does", "shut | big/shop | skills/shut |  | ", "a | no/licence | a |  | ", "b | no/licence | b | Apache-2.0 | What b does"]);
  assert(!/What (shut|a) does/.test(JSON.stringify(seen)));
  const kept = JSON.parse(JSON.stringify(seen));
  asked.trees.length = asked.texts.length = 0;
  assert.deepEqual(rows(await collect.collect(ask, kept)), first);
  assert.deepEqual(asked, { trees: [], texts: [] });
  Object.assign(repos["no/licence"], { head: "2", licence: "MIT", files: { "a/SKILL.md": md("a"), "c/SKILL.md": md("c") } });
  delete repos["small/copy"];
  assert.deepEqual(rows(await collect.collect(ask, kept)).slice(2), ["a | no/licence | a | MIT | What a does", "c | no/licence | c | MIT | What c does"]);
  assert.deepEqual(asked, { trees: ["no/licence"], texts: [md("a"), md("c")] });
  const huge = hub({ "big/pile": { stars: 9, head: "1", files: Object.fromEntries(Array.from({ length: 250 }, (_, i) => [`s/${i}/SKILL.md`, md(`s${i}`)])) } });
  assert.equal((await collect.collect(huge.ask, { repos: {}, texts: {} })).skills.length, 200);
  assert(!kept.repos["small/copy"] && !JSON.stringify(kept).includes("What b does"));
});

test("only a few skills may share a name, the best known ones", () => {
  const made = collect.list(["a/1", "b/2", "c/3", "d/4"].map((repo) => row("Review", { repo, about: `As ${repo} does it` })));
  assert.deepEqual(made.skills.map((s) => made.repos[s[1]]), ["a/1", "b/2", "c/3"]);
  assert.equal(collect.list([row("docx"), row("docx", { repo: "b/2" })]).skills.length, 1, "a copy with the same words is left out");
  assert.equal(collect.list(Array.from({ length: 20_005 }, (_, i) => row(`s${i}`))).skills.length, 20_000);
});

test("a skill's text is asked for only when its licence is open", async () => {
  const asked = [];
  const skills = new Skills("", "", undefined, async (url) => (asked.push(url), url.includes("gone") ? new Response("", { status: 404 }) : new Response("text")));
  assert.equal(await skills.text(row("docx")), "text");
  assert.equal(await skills.text(row("root", { dir: "." })), "text");
  await assert.rejects(skills.text(row("closed", { licence: undefined })));
  await assert.rejects(skills.text(row("gone")));
  assert.deepEqual(asked, ["skills/docx/", "", "skills/gone/"].map((d) => `https://raw.githubusercontent.com/a/one/HEAD/${d}SKILL.md`));
});

test("knows an open licence from one that is not", () => {
  const open = { MIT: "MIT", "Apache-2.0": "Apache-2.0", "apache 2.0": "Apache-2.0", "GPL-2.0-or-later": "GPL", "CC-BY-4.0": "CC BY", "CC-BY-SA-4.0": "CC BY-SA", "BSD-3-Clause": "BSD",
    "MIT License\n\nCopyright (c) 2026 Somebody\n\nPermission is hereby granted, free of charge": "MIT",
    "                                 Apache License\n                           Version 2.0, January 2004": "Apache-2.0" };
  for (const [text, name] of Object.entries(open)) assert.equal(collect.licence(text), name, text);
  for (const text of ["", undefined, "NOASSERTION", "Proprietary. LICENSE.txt has complete terms", "Complete terms in LICENSE.txt", "CC-BY-NC-4.0", "CC-BY-ND-4.0", "Submit a pull request", "MIT with Commons Clause",
    "\u00a9 2025 Anthropic, PBC. All rights reserved.\n\nLICENSE: Use of these materials is governed by your agreement"]) assert.equal(collect.licence(text), undefined, text);
});

test("reads and shortens what a skill says about itself", () => {
  const about = (d) => collect.top(`---\nname: x\ndescription: ${d}\nlicense: MIT\n---\nBody`);
  assert.deepEqual(about('"Say \\"hi\\""'), { name: "x", about: 'Say "hi"', license: "MIT" });
  assert.equal(about("Plain: with a colon").about, "Plain: with a colon");
  assert.equal(about(">-\n  Over two\n  lines").about, "Over two lines");
  assert.equal(about("|\n  Over two\n  lines").about, "Over two lines");
  assert.deepEqual(about("'One part.\n\n  Another part.\n\n  '"), { name: "x", about: "One part. Another part.", license: "MIT" });
  assert.deepEqual(collect.top("Only text"), { name: "", about: "", license: "" });
  assert.equal(collect.short("Short."), "Short.");
  assert.equal(collect.short(`This first sentence says quite enough on its own. ${"more ".repeat(60)}`), "This first sentence says quite enough on its own.");
  assert(collect.short("word ".repeat(80)).length <= 183);
});

test("search wants every word, forgives one slip, and puts the closest name first", () => {
  const all = ["design-taste-frontend", "frontend-design-3", "frontend-design", "docx"];
  assert.deepEqual(best(all, (x) => fits("frontend design", x)), ["frontend-design", "design-taste-frontend", "frontend-design-3"]);
  assert.deepEqual(best(all, (x) => fits("frontnd", x)).length, 3);
  assert.deepEqual(best(all, (x) => fits("frontend word", x)), []);
  assert.deepEqual(best(all, (x) => fits("", x)), all);
  assert(fits("links", "page-checker", "Reports broken links") > 0);
});

test("reads a skill's top lines in every way people write them", () => {
  const about = (d) => skill(`---\nname: x\ndescription: ${d}\nlicense: MIT\n---\nBody`).about;
  assert.equal(about("Plain: with a colon"), "Plain: with a colon");
  assert.equal(about('"Quoted"'), "Quoted");
  assert.equal(about(">-\n  Over two\n  lines"), "Over two lines");
  assert.equal(about("|\n  Over two\n  lines"), "Over two lines");
  assert.equal(about("'One part.\n\n  Another part.\n\n  '"), "One part. Another part.");
  assert.equal(about(">-\n  One part.\n\n  Another part.\n"), "One part. Another part.");
  assert.deepEqual(skill("\uFEFF---\r\nname: win\r\ndescription: d\r\n---\r\nBody"), { name: "win", about: "d", body: "Body" });
  assert.deepEqual(skill("Only text"), { name: "", about: "", body: "Only text" });
});

test("a description falls into what it does, more, and when to use it, without losing a word", () => {
  const parts = (s) => Object.values(arranged(s));
  assert.deepEqual(parts("Makes GIFs. Has checks, e.g. Slack's limits. Use when users ask for GIFs. Not for video."), ["Makes GIFs.", "Has checks, e.g. Slack's limits.", "Use when users ask for GIFs. Not for video."]);
  assert.deepEqual(parts("Use when the work is done"), ["Use when the work is done", "", ""]);
  assert.deepEqual(parts("Use this for any .pdf file. This includes reading."), ["Use this for any .pdf file.", "This includes reading.", ""]);
  assert.deepEqual(parts("Reads **all** `files`.\n TRIGGER: anything"), ["Reads all files.", "", "TRIGGER: anything"]);
  assert.deepEqual(parts("写文章。触发场景：公众号"), ["写文章。", "", "触发场景：公众号"]);
  assert.deepEqual(parts(""), ["", "", ""]);
  assert.equal(untitled("\n# Skill Creator\n\nText", "skill-creator"), "\nText");
  for (const s of ["# PDF Guide\nText", "Text", "## pdf\nText"]) assert.equal(untitled(s, "pdf"), s);
});

test("lists own skills and what is inside a plugin", () => {
  put("skills/mine/SKILL.md", "---\nname: mine\ndescription: My own\n---\nHow it works");
  put("skills/empty/notes.txt", "");
  assert.deepEqual(ownSkills().map((s) => [s.id, s.about, s.added]), [["skills/mine", "My own", true]]);
  assert.equal(readme(path.join(home, "skills/mine")), "How it works");
  put("p/skills/one/SKILL.md", "x");
  put("p/skills/not-a-skill/a.txt", "x");
  put("p/commands/go.md", "x");
  put("p/.mcp.json", JSON.stringify({ mcpServers: { box: {} } }));
  put("p/hooks/hooks.json", JSON.stringify({ hooks: { Stop: [] } }));
  assert.deepEqual(inside(path.join(home, "p")), [["Skills", ["one"]], ["Commands", ["go"]], ["MCP servers", ["box"]], ["Runs by itself on", ["Stop"]]]);
  assert.deepEqual(inside(path.join(home, "nowhere")), []);
});
