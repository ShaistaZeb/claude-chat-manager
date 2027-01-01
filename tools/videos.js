// Records the videos in docs/ from the real extension, with pretend chats (tools/pretend.py).
// Run: npm run build && node tools/videos.js [watch restart search clean skills servers]
// Needs macOS or Linux, VS Code, Claude Code, python3 and ffmpeg.
const { spawn, execFileSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const here = path.join(__dirname, "..");
const root = fs.mkdtempSync(path.join(fs.realpathSync("/tmp"), "videos-"));
const at = (...p) => path.join(root, ...p);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const mac = "/Applications/Visual Studio Code.app/Contents/MacOS";
const editor = process.env.VSCODE || (fs.existsSync(mac) ? path.join(mac, fs.readdirSync(mac)[0]) : "/usr/share/code/code");
const local = path.join(os.homedir(), ".local/bin/claude");
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE|ELECTRON_RUN|VSCODE)/.test(k)));
Object.assign(env, { CLAUDE_CONFIG_DIR: at("claude"), CLAUDE_CODE_TMPDIR: at("temp"), TMPDIR: at("system-temp") });
const SIZE = [980, 640];
const TITLE = 33; // the title bar, which names the test window

const settings = {
  "window.dialogStyle": "custom", "window.commandCenter": false, "workbench.startupEditor": "none", "workbench.welcomePage.experimentalOnboarding": false,
  "workbench.secondarySideBar.defaultVisibility": "hidden", "workbench.layoutControl.enabled": false, "workbench.colorTheme": "Dark Modern",
  "chat.disableAIFeatures": true, "security.workspace.trust.enabled": false, "telemetry.telemetryLevel": "off", "update.mode": "none",
  "breadcrumbs.enabled": false, "editor.minimap.enabled": false, "git.enabled": false, "extensions.ignoreRecommendations": true, "claudeChats.sound": "off",
};

/** Talks to one page of the editor through its debugging port. */
async function connect(url) {
  const ws = new WebSocket(url);
  await new Promise((r) => (ws.onopen = r));
  const calls = new Map();
  const heard = [];
  let n = 0;
  ws.onmessage = (e) => {
    const d = JSON.parse(e.data);
    if (d.id) calls.get(d.id)?.(d);
    else heard.forEach((f) => f(d));
  };
  const send = (method, params = {}) => new Promise((r) => (calls.set(++n, r), ws.send(JSON.stringify({ id: n, method, params }))));
  const run = async (expression) => (await send("Runtime.evaluate", { expression, returnByValue: true })).result?.result?.value;
  return { send, run, heard };
}

/** An editor window with a pointer that can be seen. */
class Window {
  constructor(name, port) {
    Object.assign(this, { name, port, mouse: [520, 330] });
  }

  async start() {
    const user = at(`user-${this.name}`);
    fs.mkdirSync(path.join(user, "User"), { recursive: true });
    fs.writeFileSync(path.join(user, "User/settings.json"), JSON.stringify(settings));
    this.app = spawn(editor, [`--user-data-dir=${user}`, `--extensions-dir=${at("none")}`, `--extensionDevelopmentPath=${here}`, `--extensionDevelopmentPath=${at("helper")}`,
      `--remote-debugging-port=${this.port}`, "--new-window", at("shop"), at("shop/index.html")], { env, stdio: "ignore" });
    let page;
    while (!page) {
      await wait(300);
      page = (await this.pages()).find((p) => p.type === "page" && /workbench/.test(p.url));
    }
    this.page = await connect(page.webSocketDebuggerUrl);
    await this.until(`!!document.querySelector(".activitybar .action-item")`);
    await wait(2500);
    await this.page.run(`resizeTo(${SIZE})`);
    await this.page.run(`(() => {
      const s = document.createElementNS("http://www.w3.org/2000/svg", "svg"), p = document.createElementNS(s.namespaceURI, "path");
      s.id = "pointer";
      s.setAttribute("viewBox", "0 0 16 20");
      Object.assign(s.style, { position: "fixed", left: 0, top: 0, width: "17px", height: "21px", zIndex: 999999, pointerEvents: "none", overflow: "visible", transform: "translate(520px,330px)" });
      p.setAttribute("d", "M1 1v15l4-3.6 2.6 5.9 2.7-1.2-2.6-5.7h5.3z");
      p.setAttribute("fill", "#fff"); p.setAttribute("stroke", "#111"); p.setAttribute("stroke-width", "1.2");
      s.append(p); document.body.append(s);
    })()`);
    this.page.heard.push((d) => this.frame(d));
    await wait(700);
  }

  stop() {
    this.app?.kill();
  }

