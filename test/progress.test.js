const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");
const { fromText, fromFiles, Pace, wanted } = require("../out/progress");
const { findJob, stepFrom } = require("../out/transcript");
const { age } = require("../out/system");
const { span } = require("../out/words");

const tmp = () => fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "claude-progress-"));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test("reads a count that is moving", () => {
  assert.deepEqual(fromText("[1/12] a\n[2/12] b\n[3/12] c"), { done: 3, total: 12, unit: "count" });
  assert.equal(fromText("done 4 of 9\ndone 5 of 9").done, 5);
  assert.equal(fromText(" 10%|# | 1/10\r 20%|## | 2/10\r").unit, "count");
  assert.equal(fromText("\x1b[32m10%\x1b[0m\r\x1b[32m45%\x1b[0m").done, 45);
});

test("ignores numbers that are not progress", () => {
  assert.equal(fromText("TEST plant: 0 of 32 leaves still touch something"), undefined);
  assert.equal(fromText("12/31/2026 started\n12/31/2026 still going"), undefined);
  assert.equal(fromText(" GET / 200 in 69ms\n GET / 200 in 199ms"), undefined);
  assert.equal(fromText("9 of 10\n3 of 10"), undefined);
});

test("counts numbered files against the list the command was given", () => {
  const dir = tmp();
  for (const n of [0, 1, 2]) fs.writeFileSync(path.join(dir, `f000${n}.png`), "");
  fs.writeFileSync(path.join(dir, "part.png"), "");
  const p = fromFiles([dir], "render only=0,1,2,3,4,9", Date.now() - 60_000, Date.now());
  assert.equal(p.done, 3);
  assert.equal(p.total, 6);
  assert.equal(fromFiles([dir], "render", Date.now() - 60_000, Date.now()).total, undefined);
  assert.equal(fromFiles([dir], "render", Date.now() + 60_000, Date.now()), undefined, "old files are not this job's work");
  fs.rmSync(dir, { recursive: true });
  assert.equal(wanted("blender --frames 200 -a").total, 200);
});

test("works out time left from the pace it saw", () => {
  const pace = new Pace();
  let p;
  for (let i = 1; i <= 5; i++) p = pace.add("a", { done: i, total: 10, unit: "count" }, i * 1000);
  assert.equal(p.msLeft, 5000);
});

test("finds a job's name in a transcript, and does not search past its start", async () => {
  const dir = tmp();
  const file = path.join(dir, "t.jsonl");
  const at = (m) => new Date(Date.UTC(2026, 0, 1, 0, m)).toISOString();
  const call = { type: "assistant", timestamp: at(10), message: { content: [{ type: "tool_use", id: "toolu_1", name: "Bash", input: { command: "go", description: "Render it" } }] } };
  const result = { type: "user", timestamp: at(10), message: { content: [{ type: "tool_result", tool_use_id: "toolu_1" }] }, toolUseResult: { backgroundTaskId: "b1" } };
  const filler = (m) => JSON.stringify({ type: "user", timestamp: at(m), pad: "x".repeat(3 << 20) });
  fs.writeFileSync(file, [filler(1), JSON.stringify(call), JSON.stringify(result), ...[11, 12, 13, 14, 15, 16].map(filler)].join("\n") + "\n");
  assert.equal((await findJob(file, "b1", Date.parse(at(10)))).title, "Render it");
  assert.equal(await findJob(file, "b1", Date.parse(at(59))), undefined);
  assert.equal(await findJob(file, "nope", 0), undefined);
  fs.rmSync(dir, { recursive: true });
});

test("says what Claude is doing", () => {
  const line = (type, content) => JSON.stringify({ type, timestamp: "2026-01-01T00:00:00Z", message: { content } });
  const edit = line("assistant", [{ type: "tool_use", id: "1", name: "Edit", input: { file_path: "/a/b.ts" } }]);
  assert.equal(stepFrom(edit).text, "Editing b.ts");
  assert.equal(stepFrom(edit + "\n" + line("user", [{ type: "tool_result", tool_use_id: "1" }])).text, "Thinking");
});

test("names the tool that is running when several were called together", () => {
  const line = (type, id, content) => JSON.stringify({ type, timestamp: "2026-01-01T00:00:00Z", message: { id, content } });
  const use = (id, description) => line("assistant", "m1", [{ type: "tool_use", id, name: "Bash", input: { description } }]);
  const calls = [use("1", "Run the tests"), use("2", "List the files")].join("\n");
  assert.equal(stepFrom(calls).text, "Run the tests");
  assert.equal(stepFrom(calls + "\n" + line("user", undefined, [{ type: "tool_result", tool_use_id: "1" }])).text, "List the files");
});

test("reads times", () => {
  assert.equal(age("1-02:03:04"), 93784000);
  assert.equal(age("39:17"), 2357000);
  assert.equal(span(65 * 60_000), "1 h 5 min");
});

