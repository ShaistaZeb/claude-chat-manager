const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");

const home = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "kettle-"));
const real = path.join(os.homedir(), ".claude", "bin", "claude-temp-cleanup");
const sub = (d) => (fs.mkdirSync(path.join(home, d), { recursive: true }), path.join(home, d));
Object.assign(process.env, {
  CLAUDE_CONFIG_DIR: home, CLEANUP_CLAUDE_HOME: home, CLEANUP_TMP_ROOT: sub("tmp"), CLEANUP_SYS_TEMP: sub("systmp"), CLEANUP_LOGS_ROOT: sub("projects"),
  CLEANUP_MEDIA_ROOT: sub("media"), CLEANUP_STATE: sub("state"), CLEANUP_KEEP: path.join(home, "keep"), CLEANUP_TRASH: sub("trash"), CLEANUP_LOG: path.join(home, "log"),
});
const { Changes, claim } = require("../out/calls");
const { find, clear, strayBrowsers, size } = require("../out/cleanup");
const { plugins, change } = require("../out/shop");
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

test("only one window makes the sound", () => {
  const dir = sub("claims");
  assert.deepEqual([claim("x/1", dir), claim("x/1", dir), claim("x/2", dir)], [true, false, true]);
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
  ]));
  assert.deepEqual(found.map((x) => x.pid), [30]);
});

test("clears only what was picked", { skip: !fs.existsSync(real) }, async () => {
  fs.copyFileSync(real, path.join(sub("bin"), "claude-temp-cleanup"));
  fs.chmodSync(path.join(home, "bin", "claude-temp-cleanup"), 0o755);
  const old = new Date(Date.now() - 30 * 86_400_000);
  const make = (n) => {
    const f = path.join(sub("shell-snapshots"), n);
    fs.writeFileSync(f, "x".repeat(5000));
    fs.utimesSync(f, old, old);
    return f;
  };
  const [a, b, fresh] = [make("snapshot-a.sh"), make("snapshot-b.sh"), path.join(home, "shell-snapshots", "snapshot-c.sh")];
  fs.writeFileSync(fresh, "new");
  const pile = (await find()).find((p) => p.files);
  assert.equal(pile.files.length, 2);
  const done = await clear([{ ...pile, files: pile.files.filter((f) => f.path === a) }]);
  assert.ok(done.kb > 0 && done.kept === 0);
  assert.deepEqual([a, b, fresh].map((f) => fs.existsSync(f)), [false, true, true]);
  assert.equal(size(3 << 20), "3.0 GB");
});

test("adds and removes a plugin", { timeout: 60_000 }, async () => {
  const shop = sub("shop");
  fs.mkdirSync(path.join(shop, ".claude-plugin"), { recursive: true });
  fs.mkdirSync(path.join(shop, "tea", ".claude-plugin"), { recursive: true });
  fs.writeFileSync(path.join(shop, ".claude-plugin", "marketplace.json"), JSON.stringify({ name: "test-shop", owner: { name: "t" }, plugins: [{ name: "tea", source: "./tea", description: "Makes tea" }] }));
  fs.writeFileSync(path.join(shop, "tea", ".claude-plugin", "plugin.json"), JSON.stringify({ name: "tea", version: "1.0.0", description: "Makes tea" }));
  assert.deepEqual(plugins(), []);
  const dir = path.join(os.homedir(), ".vscode/extensions");
  const ext = fs.readdirSync(dir).filter((n) => n.startsWith("anthropic.claude-code-")).pop();
  execFileSync(path.join(dir, ext, "resources/native-binary/claude"), ["plugin", "marketplace", "add", shop]);
  const tea = () => plugins().find((p) => p.name === "tea").added;
  assert.equal(tea(), false);
  await change("install", "tea@test-shop");
  assert.equal(tea(), true);
  await change("uninstall", "tea@test-shop");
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
});
