const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");

const home = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "claude-chats-"));
const sub = (d) => (fs.mkdirSync(path.join(home, d), { recursive: true }), path.join(home, d));
process.env.CLAUDE_CONFIG_DIR = home;
const { Changes, Desk } = require("../out/calls");
const { find, clear, strayBrowsers, size } = require("../out/cleanup");
const { plugins, change, program } = require("../out/shop");
const { family, hidden, leftRunning, Opened, said } = require("../out/opened");
const { startedBy } = require("../out/system");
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
    p(32, 1, "/Applications/Visual Studio Code.app/Contents/MacOS/Code --user-data-dir=/private/tmp/try/user"),
    p(33, 32, "/Applications/Visual Studio Code.app/Contents/Frameworks/Code Helper --type=renderer --user-data-dir=/private/tmp/try/user"),
    p(34, 1, "/Applications/Visual Studio Code.app/Contents/MacOS/Code"),
    p(40, 1, "node my-test.js"), p(41, 40, `${chrome} --user-data-dir=/tmp/playwright_chromiumdev_profile-a`),
  ]));
  assert.deepEqual(found.map((x) => x.pid), [30, 32]);
});

test("finds what a closed chat left running, and never what somebody still uses", () => {
  const p = (pid, ppid, command) => [pid, { pid, ppid, started: 0, command }];
  const procs = new Map([p(1, 0, "/sbin/launchd"),
    p(10, 1, "python3 -m http.server 3005"), p(11, 10, "helper"),
    p(20, 1, "/bin/zsh -c npm start"), p(21, 20, "node server.js"),
    p(30, 1, "/x/claude"), p(31, 30, "node mcp.js"), p(32, 1, "node nohup.js"), p(33, 1, "node other.js"),
    p(40, 1, "/Applications/Visual Studio Code.app/Contents/MacOS/Code"), p(41, 40, "Code Helper (Plugin)"), p(42, 41, "node in-a-window.js"),
    p(50, 1, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"), p(51, 50, "chrome helper"), p(52, 1, "tmux new -d"), p(53, 52, "vim"),
    p(60, 1, "node holds-a-chat.js"), p(61, 60, "claude"), p(70, 1, "node mine.js"),
    p(80, 1, "/Applications/Xcode.app/Contents/Developer/Python.app/Contents/MacOS/Python -m http.server")]);
  const by = new Map([10, 11, 21, 31, 41, 42, 50, 51, 52, 53, 60, 80].map((n) => [n, { chat: "closed" }]));
  by.set(32, { chat: "open" }).set(33, { chat: "cleared", claude: 30 });
  assert.deepEqual(leftRunning(procs, by, new Set(["open"]), [61]).map((x) => x.pid), [10, 20, 80]);
  assert.deepEqual(family(procs, 20), [20, 21]);
  assert.equal(said("/opt/x/Python -m http.server 3005 --dir /Users/a/b/site"), "Python -m http.server 3005 --dir site");
  assert.equal(said("node x --api-key=s3cret --token s3cret DB=postgres://me:s3cret@host/db").includes("s3cret"), false);
  assert(!hidden("x TOKEN=s3cret").includes("s3cret"));
});

test("stops a real program a closed chat left behind, with all it started", { skip: process.platform === "win32" && "not on Windows", timeout: 30_000 }, async () => {
  const pids = path.join(sub("left"), "pids");
  const env = { ...process.env, CLAUDE_CODE_SESSION_ID: "00000000-gone", CLAUDE_PID: "" };
  const child = `setInterval(() => {}, 1000)`;
  const code = `const c = require("child_process").spawn(process.execPath, ["-e", ${JSON.stringify(child)}]); require("fs").writeFileSync(${JSON.stringify(pids)}, process.pid + " " + c.pid); setInterval(() => {}, 1000)`;
  // Started by something that ends at once, so that nothing is above it.
  execFileSync(process.execPath, ["-e", `require("child_process").spawn(process.execPath, ["-e", ${JSON.stringify(code)}], { detached: true, stdio: "ignore" }).unref()`], { env });
  const wait = async (f) => { for (let i = 0; i < 100 && !f(); i++) await new Promise((r) => setTimeout(r, 50)); return f(); };
  await wait(() => fs.existsSync(pids) && fs.readFileSync(pids, "utf8").includes(" "));
  const all = fs.readFileSync(pids, "utf8").split(" ").map(Number);
  const on = (n) => { try { return process.kill(n, 0); } catch { return false; } };
  try {
    assert.equal((await startedBy()).get(all[1])?.chat, "00000000-gone");
    const at = { home: sub("left/claude"), user: sub("left/user"), cache: sub("left/cache"), temp: sub("left/temp"), profiles: [], keep: [] };
    const pile = (await find(at)).filter((p) => p.running?.some((r) => r.pid === all[0]));
    assert.deepEqual([pile.length, pile[0].ask, pile[0].running.length], [1, true, 1]);
    const done = await clear(pile, at, async () => {});
    assert.equal(done.stopped, 1);
    assert.equal(await wait(() => !all.some(on)), true);
  } finally {
    for (const n of all) if (on(n)) process.kill(n, "SIGKILL");
  }
});

test("finds the folder of a closed test editor, but not one in use or the person's own", { skip: process.platform === "win32" && "not on Windows" }, async () => {
  const root = sub("editors");
  const old = new Date(Date.now() - 7_200_000);
  const make = (d) => { for (const s of ["User/globalStorage", "logs"]) sub(`editors/tmp/${d}/${s}`); fs.writeFileSync(path.join(root, "tmp", d, "User/settings.json"), "x".repeat(5000)); };
  for (const d of ["lone", "try/user-a", "fresh"]) make(d);
  sub("editors/tmp/work/User");
  const age = (d) => { for (const n of fs.readdirSync(d)) if (fs.statSync(path.join(d, n)).isDirectory()) age(path.join(d, n)); else fs.utimesSync(path.join(d, n), old, old); fs.utimesSync(d, old, old); };
  for (const d of ["lone", "try"]) age(path.join(root, "tmp", d));
  const at = { home: sub("editors/claude"), user: sub("editors/user"), cache: sub("editors/cache"), temp: path.join(root, "tmp", "claude-1"), profiles: [path.join(root, "tmp")], keep: [] };
  const pile = (await find(at)).find((p) => /^Profiles left/.test(p.title));
  assert.deepEqual([pile.trash, pile.items.map((i) => path.relative(path.join(root, "tmp"), i.path)).sort()], [true, ["lone", "try/user-a"]]);
});

test("a window a chat opened leaves a note, and closes when another window asks", async () => {
  const dir = sub("windows");
  const other = new Opened(dir);
  let closed = 0;
  const leave = new Opened(dir).here("shop", () => closed++);
  assert.deepEqual(other.all(), [], "never the window one is in");
  fs.writeFileSync(path.join(dir, `window-${process.ppid}`), "site");
  fs.writeFileSync(path.join(dir, "window-99999999"), "crashed");
  assert.deepEqual(other.all(), [{ pid: process.ppid, name: "site" }]);
  assert(!fs.existsSync(path.join(dir, "window-99999999")));
  other.close(process.pid);
  for (let i = 0; i < 60 && !closed; i++) await new Promise((r) => setTimeout(r, 50));
  assert.equal(closed, 1);
  leave();
  assert.deepEqual(fs.readdirSync(dir), [`window-${process.ppid}`]);
});

test("finds caches, old versions, backups and pictures Claude made, and nothing else", { skip: process.platform === "win32" && "not on Windows" }, async () => {
  const root = sub("wide");
  const [claude, user, cache] = ["claude", "user", "cache"].map((d) => sub(`wide/${d}`));
  const at = { home: claude, user, cache, temp: sub("wide/temp"), profiles: [], keep: [] };
  const old = new Date(Date.now() - 30 * 86_400_000);
  const put = (f, text = "x".repeat(5000)) => (fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }), fs.writeFileSync(path.join(root, f), text), path.join(root, f));
  for (const v of ["2.1.9", "2.1.10", "2.1.11"]) put(`user/.local/share/claude/versions/${v}`);
  sub("wide/user/.local/bin");
  fs.symlinkSync(path.join(user, ".local/share/claude/versions/2.1.10"), path.join(user, ".local/bin/claude"));
  for (const v of ["1.0.0", "1.1.0"]) put(`claude/plugins/cache/shop/tool/${v}/a`);
  put("claude/plugins/installed_plugins.json", JSON.stringify({ plugins: { "tool@shop": [{ installPath: path.join(claude, "plugins/cache/shop/tool/1.1.0") }] } }));
  for (const f of ["Local State", "Default/Cache/a", "Default/Cookies", "Default/Service Worker/a"]) put(`claude/my-browser/${f}`);
  for (const b of ["chromium-99", "chromium-1200", "webkit-7"]) put(`cache/ms-playwright/${b}/a`);
  for (const n of [1, 2, 3]) put(`claude/backups/.claude.json.backup.${n}`);
  put("claude/file-history/gone/a");
  put("claude/file-history/c1/a");
  // Claude made four pictures and a backup copy. One is used by the page, one is committed.
  const shop = sub("wide/user/shop");
  const now = new Date().toISOString();
  const does = (name, input) => JSON.stringify({ type: "assistant", sessionId: "c1", cwd: shop, timestamp: now, message: { role: "assistant", content: [{ type: "tool_use", name, input }] } }) + "\n";
  put("claude/projects/p/c1.jsonl", does("Bash", { command: "shot --out shots/left.png && cp a.css a.css.bak && shot used.png saved.png" }) + does("Read", { file_path: path.join(shop, "mine.png") }) + does("Write", { file_path: path.join(shop, "my film.mp4") }));
  for (const f of ["shots/left.png", "a.css.bak", "used.png", "saved.png", "mine.png", "my film.mp4", "own.png"]) put(`user/shop/${f}`);
  put("user/shop/index.html", "<img src=used.png>");
  const g = (...a) => execFileSync("git", ["-C", shop, "-c", "user.name=a", "-c", "user.email=a@a", ...a]);
  g("init", "-q"), g("add", "saved.png"), g("commit", "-qm", "a");
  // Everything is a month old, apart from when it came into being.
  const age = (d) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => (e.isDirectory() && age(path.join(d, e.name)), e.isSymbolicLink() || fs.utimesSync(path.join(d, e.name), old, old)));
  age(root);
  const born = fs.statSync(path.join(shop, "own.png")).birthtimeMs > Date.now() - 60_000; // some systems do not say
  const piles = await find(at);
  const got = Object.fromEntries(piles.filter((p) => !p.running).map((p) => [p.title, p.items.map((i) => path.relative(root, i.path)).sort()]));
  assert.deepEqual(got, {
    "Caches of test browsers": ["claude/my-browser/Default/Cache"],
    "Old versions of Claude Code and plugins": ["claude/plugins/cache/shop/tool/1.0.0", "user/.local/share/claude/versions/2.1.9"],
    "Old backup copies": ["claude/backups/.claude.json.backup.1", "claude/backups/.claude.json.backup.2", "claude/file-history/gone", ...(born ? ["user/shop/a.css.bak"] : [])],
    "Older test browsers": ["cache/ms-playwright/chromium-99"],
    ...(born && { "Pictures and videos Claude made in shop": ["user/shop/my film.mp4", "user/shop/shots/left.png"] }),
  });
  assert.deepEqual(piles.filter((p) => p.ask && !p.running).map((p) => Boolean(p.trash)), born ? [false, true] : [false], "what only the person can judge is not ticked");
  assert.ok(piles.filter((p) => /picture.*made|backup/i.test(p.title)).every((p) => p.trash), "and can be fetched back");
});

test("cleans up only old things nobody uses, and only what was picked", { skip: process.platform === "win32" && "not on Windows" }, async () => {
  const at = { user: sub("user"), cache: sub("cache"), home, temp: sub("tmp"), profiles: [sub("systmp")], keep: [path.join(home, "tmp", "-p", "kept", "deep")] };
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
    const done = await clear(piles.filter((p) => !p.running), at, async (p) => void trashed.push(path.basename(p)));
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
