const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

const home = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "claude-chats-"));
process.env.CLAUDE_CONFIG_DIR = home;
const { names, authors, Catalogue, fits, best, pageOf } = require("../out/skills");
const { skill, inside, ownSkills, readme } = require("../out/shop");
test.after(() => fs.rmSync(home, { recursive: true, force: true }));

const put = (f, text) => (fs.mkdirSync(path.dirname(path.join(home, f)), { recursive: true }), fs.writeFileSync(path.join(home, f), text));
const map = (...urls) => `<urlset>${urls.map((u) => `<url><loc>${u}</loc></url>`).join("\n")}</urlset>`;
const SITE = "https://skillsclaude.org/sitemap/skills.xml";
const AUTHORS = "https://www.skills.sh/sitemap.xml";
const raw = (f) => `https://raw.githubusercontent.com/${f}/SKILL.md`;

/** A pretend internet: what each address answers. It notes every address asked for. */
function net(pages) {
  const asked = [];
  const ask = async (url) => {
    asked.push(url);
    if (pages[url] === undefined) return new Response("", { status: 404 });
    if (pages[url] instanceof Error) throw pages[url];
    return new Response(pages[url]);
  };
  return { ask, asked, pages };
}
let n = 0;
const folder = () => path.join(home, `store-${n++}`);

test("reads both lists, keeps their order and drops anything that is not a skill", () => {
  assert.deepEqual(names(map("https://skillsclaude.org/skills/docx", "https://skillsclaude.org/skills/pdf", "https://skillsclaude.org/skills/docx", "https://skillsclaude.org/skills", "https://skillsclaude.org/skills/../etc", "https://skillsclaude.org/about")), ["docx", "pdf"]);
  assert.deepEqual(names("<html>Just a moment</html>"), []);
  const s = "https://www.skills.sh/";
  assert.deepEqual({ ...authors(map(`${s}a/one/docx`, `${s}b/two/docx`, `${s}c/three/docx`, `${s}d/four/docx`, `${s}a/one`, `${s}e/five/constructor`)) }, { docx: ["a/one", "b/two", "c/three"], constructor: ["e/five"] });
});

test("the list is fetched once a day, and yesterday's is used when there is no connection", async () => {
  const at = folder();
  const web = net({ [SITE]: map("https://skillsclaude.org/skills/docx") });
  const c = new Catalogue(at, web.ask);
  assert.deepEqual(await Promise.all([c.all(), c.all()]), [["docx"], ["docx"]]);
  assert.deepEqual(await new Catalogue(at, web.ask).all(), ["docx"]);
  assert.equal(web.asked.length, 1);
  const file = path.join(at, "skills.json");
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file)), at: Date.now() - 2 * 86_400_000 }));
  web.pages[SITE] = new Error("offline");
  assert.deepEqual(await new Catalogue(at, web.ask).all(), ["docx"]);
  assert.equal(web.asked.length, 2);
  await assert.rejects(new Catalogue(folder(), web.ask).all());
  web.pages[SITE] = "<html>Just a moment</html>";
  await assert.rejects(new Catalogue(folder(), web.ask).all());
});

test("a description comes from the best known author who still has the skill, wherever it lies", async () => {
  const web = net({
    [AUTHORS]: map("https://www.skills.sh/sitemap-owners.xml", "https://www.skills.sh/sitemap-skills-1.xml"),
    "https://www.skills.sh/sitemap-skills-1.xml": map(...["gone/away/docx", "big/shop/docx", "deep/er/pdf"].map((x) => `https://www.skills.sh/${x}`)),
    [raw("big/shop/HEAD/skills/docx")]: "word",
    "https://api.github.com/repos/deep/er/git/trees/HEAD?recursive=1": JSON.stringify({ tree: [{ path: "README.md" }, { path: "packs/office/pdf/SKILL.md" }] }),
    [raw("deep/er/HEAD/packs/office/pdf")]: "paper",
  });
  const c = new Catalogue(folder(), web.ask);
  assert.deepEqual(await c.source("docx"), { repo: "big/shop", dir: "skills/docx", md: "word" });
  assert.deepEqual(await c.source("pdf"), { repo: "deep/er", dir: "packs/office/pdf", md: "paper" });
  const before = web.asked.length;
  for (const none of ["docx-3", "constructor", "nobody"]) assert.equal(await c.source(none), undefined);
  assert.equal(web.asked.length, before);
  assert(!web.asked.some((u) => u.startsWith("https://skillsclaude.org")));
  await assert.rejects(new Catalogue(folder(), net({}).ask).source("docx"));
});

test("search wants every word, forgives one slip, and puts the closest name first", () => {
  const all = ["design-taste-frontend", "frontend-design-3", "frontend-design", "docx"];
  assert.deepEqual(best(all, (x) => fits("frontend design", x)), ["frontend-design", "design-taste-frontend", "frontend-design-3"]);
  assert.deepEqual(best(all, (x) => fits("frontnd", x)).length, 3);
  assert.deepEqual(best(all, (x) => fits("frontend word", x)), []);
  assert.deepEqual(best(all, (x) => fits("", x)), all);
  assert(fits("links", "page-checker", "Reports broken links") > 0);
  assert.equal(pageOf("a b/c"), "https://skillsclaude.org/skills/a%20b%2Fc");
});

test("reads a skill's top lines in every way people write them", () => {
  const about = (d) => skill(`---\nname: x\ndescription: ${d}\nlicense: MIT\n---\nBody`).about;
  assert.equal(about("Plain: with a colon"), "Plain: with a colon");
  assert.equal(about('"Quoted"'), "Quoted");
  assert.equal(about(">-\n  Over two\n  lines"), "Over two lines");
  assert.equal(about("|\n  Over two\n  lines"), "Over two lines");
  assert.deepEqual(skill("\uFEFF---\r\nname: win\r\ndescription: d\r\n---\r\nBody"), { name: "win", about: "d", body: "Body" });
  assert.deepEqual(skill("Only text"), { name: "", about: "", body: "Only text" });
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
