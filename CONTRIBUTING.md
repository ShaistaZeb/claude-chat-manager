# Working on Chat Manager for Claude Code

    npm install
    npm test
    npm run look       # print what the panel would show now
    npm run package    # make chat-manager.vsix

What reads what:

- `src/system.ts` holds everything that differs between macOS (`ps`, `lsof`), Linux (`/proc`) and Windows (neither, so jobs come from the chat's own log).
- `src/probe.ts` puts the picture together from `~/.claude/sessions`, the transcripts and the running programs.
- `src/cleanup.ts` decides what is safe to remove. Any new rule needs a test for what it must leave alone.
- `src/made.ts` finds pictures and videos Claude made, from the times its commands ran.
- `src/skills.ts` gets the lists of skills. Read a site's `robots.txt` before asking it for anything else: skillsclaude.org and skills.sh both keep programs out of `/api/`.
- Files that import `vscode` hold no logic worth testing: `extension`, `guard`, `loader`, `panel`, `page`, `dialogs`, `find`, `shelf`.

Made by script, so change the script and not the file (the first needs `fonttools` and `brotli`):

    python3 tools/make-font.py      # media/loader.woff
    python3 tools/make-sounds.py    # media/*.wav

`media/icon.png` is `tools/store-icon.svg` at 256 by 256.

The videos in `docs/` show made-up chats. `npm run build && node tools/videos.js` records them again, or only the ones you name. They play in the guide (`Claude Chats: How to Use It`). An extension's own page can only load them from a public address, so `npm run package` leaves them out of the packaged README until `repository` is set in `package.json`.
