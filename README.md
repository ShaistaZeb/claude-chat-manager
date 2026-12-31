# Kettle

Keeps an eye on your Claude Code chats while you do something else, and calls you when they need you.

- **Bottom bar:** a loader. It fills when the work can be counted (`61%, ~51 min left`), slides when it cannot, and says "Claude needs you" when a chat is waiting. Click it for the panel.
- **Panel:** every open chat, its current step, and background jobs that keep running after Claude has replied.
- **Sounds:** two rising notes when Claude needs an answer or a yes, one low note when it finishes. Quiet while VS Code is in front. Settings: `kettle.sound`, `kettle.volume`.
- **Clean up:** old Claude temp files, leftover browser profiles, unused pictures and video Claude made, and test browsers whose chat has closed. It shows a list first and asks before anything goes. Takes about 15 seconds to look.
- **Add skills and plugins:** search the marketplaces already in Claude Code, and add or remove. Plugins bring skills and MCP servers.

## How it knows

Nothing is sent anywhere. It reads:

1. `~/.claude/sessions` for open chats and whether each is busy, waiting or idle.
2. The processes under each chat, and the log files they hold open.
3. The job's log, for a moving count such as `12/40`, `12 of 40` or `30%`.
4. If the log has no count, the numbered files the job is making (`f0001.png`, `f0002.png`).

"In this step" means the count covers one command of a longer script, so more may follow.

File clean-up uses `~/.claude/bin/claude-temp-cleanup`, the same tool as the nightly job. Without it, only stray browsers are offered.

Made for macOS. Linux should work for progress and sounds but is not tested. It depends on files Claude Code keeps for itself, so a Claude Code update can break it.

## Work on it

    npm install
    npm test
    npm run look     # print what the panel would show now
    python3 tools/make-font.py     # redraw the loader (needs fonttools)
    python3 tools/make-sounds.py
    npx @vscode/vsce package --allow-missing-repository --skip-license
    code --profile Me --install-extension kettle-0.2.0.vsix --force
