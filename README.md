# Kettle

Put Claude Code to work, go and do something else, and let Kettle tell you when it is ready.

Kettle watches the Claude Code chats on your computer, whether they run in the editor or in a terminal.

## What it does

**A loader in the bottom bar.** It fills when the work can be counted (`61%, ~51 min left`), slides when it cannot, and says "Claude needs you" when a chat is waiting for you. Click it for the full list: every open chat, what it is doing now, and the background jobs that keep running after Claude has replied.

**A sound when you are needed.** Two rising notes when Claude has a question or needs a yes, one low note when it finishes. It stays quiet while you are in the editor.

**A warning before a restart.** Reloading, closing or quitting from inside the editor stops Claude's work. Kettle says what would stop, and asks first. If something was cut off anyway, it offers to ask Claude to carry on: the message is written for you, and you press send.

**Find an old chat.** Type in the box at the top of the panel to search everything you or Claude said, spelling slips included. The chat opens in its own folder's window, or in the terminal if that is where you use Claude Code.

**Clean up leftovers.** Work folders of closed chats, old temp files, browser profiles left by tests, and test browsers nobody closed. You see the list first, and nothing goes until you say yes. Anything that is in use, was changed in the last day, or belongs to an open chat is left alone.

**Add skills and plugins.** Search the marketplaces you already have in Claude Code, and add or remove with a click.

## Getting started

Install it and open a Claude Code chat. There is nothing to set up. Everything is in the Kettle panel in the side bar, and in the Command Palette under "Kettle".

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
