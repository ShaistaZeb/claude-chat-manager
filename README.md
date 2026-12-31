# Claude Progress

A VS Code panel that shows what every open Claude Code chat is doing, including background jobs that keep running after Claude has replied.

- **Status bar, bottom left:** the job being measured, for example `Claude: 102 of 194, ~58 min left`. Click it to open the panel.
- **Panel:** each chat, its current step, its background jobs with a bar and time left, and a Log button.

## Where the numbers come from

Nothing is sent anywhere. Every 3 seconds (10 when the panel is hidden) it reads:

1. `~/.claude/sessions` for the open chats.
2. The processes under each chat, and the log files they hold open.
3. The job's log, for a moving count such as `12/40`, `12 of 40` or `30%`.
4. If the log has no count, the numbered files the job is making (`f0001.png`, `f0002.png`).

A job that reports none of these shows how long it has been running, with no bar. "In this step" means the count covers one command of a longer script, so more may follow.

Works on macOS and Linux (needs `ps` and `lsof`). It depends on files Claude Code keeps for itself, so a Claude Code update can break it.

## Work on it

    npm install
    npm test
    npm run look     # print what the panel would show now
    npx @vscode/vsce package --allow-missing-repository --skip-license
    code --profile Me --install-extension claude-progress-*.vsix --force
