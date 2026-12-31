# Working on Kettle

    npm install
    npm test
    npm run look       # print what the panel would show now
    npm run package    # make kettle.vsix

What reads what:

- `src/system.ts` holds everything that differs between macOS (`ps`, `lsof`), Linux (`/proc`) and Windows (neither, so jobs come from the chat's own log).
- `src/probe.ts` puts the picture together from `~/.claude/sessions`, the transcripts and the running programs.
- `src/cleanup.ts` decides what is safe to remove. Any new rule needs a test for what it must leave alone.
- Files that import `vscode` hold no logic worth testing: `extension`, `guard`, `loader`, `panel`, `page`, `dialogs`, `find`.

Made by script, so change the script and not the file (the first needs `fonttools` and `brotli`):

    python3 tools/make-font.py      # media/loader.woff
    python3 tools/make-sounds.py    # media/*.wav

`media/icon.png` is `tools/store-icon.svg` at 256 by 256.

The videos in `docs/` show made-up chats. They are not in the package: the store loads them from the repository. So once `repository` is set in `package.json`, take `--no-rewrite-relative-links` out of the `package` script.
