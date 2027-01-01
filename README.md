# Chat Manager for Claude Code

See all your Claude Code chats in one place, and hear when one needs you. There is nothing to set up: open **Claude Chats** in the side bar.

## See what Claude is doing

![Claude Chats panel with one card for each chat](docs/watch.gif)

Each chat has its own card with what it is doing now. The loader in the bottom bar shows the progress, and says when Claude needs you. Click a chat's name to open it.

A sound plays when Claude has a question or has finished, but not while you are in the editor.

## Find an old chat

![Searching old chats](docs/search.gif)

The last 20 chats you closed are under **Recent**. Click one to carry on with it. To find an older one, search for anything you or Claude said. Spelling slips are fine.

## Find skills

![Reading about a skill, then adding a plugin](docs/skills.gif)

Open **Skills** to search your plugin marketplaces and thousands of skills people share on GitHub. The list is made again every night. Click a skill to read about it. Plugins are added with one click, and skills from GitHub are added from their own page there.

## Find MCP servers

![Looking at an MCP server and what it would run](docs/servers.gif)

MCP servers let Claude work with other services, like Notion or a database. Open **MCP** to see the ones you have and search the best known ones from the Official MCP Registry. Click one to see who made it and where it runs. **Add** asks for any key it needs, shows exactly what will run, and adds it only after you say yes.

## Clean up

![Choosing what to clean up](docs/clean.gif)

Click the bin to see what Claude left behind: temp files, test browsers and editors, servers still running, windows it opened, caches, old versions, backups, and pictures or videos nothing uses. Only what you tick is removed, after you confirm.

## Restart safely

![A warning before a restart stops Claude's work](docs/restart.gif)

If a reload would stop Claude's work, you are asked first. If work was cut off anyway, you can ask Claude to carry on.

## Settings

| Setting | What it does |
| --- | --- |
| `claudeChats.sound` | When to play a sound |
| `claudeChats.volume` | How loud |
| `claudeChats.restartWarning` | Ask before a restart that stops work |
| `claudeChats.keep` | What clean-up must never touch |

## Good to know

- **Private.** Your chats and searches stay on your computer. The internet is used only for skills and MCP servers: new lists from GitHub once a day, the one you open, and adding it. What you typed is sent to the MCP Registry only if you click **Search all**.
- **Keys.** A key you fill in goes to Claude Code, which keeps it in its settings on your computer. The settings of your MCP servers are never shown.
- **Trust.** Being in the MCP Registry does not mean a server is safe. Check who made it, and add only what you trust.
- **Quitting.** The system's own Quit, the window's close button and an editor update cannot be stopped to ask you first.
- **Windows.** Programs and editor windows left open are not found, and time left shows only when a job prints a count.
- **Remote windows.** Install it there too. You get a message instead of a sound.

## Credits

Every skill belongs to its author, who is named on its page. The full text is shown only when its licence is an open one.

The skills video shows `frontend-design` by Anthropic, from [anthropics/skills](https://github.com/anthropics/skills/tree/main/skills/frontend-design), under the Apache License 2.0. A copy of that licence comes with this extension.

The MCP servers come from the Official MCP Registry, whose data is in the public domain. This extension is not connected with the registry.

Not made or endorsed by Anthropic. Claude is a trademark of Anthropic.
