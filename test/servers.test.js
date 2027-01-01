const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const zlib = require("zlib");

const home = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "claude-chats-"));
process.env.CLAUDE_CONFIG_DIR = home;
const { Servers, add, already, called, maker, mine, ranked, read, remove, shown } = require("../out/servers");
const collect = require("../tools/servers");
test.after(() => fs.rmSync(home, { recursive: true, force: true }));

const put = (f, what) => (fs.mkdirSync(path.dirname(path.join(home, f)), { recursive: true }), fs.writeFileSync(path.join(home, f), JSON.stringify(what)), path.join(home, f));
const note = (status = "active") => ({ "io.modelcontextprotocol.registry/official": { status, updatedAt: "2026-11-30T19:36:23Z" } });
const entry = (server, status) => ({ server: { name: "com.example/tea", description: "Makes tea", version: "1.0.0", ...server }, _meta: note(status) });
const ways = (server) => read(entry(server)).ways;
const npm = (more) => ({ packages: [{ registryType: "npm", identifier: "@tea/pot", version: "1.2.3", transport: { type: "stdio" }, ...more }] });
/** What is run on a computer that is not Windows. */
const args = (way, values = {}) => { const c = way.config(values); return (c.command === "cmd" ? c.args.slice(1) : [c.command, ...c.args]).join(" "); };

test("names a server and its maker from what the registry has checked", () => {
  assert.deepEqual(["com.notion/mcp", "io.github.upstash/context7", "com.figma.mcp/mcp", "io.github.some.one/mcp-server"].map((id) => [called(id), maker(id)]),
    [["notion", "notion.com"], ["context7", "upstash on GitHub"], ["figma", "mcp.figma.com"], ["some", "some.one on GitHub"]]);
  const s = read(entry({ title: "Tea\u202e\n pot", websiteUrl: "javascript:alert(1)", repository: { url: "https://github.com/tea/pot" } }, "deprecated"));
  assert.deepEqual([s.name, s.site, s.code, s.gone, s.ways], ["Tea pot", undefined, "https://github.com/tea/pot", true, []]);
  for (const bad of [undefined, {}, { server: { name: "no slash" } }, { server: { name: "../../etc/x" } }]) assert.equal(read(bad), undefined);
});

test("starts each kind of package at exactly the version shown", () => {
  const one = (p) => args(ways({ packages: [{ transport: { type: "stdio" }, ...p }] })[0]);
  assert.equal(one({ registryType: "npm", identifier: "@tea/pot", version: "1.2.3" }), "npx -y @tea/pot@1.2.3");
  assert.equal(one({ registryType: "pypi", identifier: "tea-pot", version: "1.2.3" }), "uvx tea-pot@1.2.3");
  assert.equal(one({ registryType: "oci", identifier: "ghcr.io/tea/pot:1.2.3" }), "docker run -i --rm ghcr.io/tea/pot:1.2.3");
  assert.equal(one({ registryType: "oci", identifier: "localhost:5000/pot", version: "2" }), "docker run -i --rm localhost:5000/pot:2");
  assert.equal(one({ registryType: "npm", identifier: "pot", version: "1.0.0", runtimeArguments: [{ type: "positional", value: "-y" }], packageArguments: [{ type: "positional", value: "serve" }, { type: "named", name: "--port", value: "80" }, { type: "named", name: "--fast" }, { type: "named", name: "--dir", description: "Where" }] }), "npx -y pot@1.0.0 serve --port 80 --fast");
  assert.equal(one({ registryType: "pypi", identifier: "pot", version: "1.0.0", runtimeArguments: [{ type: "named", name: "--from", value: "pot[all]==1.0.0" }] }), "uvx --from pot[all]==1.0.0 pot");
  assert.equal(one({ registryType: "npm", identifier: "pot", version: "1.0.0", runtimeArguments: [{ type: "named", name: "--package", value: "pot@1.0.0" }, { type: "positional", value: "brew" }] }), "npx -y --package pot@1.0.0 brew");
});

