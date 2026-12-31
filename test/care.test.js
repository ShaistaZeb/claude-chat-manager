const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");

const home = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "kettle-"));
const sub = (d) => (fs.mkdirSync(path.join(home, d), { recursive: true }), path.join(home, d));
process.env.CLAUDE_CONFIG_DIR = home;
const { Changes, Desk } = require("../out/calls");
const { find, clear, strayBrowsers, size } = require("../out/cleanup");
const { plugins, change, program } = require("../out/shop");
const { statusBar } = require("../out/words");
test.after(() => fs.rmSync(home, { recursive: true, force: true }));

test("calls once when Claude needs you, once when it is done, and never at start-up", () => {
  const c = new Changes();
  const go = (status) => c.look([{ id: "a", status }]).map((x) => x.call);
  assert.deepEqual(["idle", "idle", "busy", "busy", "waiting", "waiting", "waiting", "busy", "busy", "idle", "idle", "idle"].flatMap(go), ["needsYou", "done"]);
});

test("a flicker makes no sound", () => {
  const c = new Changes();
  const go = (status) => c.look([{ id: "a", status }]).map((x) => x.call);
  assert.deepEqual(["busy", "busy", "waiting", "busy", "idle", "busy", "busy"].flatMap(go), []);
});

test("only one window makes the sound, and none while one is in front", () => {
  const [a, b] = [new Desk(sub("desk")), new Desk(sub("desk"))];
  assert.deepEqual([a.claim("x/1"), b.claim("x/1"), b.claim("x/2")], [true, false, true]);
  assert.equal(b.watched(), false);
  a.front(true);
  assert.equal(b.watched(), true);
  a.front(false);
  assert.equal(b.watched(), false);
  fs.writeFileSync(path.join(home, "desk", "front-99999999"), "");
  assert.equal(b.watched(), false, "a window that crashed does not count");
  fs.writeFileSync(path.join(home, "in-the-way"), "");
  assert.equal(new Desk(path.join(home, "in-the-way")).claim("y"), true, "without a shared folder it still calls");
});

test("only closes browsers whose chat has gone", () => {
  const p = (pid, ppid, command) => [pid, { pid, ppid, command, started: 0 }];
  const chrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  const found = strayBrowsers(new Map([
    p(1, 0, "/sbin/launchd"), p(10, 1, "/x/claude --y"), p(11, 10, "chrome-devtools-mcp"),
    p(12, 11, `${chrome} --user-data-dir=/Users/a/.claude/chrome-automation-profile`),
    p(20, 1, chrome),
    p(21, 1, `${chrome} --user-data-dir=/Users/a/Work`),
    p(30, 1, `${chrome} --headless --user-data-dir=/private/var/folders/x/T/puppeteer_dev_1`),
    p(31, 30, `${chrome} Helper --type=renderer --user-data-dir=/private/var/folders/x/T/puppeteer_dev_1`),
    p(40, 1, "node my-test.js"), p(41, 40, `${chrome} --user-data-dir=/tmp/playwright_chromiumdev_profile-a`),
  ]));
  assert.deepEqual(found.map((x) => x.pid), [30]);
});

