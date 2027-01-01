const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { atRisk, Notes, offer, carryOn } = require("../out/restart");
const { Library, Recent, search, near } = require("../out/search");

const { serves } = require("../out/probe");

const home = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "claude-chats-"));
test.after(() => fs.rmSync(home, { recursive: true, force: true }));
const job = (o) => ({ id: "j1", title: "Render", started: 1000, pid: 50, log: "", output: path.join(home, "none"), progress: { done: 12, total: 40, unit: "count" }, ...o });
const chat = (o) => ({ id: "c1", name: "Room", pid: 40, cwd: "/w", own: true, busy: false, jobs: [], helpers: [], ...o });
const snap = (...sessions) => ({ now: 10_000, sessions });
const procs = (...list) => new Map(list.map(([pid, started, command]) => [pid, { pid, ppid: 1, started, command }]));

test("warns about jobs and busy chats in this window, not servers or finished work", () => {
  const s = snap(chat({ jobs: [job(), job({ id: "j2", port: 3000, progress: undefined }), job({ id: "j3", ended: { at: 1, result: "done" } })] }), chat({ own: false, busy: true, name: "Other" }));
  assert.deepEqual(atRisk(s, false), ["Render: 12 of 40"]);
  assert.deepEqual(atRisk(s, true), ["Render: 12 of 40", "Other: Claude is working"]);
  assert.deepEqual(atRisk(snap(chat()), true), []);
});

test("offers a job again only when its chat was closed under it", async () => {
  const dir = path.join(home, "notes");
  const go = async (j, list, folders = ["/w"], now = 20_000) => {
    fs.rmSync(dir, { recursive: true, force: true });
    const n = new Notes(dir);
    n.write(snap(chat({ jobs: [j] })));
    return (await n.cutOff(async () => list && procs(...list), folders, now)).map((x) => x.at);
  };
  const done = path.join(home, "done.output");
  fs.writeFileSync(done, "40/40\n\n[exited with code 0]\n");
  assert.deepEqual(await go(job(), []), ["12 of 40"], "job and chat both gone");
  const further = path.join(home, "further.output");
  fs.writeFileSync(further, "17/40\n18/40\n");
  assert.deepEqual(await go(job({ output: further }), []), ["18 of 40"], "the log knows better than the note");
  assert.deepEqual(await go(job(), [[50, 1000, "bash x"], [40, 0, "claude"]]), [], "still running");
  assert.deepEqual(await go(job(), [[50, 900_000, "other"]]), ["12 of 40"], "its number was used again by something else");
  assert.deepEqual(await go(job(), [[40, 0, "/x/claude"]]), [], "stopped on purpose, the chat is still open");
  assert.deepEqual(await go(job({ output: done }), []), [], "it had finished");
  assert.deepEqual(await go(job(), undefined), ["12 of 40"], "no list of programs, and nothing has the chat's number");
  assert.deepEqual(await go(job(), [], ["/other"]), [], "belongs to another window");
  assert.equal(fs.readdirSync(dir).length, 1, "and is left for that window");
  assert.deepEqual(await go(job(), [], ["/w"], 10 * 86_400_000), [], "too old to matter");
});

test("only one window offers a job", async () => {
  const dir = path.join(home, "race");
  const [a, b] = [new Notes(dir), new Notes(dir)];
  a.write(snap(chat({ jobs: [job()] })));
  assert.deepEqual([(await a.cutOff(async () => new Map(), ["/w"], 20_000)).length, (await b.cutOff(async () => new Map(), ["/w"], 20_000)).length], [1, 0]);
});

test("forgets a job that ended while its chat stayed open", async () => {
  const dir = path.join(home, "ended");
  const n = new Notes(dir);
  n.write(snap(chat({ jobs: [job()] })));
  assert.equal(fs.readdirSync(dir).length, 1);
  n.write(snap(chat({ jobs: [job({ ended: { at: 1, result: "stopped" } })] })));
  assert.equal(fs.readdirSync(dir).length, 0);
});

test("says plainly what was cut off", () => {
  const n = { title: "Render", at: "12 of 40", chatName: "Room" };
  assert.equal(offer([n]), '"Render" was cut off at 12 of 40.');
  assert.equal(offer([n, { ...n, title: "Server", at: undefined }]), '2 jobs were cut off in "Room": Render (12 of 40), Server.');
  assert.match(carryOn([n]), /- Render \(was at 12 of 40\)\nPlease carry on from where it stopped/);
});

