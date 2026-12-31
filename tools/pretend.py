"""Makes the pretend chats, leftovers and plugins that the videos show, so nobody's own work is in them.

Used by tools/videos.js: pretend.py <folder> things   (once)
                         pretend.py <folder> chats    (under the editor, runs until it is stopped)"""
import json, os, subprocess, sys, time

root, what = os.path.realpath(sys.argv[1]), sys.argv[2]
home, now = f"{root}/claude", time.time()


def put(path, content, age=0):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "wb") as f:
        f.write(content if isinstance(content, bytes) else content.encode())
    if age:
        while path not in (f"{root}/temp", f"{root}/system-temp", root, home):
            os.utime(path, (now - age, now - age))
            path = os.path.dirname(path)


def things():
    put(f"{root}/shop/index.html", """<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Shop</title>
  <link rel="stylesheet" href="shop.css">
</head>
<body>
  <main class="product">
    <video src="product-film.mp4" controls></video>
    <h1>Enamel kettle</h1>
    <p>Boils in three minutes. Keeps its colour for life.</p>
    <button class="checkout">Go to checkout</button>
  </main>
  <footer>Open Monday to Saturday, 9 to 6</footer>
</body>
</html>
""")
    put(f"{root}/shop/shop.css", ".checkout { background: green; padding: 1rem 2rem; }\n")
    mb, days = lambda n: os.urandom(1 << 20) * n, 12 * 86400
    temp = f"{root}/temp/claude-{os.getuid()}"
    for i, n in enumerate((38, 21, 9)):
        put(f"{temp}/-Users-me-shop/1111111{i}-2222-4333-8444-555555555555/scratchpad/frames.bin", mb(n), days)
    put(f"{temp}/old-film.mov", mb(26), days)
    for kind, n in (("Cache", 64), ("Code Cache", 23)):
        put(f"{home}/test-browser/Default/{kind}/data", mb(n), days)
    put(f"{home}/test-browser/Local State", "{}", days)
    put(f"{root}/system-temp/puppeteer_dev_chrome_profile-Xa81/Default/History", mb(14), days)

    market = f"{root}/market"
    plugins = [
        ("release-notes", "Writes release notes from your commits", "writing"),
        ("page-checker", "Opens every page and reports broken links and missing pictures", "testing"),
        ("plain-words", "Rewrites long text in short, plain sentences", "writing"),
        ("picture-shrinker", "Makes pictures smaller without a visible difference", "media"),
        ("test-writer", "Writes tests for the code you just changed", "testing"),
    ]
    for name, about, _ in plugins:
        at = f"{market}/plugins/{name}"
        put(f"{at}/.claude-plugin/plugin.json", json.dumps({"name": name, "description": about, "version": "1.0.0"}))
        put(f"{at}/skills/{name}/SKILL.md", f"---\nname: {name}\ndescription: {about}\n---\n{about}.\n")
    at = f"{market}/plugins/page-checker"
    put(f"{at}/commands/check-pages.md", "Check every page.\n")
    put(f"{at}/README.md", """## What it does

Give it a web address or a folder of pages. It opens every page it can reach and tells you:

- links that lead nowhere
- pictures that do not load
- pages without a title

## How to use it

Ask Claude to check your pages, or type `/check-pages`:

```
/check-pages http://localhost:3000
```

The report lists each problem with the page it is on, worst first.
""")
    put(f"{market}/.claude-plugin/marketplace.json", json.dumps({"name": "team-tools", "owner": {"name": "Team"}, "plugins": [
        {"name": n, "source": f"./plugins/{n}", "description": a, "category": k} for n, a, k in plugins]}))


def chat(k, name, status, step, jobs, said, ago=200):
    """One chat as Claude Code keeps it: a log, a session file while it is open, and jobs that really run."""
    cwd, sid = "/Users/me/shop", f"{k * 4}0000-1111-4222-8333-444444444444"
    iso = lambda t: time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(t))
    base, tasks = {"cwd": cwd, "sessionId": sid, "entrypoint": "claude-vscode"}, f"{root}/jobs/{sid}/tasks"
    os.makedirs(tasks, exist_ok=True)
    log, script = [{**base, "type": "custom-title", "customTitle": name}], ""

    def says(who, content, when, **more):
        log.append({**base, "type": who, "timestamp": iso(when), "message": {"id": str(len(log)), "role": who, "content": content}, **more})

    for i, text in enumerate(said):
        says("assistant" if i % 2 else "user", [{"type": "text", "text": text}], now - ago)
    for job, title, command in jobs:
        says("assistant", [{"type": "tool_use", "id": f"toolu_{job}", "name": "Bash", "input": {"command": "x", "description": title}}], now - 1)
        says("user", [{"type": "tool_result", "tool_use_id": f"toolu_{job}", "content": "ok"}], now - 1, toolUseResult={"backgroundTaskId": job})
        script += f"({command}) > '{tasks}/{job}.output' 2>&1 &\n"
    if step:
        says("assistant", [{"type": "tool_use", "id": f"toolu_step{k}", "name": "Bash", "input": {"command": "x", "description": step}}], now - ago)
    put(f"{home}/projects/-Users-me-shop/{sid}.jsonl", "".join(json.dumps(x, separators=(",", ":")) + "\n" for x in log))
    if status:
        # An open chat counts only while its program is Claude, so the name has to say so.
        put(f"{root}/jobs/claude-{k}.sh", script + "sleep 200\n")
        p = subprocess.Popen(["bash", f"{root}/jobs/claude-{k}.sh"])
        put(f"{home}/sessions/{k}.json", json.dumps({"pid": p.pid, "sessionId": sid, "name": name, "cwd": cwd, "status": status,
                                                     "startedAt": int(now * 1000) - 9000, "entrypoint": "claude-vscode"}))


def chats():
    frames = 'i=96; while [ $i -lt 200 ]; do i=$((i+1)); echo "frame $i/200"; sleep 1; done'
    chat("a", "Product film", "busy", "Join the clips and check the sound", [("b1", "Render 200 frames", frames), ("b2", "Start the dev server", "python3 -u -m http.server 39471")],
         ["render the product film at full quality", "Rendering it now, 200 frames."])
    chat("c", "Photo library", "idle", "Delete 40 duplicate pictures", [], ["find the pictures we have twice", "I found 40 duplicates."], 70)
    chat("b", "Checkout page", "idle", None, [("b3", "Check every page for broken links", 'sleep 14; echo; echo "[exited with code 0]"')],
         ["make the checkout button green and easier to press", "Done. The checkout button is green now, and tall enough for a thumb."], 8000)
    chat("d", "Opening hours", "idle", None, [], ["add our opening hours to the footer", "The footer shows the opening hours, with holidays marked."], 20000)
    chat("e", "Newsletter", "idle", None, [], ["write the spring newsletter", "Here is a first draft of the newsletter."], 9e4)
    chat("f", "Shipping prices", None, None, [], ["shipping looks wrong at checkout for Norway", "Fixed. The checkout now adds the right shipping price for Norway."], 6e5)
    chat("9", "Card payments", None, None, [], ["can people pay by card yet?", "Yes. Card payments work at checkout, and failed cards get a clear message."], 13e5)
    time.sleep(200)


{"things": things, "chats": chats}[what]()
