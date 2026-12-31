const vscode = acquireVsCodeApi();
const main = document.getElementById("main");
const nodes = new Map();

function el(tag, cls) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  return e;
}
function put(node, text) {
  if (node.textContent !== text) node.textContent = text;
}
// Rows are kept between updates so the bar slides and an "Open log" button never loses focus.
function kept(key, make) {
  if (!nodes.has(key)) nodes.set(key, make());
  nodes.get(key).used = true;
  return nodes.get(key);
}
function arrange(parent, children) {
  children.forEach((c, i) => parent.children[i] !== c && parent.insertBefore(c, parent.children[i] ?? null));
  while (parent.children.length > children.length) parent.lastChild.remove();
}

function row(group, r) {
  const n = kept(`${group.id}/${r.id}`, () => {
    const root = el("div", "row"), title = el("div", "title"), bar = el("div", "bar"), fill = el("div", "fill");
    const facts = el("div", "facts"), first = el("span", "first"), second = el("span"), open = el("button");
    bar.setAttribute("role", "progressbar");
    bar.append(fill);
    open.textContent = "Log";
    open.title = "Open log";
    facts.append(first, second, open);
    root.append(title, bar, facts);
    return { root, title, bar, fill, first, second, open };
  });
  n.root.className = `row ${r.tone ?? ""}`;
  put(n.title, r.title);
  n.bar.hidden = r.share === undefined;
  if (r.share !== undefined) {
    const pct = Math.floor(r.share * 100);
    n.fill.style.width = `${r.share * 100}%`;
    n.bar.setAttribute("aria-valuenow", pct);
    n.bar.setAttribute("aria-label", r.title);
  }
  put(n.first, r.first);
  put(n.second, r.second);
  n.open.hidden = !r.log;
  n.open.setAttribute("aria-label", `Open log: ${r.title}`);
  n.open.onclick = () => vscode.postMessage({ open: r.id });
  return n.root;
}

window.addEventListener("message", ({ data }) => {
  nodes.forEach((n) => (n.used = false));
  const parts = data.groups.map((g) => {
    const n = kept(g.id, () => {
      const root = el("section"), name = el("h2"), list = el("div");
      root.append(name, list);
      return { root, name, list };
    });
    put(n.name, g.name);
    arrange(n.list, g.rows.map((r) => row(g, r)));
    return n.root;
  });
  if (data.quiet.length || !parts.length) {
    const n = kept("quiet", () => {
      const root = el("section", "quiet"), name = el("h2"), list = el("div");
      root.append(name, list);
      return { root, name, list };
    });
    put(n.name, data.quiet.length ? "Nothing running" : "No Claude chats are open");
    arrange(n.list, data.quiet.map((q, i) => {
      const p = kept(`quiet/${i}`, () => ({ root: el("p") })).root;
      put(p, q);
      return p;
    }));
    parts.push(n.root);
  }
  arrange(main, parts);
  for (const [k, n] of nodes) if (!n.used) nodes.delete(k);
});
vscode.postMessage({ ready: true });