test("finds chats by what was said, with typos, and reads only what is new", async () => {
  const root = path.join(home, "projects");
  fs.mkdirSync(path.join(root, "p"), { recursive: true });
  const say = (role, text, o = {}) => JSON.stringify({ type: role, cwd: "/Users/a/shop", timestamp: "2026-01-02T00:00:00Z", message: { role, content: [{ type: "text", text }] }, ...o }) + "\n";
  const file = (n) => path.join(root, "p", n + ".jsonl");
  fs.writeFileSync(file("a"), say("user", "make the checkout button green <system-reminder>secret pancake</system-reminder>") + JSON.stringify({ type: "ai-title", aiTitle: "Shop page" }) + "\n" + say("assistant", "The **checkout** button is green now"));
  fs.writeFileSync(file("b"), say("user", "why is the kettle slow") + JSON.stringify({ type: "user", message: { role: "user", content: [{ type: "tool_result", content: "checkout" }] } }) + "\n");
  fs.writeFileSync(file("c"), say("user", "checkout from a script", { entrypoint: "sdk-cli" }));
  fs.writeFileSync(file("d"), say("user", "checkout in temp", { cwd: "/private/tmp/x" }));
  fs.writeFileSync(file("e"), say("user", "checkout by a robot", { cwd: "/Users/a/.robot/runs/1/repo" }));
  fs.writeFileSync(file("f"), say("user", "tidy my dotfiles", { cwd: "/Users/a/.config/nvim" }));
  fs.writeFileSync(file("g"), say("user", "fix the server", { cwd: "/var/www/site" }));
  fs.writeFileSync(file("h"), say("user", "work in a worktree", { cwd: "/Users/a/shop/.claude/worktrees/one/src" }));
  const lib = new Library(root);
  assert.equal(await lib.refresh(), 5);
  const ids = (q) => search(lib.all(), q).map((h) => h.id);
  assert.deepEqual(ids("checkout green"), ["a"]);
  assert.deepEqual(ids("chekcout"), ["a"], "typo");
  assert.deepEqual(ids("checkout kettle"), [], "every word has to be there");
  assert.deepEqual(ids("pancake"), [], "hidden notes are not things people said");
  assert.deepEqual(ids("shop"), ["a"], "titles count");
  assert.deepEqual([ids("dotfiles"), ids("server"), ids("worktree")], [["f"], ["g"], ["h"]], "real work in unusual places");
  assert.equal(search(lib.all(), "kettle")[0].title, "why is the kettle slow");
  const line = say("user", "now add a tea timer");
  fs.appendFileSync(file("b"), line.slice(0, 40));
  await lib.refresh();
  assert.deepEqual(ids("timer"), [], "half a line waits");
  fs.appendFileSync(file("b"), line.slice(40));
  await lib.refresh();
  assert.deepEqual(ids("timer"), ["b"]);
  assert.deepEqual([near("kettle", "ketlte"), near("kettle", "kettles"), near("kettle", "kitten")], [true, true, false]);
});

test("tells a server from a test run that starts one", () => {
  const at = (tree, ports) => serves(1, (p) => tree[p] ?? [], (p) => ports[p]);
  assert.equal(at({ 1: [2], 2: [3], 3: [4] }, { 3: 3000 }), 3000);
  assert.equal(at({ 1: [2, 3] }, { 2: 5173, 3: 8000 }), 5173, "two servers side by side");
  assert.equal(at({ 1: [2, 3] }, { 2: 3100 }), undefined, "a server and a browser");
  assert.equal(at({ 1: [2] }, {}), undefined);
});

