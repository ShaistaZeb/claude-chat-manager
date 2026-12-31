# Kettle

Put Claude Code to work, go and do something else, and let Kettle tell you when it is ready.

Kettle watches the Claude Code chats on your computer, whether they run in the editor or in a terminal.

## Getting started

Install it and open a Claude Code chat. There is nothing to set up. Everything is in the Kettle panel in the side bar, and in the Command Palette under "Kettle".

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

Reloading, closing or quitting from inside the editor stops Claude's work, so Kettle says what would stop and asks first. If something was cut off anyway, it offers to ask Claude to carry on: the message is written for you, and you press send.

### Clean up leftovers

![Choosing what to clear, confirming, and seeing how much space came back](docs/clean.gif)

1. Click the bin at the top of the panel. Kettle lists work folders of closed chats, old temp files, browser profiles left by tests, and test browsers nobody closed.
2. Untick anything you want to keep. The list button on a row shows exactly what is in it.
3. Say yes. Nothing goes before that, and anything that is in use, was changed in the last day, or belongs to an open chat is left alone.

### Add skills and plugins

![Searching for a plugin by what it does, and adding it](docs/plugins.gif)

1. Click the blocks at the top of the panel, and search by name or by what you need.
2. Pick one and confirm. New chats will have it. Pick it again to remove it.

The list comes from the marketplaces you already have in Claude Code.

## Settings

| Setting | What it does |
| --- | --- |
| `kettle.sound` | When to make a sound: always, only when Claude needs you, or never |
| `kettle.volume` | How loud |
| `kettle.restartWarning` | Ask before a restart that would stop Claude's work |
| `kettle.keep` | Files and folders that clean-up must never touch |

## Where it works

| | macOS | Linux | Windows |
| --- | --- | --- | --- |
| Chats, sounds, search, plugins | Yes | Yes | Yes |
| Background jobs | Yes | Yes | Yes, but a time left only if the job prints a count |
| Restart warning | Yes | Yes | Yes |
| Clean-up | Yes | Yes | Yes, except test browsers left open |

Kettle is made and used on macOS. Linux and Windows are newer, so if something is off there, please report it.

In a remote window (SSH, WSL, containers), install Kettle there too. It then shows a message instead of making a sound.

## Good to know

- **Private.** Kettle reads files Claude Code keeps on your computer. It sends nothing anywhere. Only adding a plugin uses the internet, and Claude Code does that itself.
- **Some ways out cannot be caught.** Editors do not let an extension stop the system's own Quit, the window's close button, "Restart Extensions" or "Restart to Update". After those you still get the offer to carry on.
- **How it counts.** From the job's own output, such as `12/40`, `12 of 40` or `30%`, or from numbered files it is making. "In this step" means more may follow.
- **How far back search goes.** Claude Code deletes chats after 30 days unless `cleanupPeriodDays` in its settings says otherwise.
- **Updates.** Kettle depends on files Claude Code keeps for itself, so a Claude Code update can break a part of it until Kettle is updated.

Kettle is an independent project. It is not made or endorsed by Anthropic. Claude is a trademark of Anthropic.
