# Working on Chat Manager for Claude Code

    npm install
    npm test
    npm run look       # print what the panel would show now
    npm run package    # make chat-manager.vsix

What reads what:

- `src/system.ts` holds everything that differs between macOS (`ps`, `lsof`), Linux (`/proc`) and Windows (neither, so jobs come from the chat's own log).
- `src/probe.ts` puts the picture together from `~/.claude/sessions`, the transcripts and the running programs.
- `src/cleanup.ts` decides what is safe to remove. Any new rule needs a test for what it must leave alone.
- `src/opened.ts` finds programs and editor windows a chat left open, from the mark Claude Code puts on all it starts.
- `src/made.ts` finds pictures and videos Claude made, from the times its commands ran.
- `src/daily.ts` reads a list that comes with the extension, and fetches a newer one once a day.
- `src/skills.ts` holds the list of skills, and gets a skill's text from GitHub.
- `src/servers.ts` holds the list of MCP servers, and turns what the registry says about one into what Claude Code is told. Whatever is new there needs a test for what must not be shown or run.
- Files that import `vscode` hold no logic worth testing: `extension`, `guard`, `loader`, `panel`, `page`, `dialogs`, `find`, `shelf`.

Made by script, so change the script and not the file (the first needs `fonttools` and `brotli`):

    python3 tools/make-font.py      # media/loader.woff
    python3 tools/make-sounds.py    # media/*.wav
    node tools/skills.js           # media/skills.json.gz
    node tools/servers.js          # media/servers.json.gz

The last two ask GitHub's own API, slowly, and sign in with `GITHUB_TOKEN` or `gh`. What they saw is kept in `list/`, so the next run asks only about what changed. The servers come from the Official MCP Registry, which holds over a hundred thousand: only those with stars on their own code, or of companies others mention by name, are listed. A skill without an open licence is listed by name only: keep it that way.

`.github/workflows/list.yml` runs both every night and puts the result on the branch `list`, and each editor fetches them once a day. This works when `repository` is set in `package.json` and the branch exists. Make the branch once from your own `list/` folder, because the first run asks more than GitHub allows a workflow in an hour. Without it, the lists that came with the extension is used.

`media/icon.png` is `tools/store-icon.svg` at 256 by 256.

The videos in `docs/` show made-up chats. `npm run build && node tools/videos.js` records them again, or only the ones you name. They play in the guide (`Claude Chats: How to Use It`). An extension's own page can only load them from a public address, so `npm run package` leaves them out of the packaged README until `repository` is set in `package.json`.