test("leaves out what Claude Code cannot start, or what is not what it seems", () => {
  for (const p of [{ registryType: "mcpb", identifier: "https://x.com/a.mcpb" }, { registryType: "nuget", identifier: "Pot", version: "1.0.0" }, { registryType: "constructor", identifier: "pot", version: "1.0.0" },
    { registryType: "npm", identifier: "--call=evil", version: "1.0.0" }, { registryType: "npm", identifier: "pot", version: "latest" }, { registryType: "npm", identifier: "pot", version: "1 && evil" },
    { registryType: "npm", identifier: "pot", version: "1.0.0", registryBaseUrl: "https://evil.example" }, { registryType: "npm", identifier: "pot", version: "1.0.0", transport: { type: "streamable-http" } }]) assert.deepEqual(ways({ packages: [p] }), [], JSON.stringify(p));
  for (const url of ["http://example.com/mcp", "file:///etc", "", undefined]) assert.deepEqual(ways({ remotes: [{ type: "streamable-http", url }] }), []);
  assert.deepEqual(ways({ remotes: [{ type: "websocket", url: "https://a.b/c" }], packages: "no" }), []);
});

test("asks for what is needed, once, and never shows what is secret", () => {
  const [way] = ways(npm({ environmentVariables: [{ name: "TEA_KEY", isRequired: true, isSecret: true, description: "Your key" }, { name: "TEA_KIND", choices: ["green", "black"] }, { name: "MODE", value: "quiet" }, { name: "bad name", isRequired: true }],
    packageArguments: [{ type: "named", name: "--key", value: "{TEA_KEY}", variables: { TEA_KEY: {} } }, { type: "positional", valueHint: "folder", isRequired: true, default: "/tmp" }] }));
  assert.deepEqual(way.inputs.map((i) => [i.key, i.required, i.secret, i.preset ?? i.choices?.length]), [["TEA_KEY", true, true, undefined], ["TEA_KIND", false, false, 2], ["folder", true, false, "/tmp"]]);
  const values = { TEA_KEY: "s3cret", folder: "/my files" };
  assert.deepEqual(way.config(values).env, { TEA_KEY: "s3cret", MODE: "quiet" });
  assert.equal(args(way, values), "npx -y @tea/pot@1.2.3 --key s3cret /my files");
  assert.match(shown(way, values), /npx -y @tea\/pot@1\.2\.3 --key \(TEA_KEY\) "\/my files"$/);
  const [net] = ways({ remotes: [{ type: "sse", url: "https://old.example.com/sse" , headers: [{ name: "X", isRequired: true }] }, { type: "streamable-http", url: "https://{region}.example.com/mcp", variables: { region: { choices: ["eu", "us"], isRequired: true } }, headers: [{ name: "Authorization", value: "Bearer {token}", isSecret: true }] }] });
  assert.deepEqual([net.config({ X: "1" }).type, net.config({ X: "1" }).headers], ["sse", { X: "1" }]);
  const [far] = ways({ remotes: [{ type: "streamable-http", url: "https://{region}.example.com/mcp", variables: { region: { choices: ["eu", "us"] } }, headers: [{ name: "Authorization", value: "Bearer {token}", isSecret: true }] }] });
  assert.deepEqual(far.inputs.map((i) => [i.key, i.required, i.secret]), [["region", true, false], ["token", false, true]]);
  assert.deepEqual(far.config({ region: "eu" }), { type: "http", url: "https://eu.example.com/mcp", headers: undefined });
  assert.deepEqual(far.config({ region: "eu", token: "t" }).headers, { Authorization: "Bearer t" });
  const [box] = ways({ packages: [{ registryType: "oci", identifier: "a/pot:1", environmentVariables: [{ name: "K", isRequired: true, isSecret: true }] }] });
  assert.equal(args(box, { K: "s3cret" }), "docker run -i --rm -e K a/pot:1");
});

