const vscode = acquireVsCodeApi();
const $ = (id) => document.getElementById(id);
const [q, now, hits, shelf, say] = [$("q"), $("now"), $("hits"), $("shelf"), $("say")];
const tabs = [...document.querySelectorAll("[data-tab]")];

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

/** A part of the panel that folds, drawn like the editor's own. */
function section(g) {
  return keep(`group/${g.id}`, () => {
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
    return { root, count, inside, stays: ["added", "yours", "shared", "mine", "registry"].includes(g.id) };
  });
}

function group(g) {
  const n = section(g);
  put(n.count, String(g.chats.length));
  arrange(n.inside, g.chats.map(chat));
  return n.root;
}

function chat(c) {
  const n = keep(`chat/${c.id}`, () => ({ root: el("div"), work: el("div", "work") }));
  n.root.className = `chat ${c.rows.length ? "card" : "plain"}`;
  arrange(n.work, c.rows.map((r) => row(c, r)));
  arrange(n.root, c.rows.length ? [name(c), n.work] : [name(c)]);
  return n.root;
}

/** A chat's name. It is a button only when pressing it can open the chat. */
function name(c) {
  const root = keep(`name/${c.id}/${c.opens}/${Boolean(c.when)}`, () => {
    const root = el(c.opens ? "button" : "div", "name");
    if (c.opens) root.onclick = () => vscode.postMessage({ chat: c.id });
    return { root };
  }).root;
  if (c.when) {
    if (!root.children.length) root.append(el("span", "cut"), el("span", "when"));
    put(root.children[0], c.name);
    put(root.children[1], c.when);
  } else put(root, c.name);
  root.title = c.folder ? `${c.name}\n${c.folder}` : c.name;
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
  const parts = screen.groups.map(group);
  arrange(now, parts);
  for (const [k, n] of kept) if (!n.used && !n.stays) kept.delete(k);
  if (tab === "chats" && !q.value.trim()) put(say, parts.length ? "" : "No Claude chats are open.");
}

/* ---- Tabs and the search box ---- */

let tab = "chats";
const typed = { chats: "", skills: "", servers: "" };
const ASK = { chats: "Search your chats", skills: "Search skills and plugins", servers: "Search MCP servers" };
let asked = 0;
let picked = 0;
let slow;

/** What the arrow keys move through: everything found that is not folded away. */
const found = () => [...(tab === "chats" ? hits : shelf).querySelectorAll(".hit")].filter((h) => !h.closest(".folded"));

