# Chat Manager for Claude Code

See all your Claude Code chats in one place, and hear it when one needs you. There's nothing to set up. [Install it from the Marketplace](https://marketplace.visualstudio.com/items?itemName=zeb.claude-chat-manager) and open **Claude Chats** in the side bar.

## See what Claude is doing

![Claude Chats panel with one card for each chat](docs/watch.gif)

Every chat gets a card that shows what it's working on. The loader in the bottom bar fills up as the work goes on and tells you when Claude needs you. Click a chat's name to open it.

You'll hear a sound when Claude has a question or is done. It stays quiet while you're in the editor.

## Find an old chat

![Searching old chats](docs/search.gif)

The last 20 chats you closed are under **Recent**. Click one to carry on with it. For older ones, search for anything you or Claude said. Typos are fine.

## Find skills

![Reading about a skill, then adding a plugin](docs/skills.gif)

**Skills** searches your plugin marketplaces and 20,000 skills people share on GitHub. You get a fresh list every day. Click a skill to read about it. You can add a plugin with one click. For a skill from GitHub, the button takes you to its page there.

## Find MCP servers

![Looking at an MCP server and what it would run](docs/servers.gif)

MCP servers let Claude use other services, like Notion or your database. **MCP** shows the ones you have, and about 6,000 of the best known ones from the Official MCP Registry. Click one to see who made it and where it runs. When you press **Add**, it asks for any key the server needs and shows you exactly what will run. Nothing is added until you say yes.

## Clean up

![Choosing what to clean up](docs/clean.gif)

Claude leaves a lot behind: temp files, test browsers, servers that never stopped, windows it opened, old versions, pictures nothing uses. Click the bin to see it all. Only what you tick goes, and you're asked once more before it does.

## Restart safely

![A warning before a restart stops Claude's work](docs/restart.gif)

If a reload would stop Claude's work, you're asked first. And if work did get cut off, you can have Claude pick it up again.

## Settings

| Setting | What it does |
| --- | --- |
| `claudeChats.sound` | When to play a sound |
| `claudeChats.volume` | How loud |
| `claudeChats.restartWarning` | Ask before a restart that stops work |
| `claudeChats.keep` | What clean-up must never touch |

## Good to know

- Your chats and searches stay on your computer. It goes online only for skills and MCP servers: to get the lists once a day, to open one, and to add one. What you type is sent to the MCP Registry only if you click **Search all**.
- If you fill in a key, it goes to Claude Code, which keeps it in its settings on your computer. The settings of your MCP servers are never shown.
- A server in the MCP Registry isn't always a safe one. Check who made it before you add it.
- It can't ask you first when you quit from the system menu, close the window with its button, or update the editor.
- On Windows it can't find programs and windows that were left open, and you see the time left only when a job prints a count.
- Working in a remote window? Install it there too. You'll get a message in place of the sound.

## Help

Found a problem, or missing something? [Tell me on GitHub](https://github.com/ShaistaZeb/claude-chat-manager/issues). The code is [there too](https://github.com/ShaistaZeb/claude-chat-manager), and [what's new](https://github.com/ShaistaZeb/claude-chat-manager/blob/HEAD/CHANGELOG.md) is in the changelog.

## Credits

Every skill belongs to its author, and its page says who that is. You see the full text only if its licence allows it.

The skills video shows `frontend-design` by Anthropic, from [anthropics/skills](https://github.com/anthropics/skills/tree/main/skills/frontend-design), under the Apache License 2.0. A copy of that licence comes with this extension.

The list of MCP servers comes from the Official MCP Registry, which puts its data in the public domain. This extension isn't connected with the registry.

Not made or endorsed by Anthropic. Claude is a trademark of Anthropic.