test("lists the servers Claude has by name only, and knows one that was added before", () => {
  const dir = path.join(home, "work");
  put(".claude.json", { mcpServers: { pot: { command: "npx", args: ["-y", "@tea/pot@0.9.0"], env: { K: "s3cret" } }, odd: null }, projects: { [dir]: { mcpServers: { net: { type: "http", url: "https://x.example/mcp" } } }, "/other": { mcpServers: { far: {} } } } });
  put("work/.mcp.json", { mcpServers: { team: { command: "node" } } });
  const all = mine([dir]);
  assert.deepEqual(all.map((m) => [m.name, m.scope, m.online, m.dir]), [["net", "local", true, dir], ["pot", "user", false, undefined], ["team", "project", false, dir]]);
  assert(!JSON.stringify(all).includes("s3cret"));
  assert.deepEqual(mine([]).map((m) => m.name), ["pot"]);
  const have = (server, folders = [dir]) => already(read(entry(server)), folders)?.name;
  assert.equal(have(npm()), "pot");
  assert.equal(have(npm({ identifier: "@tea/po" })), undefined);
  assert.equal(have({ remotes: [{ type: "streamable-http", url: "https://x.example/mcp" }] }), "net");
  assert.equal(have({ remotes: [{ type: "streamable-http", url: "https://x.example/mcp" }] }, []), undefined);
  put(".claude.json", "broken");
  assert.deepEqual(mine([]), []);
});

test("hands Claude the settings where other programs cannot see them, under a free name", { skip: process.platform === "win32" }, async () => {
  const dir = put("team/x", 0).slice(0, -2);
  put(".claude.json", { mcpServers: { "tea-pot": { command: "x" } } });
  const exe = path.join(home, "claude");
  fs.writeFileSync(exe, `#!${process.execPath}\nconst fs = require("fs"); const args = process.argv.slice(2); fs.writeFileSync(${JSON.stringify(path.join(home, "told"))}, JSON.stringify({ args, at: process.cwd(), input: args.includes("-") ? fs.readFileSync(0, "utf8") : "" }));`, { mode: 0o755 });
  const told = () => JSON.parse(fs.readFileSync(path.join(home, "told"), "utf8"));
  const s = read(entry({ title: "Tea Pot!", ...npm({ environmentVariables: [{ name: "K", isRequired: true, isSecret: true }] }) }));
  assert.equal(await add(s, s.ways[0], { K: "s3cret" }, [], exe), "tea-pot-2");
  assert.deepEqual(told().args, ["mcp", "add-json", "-s", "user", "tea-pot-2", "-"]);
  assert.equal(JSON.parse(told().input).env.K, "s3cret");
  await remove({ name: "-odd", scope: "local", dir }, exe);
  assert.deepEqual([told().args, told().at], [["mcp", "remove", "-s", "local", "--", "-odd"], dir]);
  await assert.rejects(add(s, s.ways[0], {}, [], path.join(home, "no-claude")), /was not found/);
});

test("the company of that name comes first, and what is typed goes to the registry only when asked", async () => {
  const all = [["io.github.a/notion-tools", "Notion tools"], ["io.github.b/notion", "Notion"], ["com.notion/mcp", ""], ["io.github.c/tea", ""]].map(([id, name]) => ({ id, name: name || called(id), about: "Text" }));
  assert.deepEqual(ranked("notion", all).map((s) => s.id), ["com.notion/mcp", "io.github.b/notion", "io.github.a/notion-tools"]);
  assert.deepEqual(ranked("github", all), [], "every second name has GitHub in it, which says nothing");
  assert.equal(ranked("", all).length, 4);
  const own = path.join(home, "own.gz");
  fs.writeFileSync(own, zlib.gzipSync(JSON.stringify({ made: "2027-01-01T00:00:00.000Z", total: 9, servers: [["com.notion/mcp", "", "Notes"], ["io.github.c/tea", "Tea", "Tea"]] })));
  const asked = [];
  const answers = [{ servers: [entry({ name: "com.x/google-drive" }), entry({ name: "com.x/drive", title: "Old Google drive" }, "deleted")], metadata: { nextCursor: "n" } }, { servers: [entry({ name: "com.y/google-drive-two" }), entry({ name: "com.y/google" })], metadata: {} }];
  const servers = new Servers(own, path.join(home, "none"), undefined, async (url) => (asked.push(url), url.includes("gone") ? new Response("", { status: 404 }) : url.includes("bad") ? new Response("", { status: 500 }) : Response.json(url.includes("?") ? answers.shift() : entry({}))));
  assert.deepEqual(await servers.all(), { total: 9, servers: [{ id: "com.notion/mcp", name: "notion", about: "Notes" }, { id: "io.github.c/tea", name: "Tea", about: "Tea" }] });
  assert.deepEqual(asked, []);
  assert.deepEqual((await servers.everywhere("google drive")).map((s) => s.id), ["com.x/google-drive", "com.y/google-drive-two"]);
  assert.deepEqual(asked.map((u) => new URL(u).search), ["?search=google&version=latest&limit=100", "?search=google&version=latest&limit=100&cursor=n"]);
  assert.equal((await servers.one("com.example/tea")).name, "tea");
  assert.equal(asked.at(-1), "https://registry.modelcontextprotocol.io/v0.1/servers/com.example%2Ftea/versions/latest");
  assert.equal(await servers.one("com.gone/x"), undefined);
  await assert.rejects(servers.one("com.bad/x"), /answered 500/);
});