test("a refresh right behind a search does not empty its answer, a newer search does", async () => {
  const { Worker } = require("worker_threads");
  const root = path.join(home, "asked");
  fs.mkdirSync(path.join(root, "p"), { recursive: true });
  const said = { type: "user", cwd: "/w/shop", timestamp: "2026-01-01T00:00:00Z", message: { role: "user", content: "make the checkout green" } };
  fs.writeFileSync(path.join(root, "p", "a.jsonl"), JSON.stringify(said) + "\n");
  const w = new Worker(path.join(__dirname, "../out/searchWorker.js"), { workerData: root });
  const got = {};
  const all = new Promise((ok) => w.on("message", (m) => (got[m.n] = m.hits) && Object.keys(got).length === 4 && ok()));
  [{ query: "chekcout", refresh: true }, { refresh: true }].forEach((m, i) => w.postMessage({ ...m, n: i + 1 }));
  while (!got[2]) await new Promise((r) => setTimeout(r, 10));
  // The first one looks at the files again, which gives the second time to arrive on a slow computer too.
  [{ query: "ch", refresh: true }, { query: "check" }].forEach((m, i) => w.postMessage({ ...m, n: i + 3 }));
  await all;
  await w.terminate();
  assert.deepEqual(got[1].map((h) => [h.id, h.words]), [["a", ["checkout"]]], "and the word that was meant is picked out");
  assert.deepEqual([got[3].length, got[4].length], [0, 1]);
});

test("sorts chats into sections, and leaves out the empty ones", () => {
  const { screen } = require("../out/words");
  const done = { ended: { at: 1000, result: "done" }, progress: undefined };
  const all = [chat({ id: "idle" }), chat({ id: "over", jobs: [job(done)] }), chat({ id: "both", jobs: [job(done), job({ id: "j2" })] }), chat({ id: "busy", busy: true }), chat({ id: "asks", busy: true, waiting: "permission prompt" })];
  const { groups } = screen(snap(...all));
  assert.deepEqual(groups.map((g) => [g.name, g.chats.map((c) => c.id)]), [["Needs you", ["asks"]], ["Running", ["both", "busy"]], ["Finished", ["over"]], ["Idle", ["idle"]]]);
  assert.deepEqual([groups[2].chats[0].rows[0].time, groups[2].chats[0].rows[0].note], ["just now", undefined], "the section already says finished");
  assert.deepEqual(screen(snap(chat())).groups.map((g) => g.id), ["idle"]);
  const [, recent] = screen({ now: 7_200_000, sessions: [chat()] }, [{ id: "old", title: "Old one", cwd: "/Users/a/shop", last: 0 }]).groups;
  assert.deepEqual([recent.name, recent.chats], ["Recent", [{ id: "old", name: "Old one", opens: true, rows: [], when: "2 hours ago", folder: "shop" }]]);
});

test("recent chats are the ones closed last, named from the ends of their files, without the errands of scripts", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "recent-"));
  const at = (n) => new Date(Date.UTC(2027, 0, n)).toISOString();
  const put = (id, day, { cwd = "/Users/a/shop", titles = [], fill = 0, ...more } = {}, touched = day) => {
    const says = (type, text, d) => ({ type, cwd, timestamp: at(d), message: { role: type, content: text }, ...more });
    const lines = [says("user", `first words of ${id}`, 1), ...Array.from({ length: fill }, () => ({ type: "user", message: { role: "user", content: [{ type: "tool_result", content: "x".repeat(900) }] } })), ...titles.map((t) => ({ type: "ai-title", aiTitle: t })), says("assistant", "Done", day)];
    fs.mkdirSync(path.join(root, "p"), { recursive: true });
    fs.writeFileSync(path.join(root, "p", `${id}.jsonl`), lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
    fs.utimesSync(path.join(root, "p", `${id}.jsonl`), new Date(at(touched)), new Date(at(touched)));
  };
  try {
    put("open", 9);
    put("big", 8, { titles: ["Old name", "New name"], fill: 60 });
    put("copied", 2, {}, 20); // a copy from another computer has a new date but old words
    put("plain", 5);
    put("script", 7, { entrypoint: "sdk-cli" });
    put("temp", 7, { cwd: "/tmp/x" });
    fs.writeFileSync(path.join(root, "p", "broken.jsonl"), "{not json\n");
    fs.writeFileSync(path.join(root, "p", "empty.jsonl"), "");
    const names = async (r) => (await r.look(new Set(["open"]))).map((c) => c.title);
    assert.deepEqual(await names(new Recent(root, 20, 4 << 10)), ["New name", "first words of plain", "first words of copied"]);
    const two = new Recent(root, 2, 4 << 10);
    assert.deepEqual(await names(two), ["New name", "first words of plain"]);
    put("plain", 10);
    assert.deepEqual(await names(two), ["first words of plain", "New name"], "a chat used again moves up");
    assert.deepEqual(await new Recent(path.join(root, "nowhere")).look(new Set()), []);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
