// What the scripts that make the lists share: asking GitHub, slowly, and keeping what they saw.
const { execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

let token;
let more; // how many more questions GitHub answers this hour
/** Asks GitHub's API, and waits as long as GitHub says when that was too often. */
async function ask(where, body) {
  token ??= process.env.GITHUB_TOKEN || execFileSync("gh", ["auth", "token"], { encoding: "utf8" }).trim();
  for (let turn = 1; turn < 6; turn++) {
    const r = await fetch(`https://api.github.com/${where}`, { method: body ? "POST" : "GET", body: body && JSON.stringify(body), signal: AbortSignal.timeout(40_000),
      headers: { authorization: `Bearer ${token}`, "user-agent": "nightly-list", accept: "application/vnd.github+json" } }).catch(() => undefined);
    if (!body && r) more = Number(r.headers.get("x-ratelimit-remaining"));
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

const load = (f) => (fs.existsSync(f) ? JSON.parse(zlib.gunzipSync(fs.readFileSync(f))) : undefined);
const save = (f, what) => (fs.mkdirSync(path.dirname(f), { recursive: true }), fs.writeFileSync(f, zlib.gzipSync(JSON.stringify(what), { level: 9 })));

module.exports = { ask, each, left: () => more, load, save, wait };
