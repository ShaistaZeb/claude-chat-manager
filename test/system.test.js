const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { procfs, procfsOpen, lsofOpen, samePath, useHome, claudeHome, homeEnv } = require("../out/system");
const { Ledger } = require("../out/transcript");
const { saysPort } = require("../out/probe");

const home = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "claude-chats-"));
test.after(() => fs.rmSync(home, { recursive: true, force: true }));
const put = (f, text) => {
  fs.mkdirSync(path.dirname(path.join(home, f)), { recursive: true });
  fs.writeFileSync(path.join(home, f), text);
  return path.join(home, f);
};

test("reads programs, logs and ports the Linux way", { skip: process.platform === "win32" && "not on Windows" }, () => {
  const log = put("job.log", "1/2");
  const read = put("read.log", "");
  put("proc/stat", "cpu 1 2\nbtime 1000\n");
  put("proc/42/stat", `42 (odd ) name) S 7 ${"0 ".repeat(17)}250 0 0`);
  put("proc/42/cmdline", "claude\0--flag\0");
  put("proc/net/tcp", "  sl  local_address rem_address st\n   0: 0100007F:0BB8 00000000:0000 0A 0:0 00:0 0 1000 0 777 1\n   1: 0100007F:0BB9 00000000:0000 01 0:0 00:0 0 1000 0 778 1\n");
  fs.mkdirSync(path.join(home, "proc/42/fd"));
  for (const [fd, to, flags] of [["1", log, "0100001"], ["5", read, "0100000"], ["6", "socket:[777]", "02"], ["7", "pipe:[3]", "01"]]) {
    fs.symlinkSync(to, path.join(home, "proc/42/fd", fd));
    put(`proc/42/fdinfo/${fd}`, `pos:\t0\nflags:\t${flags}\n`);
  }
  const root = path.join(home, "proc");
  assert.deepEqual([...procfs(root).values()], [{ pid: 42, ppid: 7, started: 1_002_500, command: "claude --flag" }]);
  const open = procfsOpen([42, 43], root);
  assert.deepEqual([[...open.get(42).logs], open.get(42).port, open.get(43).logs.size], [[log], 3000, 0]);
  assert.equal(procfs(path.join(home, "none")), undefined);
});

test("reads logs and ports the Mac way", () => {
  const open = lsofOpen("p9\nf1\naw\ntREG\nn/a/x\nf3\nau\ntREG\nn/a/000003.log\nf4\nar\ntREG\nn/a/in.log\nf5\nau\ntIPv4\nnlocalhost:5173\nTST=LISTEN\n");
  assert.deepEqual([[...open.get(9).logs], open.get(9).port], [["/a/x"], 5173]);
});

test("follows jobs from the chat's own log where programs cannot be seen", async () => {
  const at = (m) => new Date(Date.UTC(2026, 0, 1, 0, m)).toISOString();
  const began = (id, m) => JSON.stringify({ type: "user", timestamp: at(m), message: { content: [{ type: "tool_result", content: `Command running in background with ID: ${id}. Output is being written to: C:\\tmp\\tasks\\${id}.output. You will be told` }] }, toolUseResult: { backgroundTaskId: id } }) + "\n";
  const file = put("chat.jsonl", began("old", 1) + began("a", 10) + began("b", 11));
  const ledger = new Ledger();
  const ids = async () => (await ledger.running(file, Date.parse(at(5)))).map((j) => j.id);
  assert.deepEqual(await ids(), ["a", "b"], "not one from before the chat was opened again");
  assert.equal((await ledger.running(file, 0))[1].output, "C:\\tmp\\tasks\\a.output");
  const end = JSON.stringify({ type: "queue-operation", content: "<task-notification>\n<task-id>a</task-id>\n<status>completed</status>" }) + "\n";
  fs.appendFileSync(file, end.slice(0, 30));
  assert.deepEqual(await ids(), ["a", "b"], "half a line waits");
  fs.appendFileSync(file, end.slice(30));
  assert.deepEqual(await ids(), ["b"]);
  fs.appendFileSync(file, JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "TaskStop", input: { task_id: "b" } }] } }) + "\n" + began("c", 12));
  assert.deepEqual(await ids(), ["c"]);
  assert.deepEqual([saysPort("Local: http://localhost:5173/"), saysPort("12/40")], [5173, undefined]);
});

test("knows a folder by any of its names, and Claude's folder when it was moved", { skip: process.platform === "win32" && "not on Windows" }, () => {
  fs.mkdirSync(path.join(home, "real"));
  fs.symlinkSync(path.join(home, "real"), path.join(home, "alias"));
  assert.deepEqual([samePath(path.join(home, "real"), path.join(home, "alias")), samePath(home, ""), samePath("/a/b/", "/a/b")], [true, false, true]);
  assert.deepEqual(homeEnv(), {});
  useHome("~/else");
  assert.deepEqual([claudeHome(), homeEnv()], [path.join(os.homedir(), "else"), { CLAUDE_CONFIG_DIR: path.join(os.homedir(), "else") }]);
  useHome(undefined);
});
