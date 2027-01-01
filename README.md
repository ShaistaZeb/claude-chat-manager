# Chat Manager for Claude Code

See how far Claude Code has got, clear out what it leaves behind, and find new skills for it. It works alongside the official Claude Code extension, and there's nothing to set up. [Install it from the Marketplace](https://marketplace.visualstudio.com/items?itemName=zeb.claude-chat-manager) and open **Claude Chats** in the side bar.

## See how far Claude has got

![Claude Chats panel with one card for each chat](docs/watch.gif)

The loader in the bottom bar fills up while Claude works, so you can carry on with something else and still see how it's going.

Open the side bar for the details. Every chat has a card with the task it's on and the jobs it's running in the background. If a job prints a count like `12/40`, you see how much is done and about how long is left.

You'll hear a sound when Claude has a question or is done. It stays quiet while you're in the editor.

## Clean up what it leaves behind

![Choosing what to clean up](docs/clean.gif)

Claude Code can leave gigabytes on your disk. Click the bin and you see all of it, with sizes:

- Temp files and the work folders of closed chats
- Test browsers, with their profiles and caches
- Servers and other programs a closed chat never stopped
- Editor windows a chat opened
- Old versions of Claude Code and its plugins
- Old logs and backup copies
- Pictures and videos Claude made that nothing uses

Only what you tick goes, and you're asked once more before it does. Anything that could be yours goes to the Trash, and whatever is still in use stays.

## Find new skills

![Reading about a skill, then adding a plugin](docs/skills.gif)

Search 20,000 skills people share on GitHub, along with the plugins in your own marketplaces. The list is new every day.

Click one to see what it does, when Claude uses it and who made it. Plugins can be added with one click, and removed from the same page. For a skill from GitHub, the button takes you to its page there.

## Find MCP servers

![Looking at an MCP server and what it would run](docs/servers.gif)

MCP servers let Claude use other services, like Notion or your database. **MCP** shows the ones you have, and about 6,000 of the best known ones from the Official MCP Registry. Click one to see who made it and where it runs. When you press **Add**, it asks for any key the server needs and shows you exactly what will run. Nothing is added until you say yes.

## Also in here

### Old chats

![Searching old chats](docs/search.gif)

The last 20 chats you closed are under **Recent**. Click one to carry on with it. For older ones, search for anything you or Claude said. Typos are fine.

### A warning before a restart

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