function open(to) {
  tab = to;
  for (const t of tabs) {
    t.setAttribute("aria-selected", String(t.dataset.tab === tab));
    t.tabIndex = t.dataset.tab === tab ? 0 : -1;
  }
  q.value = typed[tab];
  q.placeholder = ASK[tab];
  q.setAttribute("aria-label", ASK[tab]);
  q.setAttribute("aria-controls", tab === "chats" ? "hits" : "shelf");
  find(true);
}
for (const t of tabs) {
  t.onclick = () => open(t.dataset.tab);
  t.onkeydown = (e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    const next = tabs[(tabs.indexOf(t) + (e.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length];
    open(next.dataset.tab);
    next.focus();
  };
}

function find(fresh, every) {
  const query = q.value.trim();
  typed[tab] = q.value;
  $("clear").hidden = !q.value;
  clearTimeout(slow);
  asked++;
  now.hidden = tab !== "chats" || Boolean(query);
  hits.hidden = true;
  shelf.hidden = tab === "chats" || shelf.dataset.of !== tab;
  vscode.postMessage({ typed, tab, find: query, n: asked, fresh, every });
  if (tab === "chats" && !query) {
    hits.replaceChildren();
    q.setAttribute("aria-expanded", "false");
    q.removeAttribute("aria-activedescendant");
    put(say);
    showChats();
    return;
  }
  if (tab === "chats") hits.hidden = !hits.children.length;
  put(say);
  slow = setTimeout(() => put(say, tab === "chats" || every ? "Searching" : "Getting the list"), 400);
}

/** The text with the words that were searched for picked out. */
function marked(text, words) {
  if (!words.length) return [text];
  const any = new RegExp(`(${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "giu");
  return text.split(any).map((t, i) => (i % 2 ? el("mark", "", t) : t));
}

/** Something found. One that has only a name is a plain line, any other a card. */
function hit(id, act, ...inside) {
  const root = el("div", `hit ${inside.length > 1 ? "card" : "plain"}`, ...inside);
  root.id = id;
  root.setAttribute("role", "option");
  root.onclick = () => {
    pick(found().indexOf(root));
    act();
  };
  return root;
}

function showHits({ list, error }) {
  put(say, error ?? (list.length ? "" : "Nothing found. Try fewer words."));
  hits.replaceChildren(...list.map((h, i) => {
    const cut = el("div", "cut", ...marked(h.title, h.words));
    cut.title = h.title;
    return hit(`hit-${i}`, () => vscode.postMessage({ chat: h.id }), cut, el("div", "said", h.you ? "You: " : "", ...marked(h.text, h.words)), el("div", "where", el("span", "folder", h.folder), el("span", "", h.when)));
  }));
  hits.hidden = !list.length;
}

function showShelf({ groups }) {
  const words = q.value.trim().split(/\s+/).filter(Boolean);
  put(say, groups.length ? "" : "Nothing found. Try fewer words.");
  shelf.replaceChildren(...groups.map((g) => {
    const s = section(g);
    s.inside.replaceChildren(
      ...g.items.map((i) => {
        const cut = el("div", "cut", ...marked(i.name, words));
        cut.title = i.name;
        return hit(`skill-${i.id}`, () => vscode.postMessage({ skill: i.id }), cut, ...(i.about ? [el("div", "said", ...marked(i.about, words))] : []), ...(i.by ? [el("div", "where", el("span", "folder", i.by))] : []));
      }),
      ...(g.note ? [el("p", "more", g.note)] : []),
      ...(g.every ? [hit("every", () => find(false, true), el("div", "every", g.every))] : []),
    );
    put(s.count, g.count.toLocaleString());
    return s.root;
  }));
  shelf.dataset.of = groups.length ? tab : "";
  shelf.hidden = !groups.length;
}

function answer(data) {
  if (data.n !== asked) return;
  clearTimeout(slow);
  if (data.shelf) showShelf(data.shelf);
  else showHits(data);
  q.setAttribute("aria-expanded", String(found().length > 0));
  scrollTo(0, 0);
  // Nothing is picked before anything is typed: the list is then just there to look through.
  if (q.value.trim()) pick(0);
}

function pick(i) {
  const all = found();
  for (const h of document.querySelectorAll('.hit[aria-selected="true"]')) h.setAttribute("aria-selected", "false");
  if (!all.length) return q.removeAttribute("aria-activedescendant");
  picked = Math.max(0, Math.min(all.length - 1, i));
  all[picked].setAttribute("aria-selected", "true");
  q.setAttribute("aria-activedescendant", all[picked].id);
  if (i) all[picked].scrollIntoView({ block: "nearest" });
}
const isPicked = () => found()[picked]?.getAttribute("aria-selected") === "true";

q.addEventListener("input", () => find());
q.addEventListener("focus", () => vscode.postMessage({ warm: true }));
q.addEventListener("keydown", (e) => {
  if (e.isComposing) return;
  if (e.key === "ArrowDown") pick(isPicked() ? picked + 1 : 0);
  else if (e.key === "ArrowUp") pick(picked - 1);
  else if (e.key === "Enter") isPicked() && found()[picked].click();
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
  } else if (data.n) answer(data);
  else if (data.again) tab !== "chats" && find();
  else if (data.typed) {
    Object.assign(typed, data.typed);
    open(data.tab);
  } else if (data.focus) {
    if (tab !== data.focus) open(data.focus);
    if (document.activeElement === q) vscode.postMessage({ warm: true });
    q.focus();
    q.select();
  }
});

vscode.postMessage({ ready: true });