test("follows a real background job from start to finish", { timeout: 30_000, skip: process.platform === "win32" && "not on Windows" }, async () => {
  const home = tmp();
  const id = "11111111-2222-3333-4444-555555555555";
  const tasks = path.join(home, id, "tasks");
  for (const d of [tasks, path.join(home, "sessions"), path.join(home, "projects", "p")]) fs.mkdirSync(d, { recursive: true });
  const out = path.join(tasks, "bjob.output");
  const at = new Date().toISOString();
  fs.writeFileSync(path.join(home, "projects", "p", id + ".jsonl"), [
    { type: "assistant", timestamp: at, message: { content: [{ type: "tool_use", id: "toolu_9", name: "Bash", input: { command: "x", description: "Make the clips in the background" } }] } },
    { type: "user", timestamp: at, message: { content: [{ type: "tool_result", tool_use_id: "toolu_9" }] }, toolUseResult: { backgroundTaskId: "bjob" } },
  ].map((l) => JSON.stringify(l)).join("\n") + "\n");
  const fake = path.join(home, "claude.sh");
  fs.writeFileSync(fake, `(for i in 1 2 3 4 5 6; do echo "clip $i/6"; sleep 0.5; done; echo; echo "[exited with code 3]") > "${out}" 2>&1 &\nsleep 20\n`);
  const chat = spawn("bash", [fake], { detached: true });
  fs.writeFileSync(path.join(home, "sessions", "1.json"), JSON.stringify({ pid: chat.pid, sessionId: id, name: "Clips", status: "idle", startedAt: Date.now() }));
  try {
    const { stdout } = await new Promise((ok) => {
      const code = `const {Probe}=require(${JSON.stringify(path.join(__dirname, "../out/probe"))});const p=new Probe();const w=ms=>new Promise(r=>setTimeout(r,ms));
        (async()=>{await w(1200);const a=await p.look();await w(3500);const b=await p.look();console.log(JSON.stringify([a,b]))})()`;
      const child = spawn(process.execPath, ["-e", code], { env: { ...process.env, CLAUDE_CONFIG_DIR: home } });
      let stdout = "";
      child.stdout.on("data", (d) => (stdout += d));
      child.on("close", () => ok({ stdout }));
    });
    const [during, after] = JSON.parse(stdout).map((s) => s.sessions[0].jobs[0]);
    assert.equal(during.title, "Make the clips");
    assert.equal(during.progress.total, 6);
    assert.ok(during.progress.done >= 2 && during.progress.done < 6);
    assert.equal(after.ended.result, "failed");
  } finally {
    process.kill(-chat.pid);
    await wait(50);
    fs.rmSync(home, { recursive: true });
  }
});

test("follows a job on a system that does not show its programs", { timeout: 20_000 }, async () => {
  const home = tmp();
  const was = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = home;
  const system = require("../out/system");
  const seen = system.processes;
  system.processes = async () => undefined;
  try {
    for (const d of ["sessions", "projects/p", "tasks"]) fs.mkdirSync(path.join(home, d), { recursive: true });
    const out = path.join(home, "tasks", "bwin.output");
    const at = new Date().toISOString();
    fs.writeFileSync(path.join(home, "projects/p/s1.jsonl"), [
      { type: "assistant", timestamp: at, message: { content: [{ type: "tool_use", id: "toolu_7", name: "Bash", input: { command: "x", description: "Make the clips" } }] } },
      { type: "user", timestamp: at, message: { content: [{ type: "tool_result", tool_use_id: "toolu_7", content: `Command running in background with ID: bwin. Output is being written to: ${out}. You will be told` }] }, toolUseResult: { backgroundTaskId: "bwin" } },
    ].map((l) => JSON.stringify(l)).join("\n") + "\n");
    fs.writeFileSync(path.join(home, "sessions", "1.json"), JSON.stringify({ pid: process.pid, sessionId: "s1", name: "Clips", cwd: home, status: "idle", entrypoint: "claude-vscode", startedAt: Date.now() - 1000 }));
    fs.writeFileSync(out, "clip 1/6\nclip 2/6\n");
    const probe = new (require("../out/probe").Probe)(() => [home]);
    const [during] = (await probe.look()).sessions;
    assert.deepEqual([during.own, during.jobs[0].title, during.jobs[0].progress.done], [true, "Make the clips", 2]);
    fs.appendFileSync(out, "\n[exited with code 0]\n");
    assert.equal((await probe.look()).sessions[0].jobs[0].ended.result, "done");
    fs.rmSync(path.join(home, "sessions", "1.json"));
    assert.deepEqual((await probe.look()).sessions, []);
  } finally {
    system.processes = seen;
    if (was === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = was;
    fs.rmSync(home, { recursive: true, force: true });
  }
});