test("cleans up only old things nobody uses, and only what was picked", { skip: process.platform === "win32" && "not on Windows" }, async () => {
  const at = { home, temp: sub("tmp"), profiles: [sub("systmp")], keep: [path.join(home, "tmp", "-p", "kept", "deep")] };
  const old = new Date(Date.now() - 30 * 86_400_000);
  const make = (name, when = old) => {
    const f = path.join(home, name);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, "x".repeat(5000));
    for (let p = f; p !== home && !["tmp", "systmp"].includes(path.basename(p)); p = path.dirname(p)) fs.utimesSync(p, when, when);
    return f;
  };
  const gone = [make("tmp/-p/chat-a/scratch/a.txt"), make("tmp/loose.txt"), make("shell-snapshots/snapshot-a.sh"), make("x.json.tmp.12"), make("systmp/puppeteer_dev_chrome_profile-a/f")];
  const stay = [
    make("tmp/-p/kept/deep/a.txt"), make("tmp/-p/fresh/a.txt", new Date()), make("tmp/-p/open/scratch/a.txt"), make("tmp/-p/tree/work/.git"),
    make("tmp/-p/held/a.txt"), make("shell-snapshots/mine.sh"), make("config.json"), make("systmp/other-app/f"), make("projects/p/chat-a.jsonl"),
  ];
  fs.symlinkSync(home, path.join(home, "tmp", "link"));
  const outside = make("precious/file");
  fs.symlinkSync(path.join(home, "precious"), path.join(home, "tmp/-p/chat-a/scratch/link"));
  fs.lutimesSync(path.join(home, "tmp/-p/chat-a/scratch/link"), old, old);
  for (const d of ["tmp/-p/chat-a/scratch", "tmp/-p/chat-a"]) fs.utimesSync(path.join(home, d), old, old);
  sub("sessions");
  fs.writeFileSync(path.join(home, "sessions", "1.json"), JSON.stringify({ pid: process.pid, sessionId: "open", startedAt: Date.now() }));
  const fd = fs.openSync(path.join(home, "tmp/-p/held/a.txt"), "r");
  try {
    const piles = await find(at);
    const paths = piles.flatMap((p) => p.items.map((i) => path.relative(home, i.path))).sort();
    assert.deepEqual(paths, ["shell-snapshots/snapshot-a.sh", "systmp/puppeteer_dev_chrome_profile-a", "tmp/-p/chat-a", "tmp/loose.txt", "x.json.tmp.12"].sort());
    fs.utimesSync(path.join(home, "tmp/loose.txt"), new Date(), new Date());
    const trashed = [];
    const done = await clear(piles.filter((p) => !p.browsers), at, async (p) => void trashed.push(path.basename(p)));
    assert.deepEqual([done.kept, trashed], [1, ["puppeteer_dev_chrome_profile-a"]], "used again since the list was shown");
    assert.deepEqual(gone.map((f) => fs.existsSync(f)), [false, true, false, false, true]);
    for (const f of [...stay, outside]) assert.ok(fs.existsSync(f), f);
  } finally {
    fs.closeSync(fd);
    fs.rmSync(path.join(home, "sessions"), { recursive: true });
  }
  assert.deepEqual([size(3 * 2 ** 30), size(100)], ["3.0 GB", "1 KB"]);
});

const dir = path.join(os.homedir(), ".vscode/extensions");
const ext = fs.existsSync(dir) && fs.readdirSync(dir).filter((n) => n.startsWith("anthropic.claude-code-")).pop();
const claude = ext && program(path.join(dir, ext));

test("adds and removes a plugin", { timeout: 60_000, skip: !claude && "needs Claude Code" }, async () => {
  const shop = sub("shop");
  fs.mkdirSync(path.join(shop, ".claude-plugin"), { recursive: true });
  fs.mkdirSync(path.join(shop, "tea", ".claude-plugin"), { recursive: true });
  fs.writeFileSync(path.join(shop, ".claude-plugin", "marketplace.json"), JSON.stringify({ name: "test-shop", owner: { name: "t" }, plugins: [{ name: "tea", source: "./tea", description: "Makes tea" }] }));
  fs.writeFileSync(path.join(shop, "tea", ".claude-plugin", "plugin.json"), JSON.stringify({ name: "tea", version: "1.0.0", description: "Makes tea" }));
  assert.deepEqual(plugins(), []);
  execFileSync(claude, ["plugin", "marketplace", "add", shop]);
  const tea = () => plugins().find((p) => p.name === "tea").added;
  assert.equal(tea(), false);
  await change("install", "tea@test-shop", claude);
  assert.equal(tea(), true);
  await change("uninstall", "tea@test-shop", claude);
  assert.equal(tea(), false);
});

test("the bottom bar asks first, then measures, then just moves", () => {
  const s = (o) => ({ id: "1", name: "A", busy: false, jobs: [], helpers: [], ...o });
  const at = (...sessions) => statusBar({ now: 0, sessions });
  const job = { id: "j", title: "J", started: 0, log: "", progress: { done: 1, total: 4, unit: "count" } };
  assert.equal(at(s({ jobs: [job] }), s({ busy: true, waiting: "permission prompt" })).asks, true);
  assert.deepEqual([at(s({ jobs: [job] })).loader, at(s({ jobs: [job] })).text], [0.25, "25%"]);
  assert.equal(at(s({ busy: true })).loader, "moving");
  assert.equal(at(s({})).loader, undefined);
  assert.deepEqual([at(s({})).empty, at().empty], [false, true]);
});

test("says so when Claude Code is not there", async () => {
  await assert.rejects(change("install", "x", path.join(home, "no-claude")), /was not found/);
  fs.mkdirSync(path.join(home, "plugins"), { recursive: true });
  fs.writeFileSync(path.join(home, "plugins", "known_marketplaces.json"), JSON.stringify({ broken: null, odd: { installLocation: home } }));
  fs.mkdirSync(path.join(home, ".claude-plugin"), { recursive: true });
  fs.writeFileSync(path.join(home, ".claude-plugin", "marketplace.json"), JSON.stringify({ plugins: [null, { name: 3 }, { name: "ok", description: {} }] }));
  assert.deepEqual(plugins().map((p) => [p.id, p.about]), [["ok@odd", ""]]);
});