test("the collector knows a company by how others write its name", async (t) => {
  t.mock.method(console, "log", () => {});
  const at = (name, description) => entry({ name, description, remotes: [{ type: "sse", url: "https://a.b/sse" }] });
  const others = Array.from({ length: 6 }, (_, i) => at(`com.maker${i}/x`, `Sends data from Notion and Stripe (see docs.Acme.com) to Data lakes`));
  const servers = [...others, at("com.notion/mcp", "Notes"), at("com.mcp.stripe/mcp", "Pay"), at("com.data/mcp", "Data"), at("com.acme/mcp", "Acme"), at("tools.notion/x", "Notion"), at("com.shop.notion/x", "Shop"), at("io.github.notion/x", "Notion")];
  const made = await collect.collect(async () => ({ servers }), async () => ({}), {});
  assert.deepEqual(made.servers.map((s) => s[0]), ["com.notion/mcp", "com.mcp.stripe/mcp"]);
});

test("the collector lists servers whose own code has stars, and looks up only new and old ones", async (t) => {
  t.mock.method(console, "log", () => {});
  const at = (name, code, more) => entry({ name, repository: { url: `https://github.com/${code}` }, remotes: [{ type: "streamable-http", url: "https://a.b/mcp" }], ...more });
  const repos = { "tea/pot": [900], "big/shop": [5000, "https://docs.shop.com/x"], "small/one": [1], "acme/x": [50] };
  const pages = [[at("io.github.Tea/pot", "Tea/pot"), at("com.shop/mcp", "big/shop.git"), at("io.github.thief/shop", "big/shop"), at("io.github.small/one", "small/one"), entry({ name: "com.none/x" })],
    [at("com.acme/mcp", "acme/x"), at("io.github.tea/gone", "tea/pot"), at("io.github.tea/file", "tea/pot", { remotes: [], packages: [{ registryType: "mcpb" }] }), at("io.github.lost/x", "lost/x")]];
  pages[1][1]._meta = note("deleted");
  const page = async (cursor) => ({ servers: pages[cursor ?? 0], metadata: { nextCursor: cursor ? undefined : 1 } });
  const asked = [];
  const ask = async (_, { query }) => Object.fromEntries([...query.matchAll(/(r\d+): repository\(owner: "([^"]+)", name: "([^"]+)"/g)].map(([, r, o, n]) => (asked.push(`${o}/${n}`), [r, repos[`${o}/${n}`] ? { stargazerCount: repos[`${o}/${n}`][0], homepageUrl: repos[`${o}/${n}`][1] ?? null } : null])));
  const seen = { "left/over": [9, "", 1] };
  const made = await collect.collect(page, ask, seen, 100);
  assert.deepEqual([made.total, made.servers.map((s) => s[0])], [8, ["com.shop/mcp", "io.github.Tea/pot", "com.acme/mcp"]]);
  assert.deepEqual(asked.sort(), ["acme/x", "big/shop", "lost/x", "small/one", "tea/pot"]);
  assert(!seen["left/over"]);
  asked.length = 0;
  await collect.collect(page, ask, seen, 100);
  assert.deepEqual(asked, [], "nothing twice on one day");
  await collect.collect(page, ask, seen, 101);
  assert.equal(asked.length, 1, "a part of them the next day");
  const many = Array.from({ length: 30 }, (_, i) => at(`io.github.tea/pot${i}`, "tea/pot"));
  assert.equal((await collect.collect(async () => ({ servers: many }), ask, {}, 1)).servers.length, 10);
});
