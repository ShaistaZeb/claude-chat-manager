# Chat Manager for Claude Code

See what every Claude Code chat on your computer is doing, whether it runs in the editor or in a terminal, and be told when one needs you.

## Getting started

Install it and open a Claude Code chat. There is nothing to set up. Everything is in the Claude Chats panel in the side bar, and in the Command Palette under "Claude Chats".

## How to use it

### See what Claude is doing

![The loader fills in the bottom bar, turns into "Claude needs you", and a click opens the panel](docs/watch.gif)

1. Look at the loader in the bottom bar. It fills when the work can be counted, slides when it cannot, and says "Claude needs you" when a chat is waiting for you.
2. Click it to open the panel. Chats are sorted into **Needs you**, **Running**, **Finished** and **Idle**. Click a section to open or close it. Idle starts closed.
3. Click a chat's name to open the chat, or the lines beside a background job to read its log.

### Hear when you are needed

Two rising notes mean Claude has a question or needs a yes. One low note means it has finished. It stays quiet while you are in the editor. The speaker at the top of the panel turns sounds off and on.

### Find an old chat

![Typing a misspelt word finds three chats, with the word picked out in each](docs/search.gif)

1. Type in the box at the top of the panel. It searches everything you or Claude said, spelling slips included.
2. Pick a chat with the arrow keys and press Enter, or click it. It opens in its own folder's window, or in the terminal if that is where you use Claude Code.
3. Press Escape to go back to the list.

### Restart without losing work

![Reloading the window shows what is still running, and Cancel keeps it going](docs/restart.gif)

Reloading, closing or quitting from inside the editor stops Claude's work, so you are shown what would stop and asked first. If something was cut off anyway, you are offered a way to ask Claude to carry on: the message is written for you, and you press send.

### Clean up leftovers

![Choosing what to clear, confirming, and seeing how much space came back](docs/clean.gif)

1. Click the bin at the top of the panel. It lists what Claude left behind:
   - work folders of closed chats, and old temp files
   - browser profiles and browser caches left by tests, old test browsers, and test browsers nobody closed
   - old logs and pasted pictures of closed chats
   - old versions of Claude Code and of its plugins
   - old backup copies
   - pictures, videos and sounds Claude made that nothing in the project uses
2. Tick what should go. The list button on a row shows exactly what is in it. Pictures, videos and old test browsers are never ticked for you.
3. Say yes. Nothing goes before that. Browser profiles, pictures, videos and backup copies go to the Trash, the rest is deleted.

Anything that is in use, was changed recently, or belongs to an open chat is left alone. Your own browser is never touched.

### Find skills and plugins

![Searching for a skill, reading its description in the editor, then adding a plugin](docs/skills.gif)

1. Open the **Skills** tab and type a name or what you need. It searches what you have added, the marketplaces you have in Claude Code, and the skills listed on [skillsclaude.org](https://skillsclaude.org).
2. Click one to read about it in the editor.
3. Press **Add** for a plugin from your marketplaces, or **Remove** if you have it. For a skill from skillsclaude.org, press **Open on GitHub** and follow its author's instructions.

skillsclaude.org does not let programs read its pages, so descriptions come from the author's repository on GitHub. Where none is known, you can open the skill's page on the site instead. That site shows adverts, and one of them looks like a robot check: do not press it.

## Settings

| Setting | What it does |
| --- | --- |
| `claudeChats.sound` | When to make a sound: always, only when Claude needs you, or never |
| `claudeChats.volume` | How loud |
| `claudeChats.restartWarning` | Ask before a restart that would stop Claude's work |
| `claudeChats.keep` | Files and folders that clean-up must never touch |

## Where it works

| | macOS | Linux | Windows |
| --- | --- | --- | --- |
| Chats, sounds, search, skills | Yes | Yes | Yes |
| Background jobs | Yes | Yes | Yes, but a time left only if the job prints a count |
| Restart warning | Yes | Yes | Yes |
| Clean-up | Yes | Yes | Yes, except test browsers left open |

It is made and used on macOS. Linux and Windows are newer, so if something is off there, please report it.

In a remote window (SSH, WSL, containers), install it there too. It then shows a message instead of making a sound.

## Good to know

- **Private.** Your chats never leave your computer, and neither does anything you search for. The internet is used only in the Skills tab: it fetches the lists of skills from skillsclaude.org and skills.sh at most once a day, gets a skill's description from GitHub when you choose it, and Claude Code itself fetches a plugin you add.
- **Some ways out cannot be caught.** Editors do not let an extension stop the system's own Quit, the window's close button, "Restart Extensions" or "Restart to Update". After those you still get the offer to carry on.
- **How it counts.** From the job's own output, such as `12/40`, `12 of 40` or `30%`, or from numbered files it is making. "In this step" means more may follow.
- **How far back search goes.** Claude Code deletes chats after 30 days unless `cleanupPeriodDays` in its settings says otherwise.
- **Updates.** This extension depends on files Claude Code keeps for itself, so a Claude Code update can break a part of it until the extension is updated too.

This is an independent project. It is not made or endorsed by Anthropic, skillsclaude.org or skills.sh. Claude is a trademark of Anthropic.
