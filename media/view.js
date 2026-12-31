const vscode = acquireVsCodeApi();
const $ = (id) => document.getElementById(id);
const [q, now, hits, say] = [$("q"), $("now"), $("hits"), $("say")];

function el(tag, cls, ...inside) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  e.append(...inside);
  return e;
}
function put(node, text = "") {
  if (node.textContent !== text) node.textContent = text;
  node.hidden = !text;
}

/* ---- Chats ---- */

// Pieces are kept between updates, so the bar slides and a button never loses focus.
const kept = new Map();
function keep(key, make) {
  if (!kept.has(key)) kept.set(key, make());
  const n = kept.get(key);
  n.used = true;
  return n;
}
function arrange(parent, children) {
  children.forEach((c, i) => parent.children[i] !== c && parent.insertBefore(c, parent.children[i] ?? null));
  while (parent.children.length > children.length) parent.lastChild.remove();
}

// Which sections are folded away is remembered from one day to the next.
const folded = { idle: true, ...vscode.getState()?.folded };

function section(g) {
  const n = keep(`group/${g.id}`, () => {
    const count = el("span", "count"), inside = el("div", "inside"), body = el("div", "body", inside);
    const head = el("button", "head", $("arrow").content.cloneNode(true), el("span", "cut", g.name), count);
    const root = el("section", "group", head, body);
    const fold = () => {
      root.classList.toggle("folded", Boolean(folded[g.id]));
      head.setAttribute("aria-expanded", String(!folded[g.id]));
    };
    body.id = `in-${g.id}`;
    head.setAttribute("aria-controls", body.id);
    head.onclick = () => {
      folded[g.id] = !folded[g.id];
      vscode.setState({ folded });
      fold();
    };
    fold();
    return { root, count, inside };
  });
  put(n.count, String(g.chats.length));
  arrange(n.inside, g.chats.map(chat));
  return n.root;
}

function chat(c) {
  const n = keep(`chat/${c.id}`, () => ({ root: el("div", "chat") }));
  arrange(n.root, [name(c), ...c.rows.map((r) => row(c, r))]);
  return n.root;
}

/** A chat's name. It is a button only when pressing it can open the chat. */
function name(c) {
  const root = keep(`name/${c.id}/${c.opens}`, () => {
    const root = el(c.opens ? "button" : "div", "name");
    if (c.opens) root.onclick = () => vscode.postMessage({ chat: c.id });
    return { root };
  }).root;
  put(root, c.name);
  root.title = c.name;
  return root;
}

function row(c, r) {
  const n = keep(`${c.id}/${r.id}`, () => {
    const title = el("div", "title"), time = el("div", "time"), log = el("button", "icon", $("log").content.cloneNode(true));
    const fill = el("div", "fill"), bar = el("div", "bar", fill), note = el("span", "note"), end = el("span");
    const under = el("div", "under", note, end);
    bar.setAttribute("role", "progressbar");
    log.title = "Open log";
    log.onclick = () => vscode.postMessage({ open: r.id });
    return { root: el("div", "row", el("div", "line", title, time, log), bar, under), title, time, log, bar, fill, note, end, under };
  });
  n.root.className = `row ${r.tone ?? ""}`;
  put(n.title, r.title);
  n.title.title = r.title;
  put(n.time, r.time);
  n.log.hidden = !r.log;
  n.log.setAttribute("aria-label", `Open log: ${r.title}`);
  n.bar.hidden = r.share === undefined;
  if (r.share !== undefined) {
    n.fill.style.width = `${r.share * 100}%`;
    n.bar.setAttribute("aria-valuenow", Math.floor(r.share * 100));
    n.bar.setAttribute("aria-label", r.title);
  }
  put(n.note, r.note);
  put(n.end, r.end);
  n.under.hidden = !r.note && !r.end;
  return n.root;
}

let screen;
function showChats() {
  if (!screen) return;
  kept.forEach((n) => (n.used = false));
  const parts = screen.groups.map(section);
  arrange(now, parts);
  for (const [k, n] of kept) if (!n.used) kept.delete(k);
  if (!q.value.trim()) put(say, parts.length ? "" : "No Claude chats are open.");
}

/* ---- Search ---- */

let asked = 0;
let picked = 0;
let slow;

function find(fresh) {
  const query = q.value.trim();
  $("clear").hidden = !q.value;
  clearTimeout(slow);
  asked++;
  now.hidden = Boolean(query);
  if (!query) {
    hits.replaceChildren();
    hits.hidden = true;
    q.setAttribute("aria-expanded", "false");
    q.removeAttribute("aria-activedescendant");
    put(say);
    showChats();
    vscode.postMessage({ find: "" });
    return;
  }
  slow = setTimeout(() => put(say, "Searching"), 250);
  vscode.postMessage({ find: query, n: asked, fresh });
}

/** The text with the words that were searched for picked out. */
function marked(text, words) {
  if (!words.length) return [text];
  const any = new RegExp(`(${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "giu");
  return text.split(any).map((t, i) => (i % 2 ? el("mark", "", t) : t));
}

function showHits({ n, list, error }) {
  if (n !== asked) return;
  clearTimeout(slow);
  put(say, error ?? (list.length ? "" : "Nothing found. Try fewer words."));
  hits.replaceChildren(...list.map((h, i) => {
    const cut = el("div", "cut", ...marked(h.title, h.words));
    const root = el("div", "hit", cut, el("div", "said", h.you ? "You: " : "", ...marked(h.text, h.words)), el("div", "where", el("span", "folder", h.folder), el("span", "", h.when)));
    cut.title = h.title;
    root.id = `hit-${i}`;
    root.setAttribute("role", "option");
    root.onclick = () => vscode.postMessage({ chat: h.id });
    return root;
  }));
  hits.hidden = !list.length;
  q.setAttribute("aria-expanded", String(list.length > 0));
  scrollTo(0, 0);
  pick(0);
}

function pick(i) {
  const all = hits.children;
  if (!all.length) return q.removeAttribute("aria-activedescendant");
  picked = Math.max(0, Math.min(all.length - 1, i));
  [...all].forEach((h, k) => h.setAttribute("aria-selected", String(k === picked)));
  q.setAttribute("aria-activedescendant", all[picked].id);
  if (i) all[picked].scrollIntoView({ block: "nearest" });
}

q.addEventListener("input", () => find());
q.addEventListener("focus", () => vscode.postMessage({ warm: true }));
q.addEventListener("keydown", (e) => {
  if (e.isComposing) return;
  if (e.key === "ArrowDown") pick(picked + 1);
  else if (e.key === "ArrowUp") pick(picked - 1);
  else if (e.key === "Enter") hits.children[picked]?.click();
  else if (e.key === "Escape" && q.value) clear();
  else return;
  e.preventDefault();
});
function clear() {
  q.value = "";
  find();
  q.focus();
}
$("clear").onclick = clear;

window.addEventListener("message", ({ data }) => {
  if (data.groups) {
    screen = data;
    showChats();
  } else if (data.list) showHits(data);
  else if (data.query) {
    q.value = data.query;
    find(true);
  } else if (data.focus) {
    if (document.activeElement === q) vscode.postMessage({ warm: true });
    q.focus();
    q.select();
  }
});

vscode.postMessage({ ready: true });