  pages = async () => (await fetch(`http://127.0.0.1:${this.port}/json`).then((r) => r.json(), () => []));
  async until(expression, ms = 15_000) {
    for (const end = Date.now() + ms; Date.now() < end; await wait(150)) if (await this.page.run(expression)) return true;
    throw new Error(`${this.name}: waited in vain for ${expression}`);
  }

  /* The panel is a page inside the page. */
  async panel() {
    for (const p of await this.pages()) if (/^vscode-webview/.test(p.url) && /claude-chat-manager/.test(p.url)) {
      const c = await connect(p.webSocketDebuggerUrl);
      if (await c.run(`!!document.getElementById("active-frame")?.contentDocument.getElementById("tabs")`)) return c;
    }
    throw new Error(`${this.name}: the panel is not open`);
  }
  async inPanel(selector, x = 0.5) {
    const box = await (await this.panel()).run(`(() => { const r = document.getElementById("active-frame").contentDocument.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect(); return r && [r.x + r.width * ${x}, r.y + r.height / 2]; })()`);
    if (!box) throw new Error(`${this.name}: nothing in the panel at ${selector}`);
    const [l, t] = await this.page.run(`(() => { const side = document.querySelector(".part.sidebar").getBoundingClientRect(); const r = [...document.querySelectorAll("iframe.webview")].map((e) => e.getBoundingClientRect()).find((r) => r.width && r.x < side.right); return [r.x, r.y]; })()`);
    return this.go(l + box[0], t + box[1]);
  }
  /* The page about a skill or server, beside the panel. */
  async inEditor(selector) {
    const [l, t] = await this.page.run(`(() => { const side = document.querySelector(".part.sidebar").getBoundingClientRect(); const r = [...document.querySelectorAll("iframe.webview")].map((e) => e.getBoundingClientRect()).find((r) => r.width && r.x >= side.right); return [r.x, r.y]; })()`);
    for (const p of await this.pages()) if (/^vscode-webview/.test(p.url)) {
      const box = await (await connect(p.webSocketDebuggerUrl)).run(`(() => { const r = document.getElementById("active-frame")?.contentDocument.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect(); return r && [r.x + r.width / 2, r.y + r.height / 2]; })()`);
      if (box) return this.go(l + box[0], t + box[1]);
    }
    throw new Error(`${this.name}: nothing in the editor at ${selector}`);
  }
  async on(selector, text) {
    const box = await this.page.run(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => e.offsetWidth && (${JSON.stringify(text ?? "")} === "" || (e.innerText || e.ariaLabel || "").trim().startsWith(${JSON.stringify(text ?? "")}))); const r = e?.getBoundingClientRect(); return r && [r.x + r.width / 2, r.y + r.height / 2]; })()`);
    if (!box) throw new Error(`${this.name}: nothing at ${selector} ${text ?? ""}`);
    return this.go(...box);
  }

  async go(x, y) {
    const [fx, fy] = this.mouse;
    for (let i = 1; i <= 18; i++) {
      const t = (i / 18) ** 2 * (3 - (2 * i) / 18);
      const p = [fx + (x - fx) * t, fy + (y - fy) * t];
      await this.page.run(`document.getElementById("pointer").style.transform = "translate(${p[0]}px,${p[1]}px)"`);
      if (i % 3 === 0) await this.page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: p[0], y: p[1] });
      await wait(22);
    }
    this.mouse = [x, y];
    await wait(250);
    return this;
  }
  async click() {
    const [x, y] = this.mouse;
    await this.page.run(`(() => { const o = document.createElement("div"); Object.assign(o.style, { position: "fixed", left: "${x - 14}px", top: "${y - 14}px", width: "28px", height: "28px", borderRadius: "50%", background: "#ffffff55", zIndex: 999998, pointerEvents: "none" }); document.body.append(o); o.animate([{ transform: "scale(.3)" }, { transform: "scale(1.2)", opacity: 0 }], 420).onfinish = () => o.remove(); })()`);
    for (const type of ["mousePressed", "mouseReleased"]) await this.page.send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
    await wait(350);
  }
  async press(key, code, to = this.page) {
    for (const type of ["keyDown", "keyUp"]) await to.send("Input.dispatchKeyEvent", { type, key, code: key, windowsVirtualKeyCode: code });
  }
  async type(text, to = this.page, ms = 95) {
    for (const c of text) await to.send("Input.insertText", { text: c }), await wait(ms);
  }
  async palette() {
    const open = `!!document.activeElement?.closest(".quick-input-widget")`;
    for (let i = 0; i < 6; i++) {
      await this.press("F1", 112);
      await wait(700);
      if (await this.page.run(open)) return;
    }
    throw new Error(`${this.name}: the command box did not open`);
  }
  async command(name) {
    await this.palette();
    await this.type(name, this.page, 5);
    await wait(700);
    await this.press("Enter", 13);
    await wait(1000);
  }

  /* Recording: a frame is kept each time the picture changes. */
  frame({ method, params }) {
    if (method !== "Page.screencastFrame") return;
    void this.page.send("Page.screencastFrameAck", { sessionId: params.sessionId });
    this.film?.push([params.metadata.timestamp, params.data]);
  }
  async record(name, act) {
    const first = await this.page.send("Page.captureScreenshot", { format: "png" });
    this.film = [[Date.now() / 1000, first.result.data]];
    await this.page.send("Page.startScreencast", { format: "png", maxWidth: SIZE[0] * 2, maxHeight: SIZE[1] * 2, everyNthFrame: 2 });
    await wait(500);
    await act();
    await this.page.send("Page.stopScreencast");
    const film = this.film.sort((a, b) => a[0] - b[0]);
    this.film = undefined;
    const dir = at("film", name);
    fs.mkdirSync(dir, { recursive: true });
    const end = Date.now() / 1000;
    const files = film.map(([t, data], i) => {
      const f = path.join(dir, `${i}.png`);
      fs.writeFileSync(f, Buffer.from(data, "base64"));
      return `file '${f}'\nduration ${Math.max(0.01, (film[i + 1]?.[0] ?? end) - t).toFixed(3)}\n`;
    });
    fs.writeFileSync(path.join(dir, "list.txt"), `ffconcat version 1.0\n${files.join("")}file '${path.join(dir, `${film.length - 1}.png`)}'\n`);
    const look = `crop=iw:ih*${(SIZE[1] - TITLE) / SIZE[1]}:0:ih*${TITLE / SIZE[1]},fps=10,scale=1100:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128:stats_mode=full[p];[b][p]paletteuse=dither=none:diff_mode=rectangle`;
    execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", path.join(dir, "list.txt"), "-vf", look, path.join(here, "docs", `${name}.gif`)]);
    console.log(name, `${(end - film[0][0]).toFixed(0)} s, ${Math.round(fs.statSync(path.join(here, "docs", `${name}.gif`)).size / 1024)} KB`);
  }
}

const BAR = ".statusbar-item[id*=claudeChats]";
const DIALOG = ".monaco-dialog-box .monaco-button";
const ICON = ".activitybar .action-label[aria-label^='Claude Chats']";
const NOTE = `!!document.querySelector(".notification-list-item-message")`;
/** The photo chat starts waiting for a yes. */
function ask() {
  const f = at("claude/sessions/c.json");
  fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f)), status: "waiting", waitingFor: "permission prompt" }));
}

const scenes = {
  async watch(w) {
    await wait(6500);
    await w.record("watch", async () => {
      await wait(2600), ask(), await wait(2200);
      await w.on(BAR), await wait(700), await w.click(), await wait(3000);
      await w.inPanel("[aria-controls=in-idle]", 0.3), await w.click(), await wait(1500);
      await w.inPanel("#in-running .row .icon:not([hidden])"), await wait(400), await w.click(), await wait(2200);
    });
  },
  async restart(w) {
    await wait(6500);
    await w.on(BAR), await w.click(), await wait(1500);
    await w.record("restart", async () => {
      await w.palette(), await wait(300), await w.type("Reload Window"), await wait(900), await w.press("Enter", 13);
      await w.until(`!!document.querySelector(".monaco-dialog-box")`), await wait(2600);
      await w.on(DIALOG, "Cancel"), await wait(600), await w.click(), await wait(1800);
    });
  },
  async search(w) {
    await w.record("search", async () => {
      await w.on(ICON), await w.click(), await wait(900);
      await w.inPanel("#q", 0.4), await w.click();
      const p = await w.panel();
      await w.type("chekcout", p, 120), await wait(1500), await w.press("ArrowDown", 40, p), await wait(2200);
    });
  },
  async clean(w) {
    await w.on(ICON), await w.click(), await wait(1500);
    await w.record("clean", async () => {
      await w.on(".sidebar .action-label", "Clean Up"), await w.click();
      await w.until(`!!document.querySelector(".quick-input-list .monaco-list-row")`), await wait(2200);
      const row = await w.page.run(`[...document.querySelectorAll(".quick-input-list .monaco-list-row")].findIndex((r) => /^\\s*Profiles left/.test(r.innerText))`);
      await w.on(`.quick-input-list .monaco-list-row:nth-child(${row + 1}) .monaco-checkbox, .quick-input-list .monaco-list-row:nth-child(${row + 1}) input`), await w.click(), await wait(900);
      await w.on(".quick-input-action .monaco-button"), await w.click();
      await w.until(`!!document.querySelector(".monaco-dialog-box")`), await wait(1500);
      // Only what pretend.py made may be deleted.
      const text = await w.page.run(`document.querySelector(".monaco-dialog-box").innerText`);
      const piles = text.split("\n").filter((l) => /: \d+ items?,/.test(l)).join("|");
      if (piles !== "Work folders of closed chats: 3 items, 68 MB|Claude's old temp files: 1 item, 26 MB|Caches of test browsers: 2 items, 87 MB") throw new Error(`not only the pretend files: ${piles}`);
      await w.on(DIALOG, "Clean Up"), await wait(400), await w.click(), await w.until(NOTE), await wait(3000);
    });
  },
  async skills(w) {
    await w.on(ICON), await w.click(), await wait(1500);
    await w.record("skills", async () => {
      await w.inPanel("[data-tab=skills]"), await w.click(), await wait(2500);
      await w.inPanel("#q", 0.4), await w.click();
      await w.type("frontend design", await w.panel(), 70), await wait(900);
      await w.inPanel("#in-shared .hit", 0.4), await w.click(), await wait(4200);
      await w.inPanel("#q", 0.4), await w.click(), await (await w.panel()).run(`document.getElementById("active-frame").contentDocument.getElementById("q").select()`);
      await w.type("broken links", await w.panel(), 90), await wait(1200);
      await w.inPanel("#in-yours .hit", 0.4), await w.click(), await wait(2200);
      await w.inEditor("button.change"), await wait(500), await w.click(), await w.until(NOTE), await wait(3000);
    });
  },
  async servers(w) {
    fs.writeFileSync(at("claude/.claude.json"), JSON.stringify({ ...JSON.parse(fs.readFileSync(at("claude/.claude.json"), "utf8")), mcpServers: { playwright: { command: "npx", args: ["-y", "@playwright/mcp"] } } }));
    await w.on(ICON), await w.click(), await wait(1500);
    await w.record("servers", async () => {
      await w.inPanel("[data-tab=servers]"), await w.click(), await wait(2500);
      await w.inPanel("#q", 0.4), await w.click();
      await w.type("notion", await w.panel(), 90), await wait(1300);
      await w.inPanel("#in-registry .hit", 0.4), await w.click(), await wait(3500);
      await w.inEditor("button.change"), await wait(500), await w.click();
      await w.until(`!!document.querySelector(".monaco-dialog-box")`), await wait(3800);
      // Nothing is added: a chat of Claude's own may be what runs this script.
      await w.on(DIALOG, "Cancel"), await w.click(), await wait(1200);
    });
  },
};

(async () => {
  const wanted = process.argv.slice(2);
  execFileSync("python3", [path.join(__dirname, "pretend.py"), root, "things"]);
  fs.mkdirSync(at("home/.local/bin"), { recursive: true });
  if (fs.existsSync(local)) fs.symlinkSync(fs.realpathSync(local), at("home/.local/bin/claude"));
  execFileSync(fs.existsSync(local) ? local : "claude", ["plugin", "marketplace", "add", at("market")], { env, stdio: "ignore" });
  // The extension gets a whole home of its own, so that nothing here can see or touch the real one.
  // Nor may what this computer's own chats left running be in the picture.
  // The pretend chats have to run under the editor, or it would not call them its own.
  fs.mkdirSync(at("helper"));
  fs.writeFileSync(at("helper/package.json"), JSON.stringify({ name: "helper", publisher: "demo", version: "0.0.1", engines: { vscode: "^1.90.0" }, activationEvents: ["onStartupFinished"], main: "./main.js" }));
  fs.writeFileSync(at("helper/main.js"), `process.env.HOME = ${JSON.stringify(at("home"))}; const cp = require("child_process"), real = cp.execFile; cp.execFile = (c, a, ...more) => (a?.[0] === "-xwwE" ? real("/usr/bin/true", [], more.at(-1)) : real(c, a, ...more)); let p; exports.activate = () => { p = require("child_process").spawn("python3", ${JSON.stringify([path.join(__dirname, "pretend.py"), root, "chats"])}, { stdio: "ignore", detached: true }); require("fs").writeFileSync(${JSON.stringify(at("pid"))}, String(p.pid)); };`);
  let failed = false;
  for (const [i, name] of Object.keys(scenes).entries()) {
    if (wanted.length && !wanted.includes(name)) continue;
    const w = new Window(name, 9500 + i);
    try {
      await w.start();
      await scenes[name](w);
    } catch (e) {
      failed = true;
      console.error(`${name}: ${e.message}`);
    } finally {
      w.stop();
      try {
        process.kill(-Number(fs.readFileSync(at("pid"), "utf8")));
      } catch {
        // already gone
      }
      for (const d of ["claude/sessions", "claude/projects", "jobs"]) fs.rmSync(at(d), { recursive: true, force: true });
      await wait(1000);
    }
  }
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  process.exit(failed ? 1 : 0);
})();
