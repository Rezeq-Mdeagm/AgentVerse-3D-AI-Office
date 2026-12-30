# AgentVerse

[![CI](https://github.com/Rezeq-Mdeagm/AgentVerse-3D-AI-Office/actions/workflows/ci.yml/badge.svg)](https://github.com/Rezeq-Mdeagm/AgentVerse-3D-AI-Office/actions/workflows/ci.yml)

A 3D office for the AI agents on your computer. Every session of Claude Code or Codex sits at a desk, in the room of its folder. Walk up to one, read what was said and go on from there. At the front desk stands one lead for every tool you have connected. You can chat with them, and they call the others.

![The front desk, with one lead for every connected tool](docs/images/front-desk.webp)

The agents run on your own server, not in the browser. Close the tab and they go on working. Open it again and everything that happened is there.

## Start

You need [Node.js](https://nodejs.org) 22.12 or newer and [Git](https://git-scm.com). Nothing else: the database is built in. The installation takes about 1 GB of disk space, because it brings its own Claude Code.

```
git clone https://github.com/Rezeq-Mdeagm/AgentVerse-3D-AI-Office.git
cd AgentVerse-3D-AI-Office
npm install
npm start
```

Open <http://localhost:4300>, create your account and walk in. If you have used Claude Code or Codex on this computer, your sessions are already there. Chrome and Edge can install the page as an app with its own window, from the address bar.

**On Windows** you can skip all of that. Open [windows/AgentVerse.cmd](windows/AgentVerse.cmd), choose **Download raw file** at the top right and double-click the file. It gets what is missing, starts the office and opens it. Next time it also brings the latest version. Windows may ask first whether you trust the file.

`npm run doctor` tells you what works on your computer and what still needs setting up.

## What stands for what

| In the office | What it really is |
| --- | --- |
| A room with the name of a folder | A folder on your computer in which agents have worked |
| Somebody at a desk in it | One session in that folder, with everything said so far |
| Somebody at the front desk | A tool you connected, such as Claude Code or Codex. Chat about anything. They see your sessions, start new ones, hire people and hand work to them |
| An employee with a job title | An agent with instructions of its own, whom you hired |
| Somebody with a tablet next to a desk | A subagent that works for that person right now. When there are many, the others are sticky notes on the screens |
| Two people talking, or on the phone | One agent asks another or hands over work, in the words that were really written. Next door they walk over, on other floors they call |
| A small gadget with eyes at the shoulder | The tool in use: a pencil writes files, a terminal runs commands, a book reads, a magnifying glass searches, a globe is the web, a flask runs tests |
| A light between two phones | Your message or decision on its way, or a request for you |
| A paper plane | A file, or work for somebody on another floor |
| Another floor | Room for more rooms. New ones are built when the lower floors are full, or when you add one |

Nobody is made up. If there is nobody in a room, nothing has happened in that folder.

![The ground floor from above, with a room for every folder](docs/images/above.webp)

## Connect your tools

Open **Settings, Tools and keys**. Every tool there shows honestly whether it is ready, and what to do when it is not. Each one that is ready gets a lead at the front desk.

| Tool | What you need | Your own sessions |
| --- | --- | --- |
| **Claude Agent** | `npm run claude`, then `/login`. On Windows double-click **Claude sign-in** in the folder `windows`. Or an Anthropic API key | All sessions of Claude Code on this computer, from the terminal, the editor and the desktop app |
| **Codex** | Two buttons: one installs it, one signs you in with your ChatGPT account. A Codex you already have is used as it is | All sessions of Codex on this computer |
| **Claude API** | [Anthropic API key](https://platform.claude.com/settings/keys) | AgentVerse runs the tools itself and keeps the sessions |
| **OpenAI API** | [OpenAI API key](https://platform.openai.com/api-keys) | The same |
| **Gemini API** | [Gemini API key](https://aistudio.google.com/apikey) | The same |
| **Gemini CLI** | Install it and sign in once, or use the Gemini API key | Its conversations go on after a restart |
| **GitHub Copilot CLI**, **OpenCode** | Install the program and sign in once | The same |
| **Another agent (ACP)** | The command that starts it, in `ACP_COMMAND` | The same |
| **Other** | The address of a server that speaks the OpenAI protocol, for example Ollama, LM Studio, vLLM or OpenRouter | The same |

ChatGPT is in the office through **Codex**, which signs in with your ChatGPT account, or through the **OpenAI API**. Chats on claude.ai, chatgpt.com and gemini.google.com, and sessions that run in the cloud, are not stored on your computer. They cannot be shown here. [More about each tool](docs/AGENTS.md)

## Things to do

**Go anywhere with one click.** Click a name in a list, in the menu or in a message, and you stand next to that person, on whatever floor they are.

**Go on with a session.** Whatever began in a terminal continues here with your next message. If it is still open somewhere else, you can watch it, and take it over when you want.

**Ask a council.** Put one question to several AIs at once, for example Claude, Codex and Gemini. Each answers on its own, the answers stand side by side, and one click lets whoever had the best one do it.

**Type as in a terminal.** `/report`, `/stop`, `/compact`, `/model`, `/effort`, `/council` and `/meeting` work in every chat, and `@` names a file of that person's folder. Commands the office does not know go to the agent unchanged.

**Keep a conversation.** Open the line above a chat and save the whole conversation as a Markdown file. Code in a reply has its own Copy button.

**Hire somebody with one sentence.** Write what they should do. A name and a job title are suggested from that. You can also hire the agents you already have in your `.claude/agents` folder.

**Decide how hard they think.** Model and effort can be set for a person, for a session, or for a single task.

**Give them files.** Attach them to a message or a task, paste a screenshot, or drop files on somebody in the office.

**See everything in one list.** The page **Sessions** has every session on this computer, sorted by folder. Its search also finds words that were said in conversations held here. Which ones get a desk by themselves is up to you.

**Move the walls.** Add rooms and floors, move them, give them another colour or name.

![All sessions on this computer, by folder](docs/images/sessions.webp)

**Five screens per person.** Live activity, code and terminal, timeline, deliverables and progress. They show what the agent really reports: progress counts the steps of its own plan, never a made-up percentage. Thoughts are the summaries the provider shares, not hidden reasoning.

![The five screens of somebody at work](docs/images/screens.webp)

**Control.** Interrupt, pause, resume, redirect, reprioritise, cancel. Stopping a task and ending a session are two different things in two different places. A button only says it worked after the server confirmed it.

**Permission.** For each person you choose what happens without asking: nothing, file changes, or everything. Requests show the exact command or change before you approve it.

![Somebody waits for permission, with two subagents next to the desk](docs/images/work.webp)

**One sentence for many steps.** "Create a new project called E-commerce Website. Assign Alex to the backend, Sarah to the frontend, and Daniel to testing." You see the plan first and can change it. Nothing happens before you agree.

**Voice.** Hold `T` and speak. The answer comes from the agent's own session and is read aloud with that person's voice. It works with the voices built into Chrome and Edge, or with OpenAI speech through your server.

**Nonsense.** Slap, high five, fist bump, handshake, a pat on the back, a spin on the chair, coffee, paper balls, dancing. You see your hand land, and they answer in their own way. All of it stays in the game. The agent never hears of it.

![A slap, then a high five](docs/images/gestures.webp)

**The phone.** Everything that is not next to you happens on your phone: messages from people, requests, reviews and conversations. It looks up from the edge of the screen when something arrives, and `P` takes it out. Choose "Go to" to stand next to somebody instead.

![A request on the phone](docs/images/phone.webp)

**Changing your mind.** Write something else while a request is open, and the request is dropped. The agent hears your message instead.

**First person.** Press `V`, or use the eye in the bar at the top.

**No 3D needed.** The dashboard at `/desk` can do everything the office can, on a phone too.

## Keys

| Key | What it does |
| --- | --- |
| `W` `A` `S` `D`, `Shift`, `Space` | Walk, run, jump |
| Mouse | Look around. Click into the office first |
| `E` | Interact with a person or a thing |
| `F` | Look at someone's five screens |
| `G` | The last gesture again, a high five at first |
| `T` | Hold it and speak to whoever is in front of you |
| `/` | Give a command, typed or spoken, or type a name to go there |
| `M` | See the office from above |
| `V` | First person on or off |
| `P` | Take out your phone |
| `Esc` | Close something, or open the menu |

All keys can be changed. On a phone there is a stick for walking.

## What happens to your sessions

- AgentVerse reads the sessions that Claude Code and Codex keep on this computer. It changes nothing in them before you write to somebody.
- Putting a session away, hiding a folder or letting an employee go never deletes a session or a file. They stay where they were, and can come back.
- A session that you go on with here can go on in a terminal later: the profile shows its ID, for `claude --resume` or `codex resume`.

## Before you rely on it

- **Agents act on your computer.** A command that an agent runs can do whatever your own account can do. Start with **Ask before every change** and with folders that are under version control. [Security](docs/SECURITY.md)
- **Agents cost money, or use up your plan.** The dashboard shows tokens and an estimate from list prices. You can set a monthly budget, after which waiting tasks no longer start. Set a limit with your provider as well, because an estimate is not a bill.
- **Your sign-ins are for you.** Anthropic does not let products offer a claude.ai login to others without approval. If other people use your office, use an API key.
- **Memory.** Each person who runs on Claude Agent is a program of its own while they work, and starts at about 150 MB. Sessions that rest need nothing.
- **Graphics.** The picture gets simpler by itself when it stutters. You can also choose between Low, Medium, High and Ultra.

## Other ways to run it

- **Docker with Postgres:** `docker compose up --build`. The log shows a setup code for the first account. Agents inside a container only see folders you mount, see the comments in [docker-compose.yml](docker-compose.yml). The sessions on your computer stay outside.
- **Your own Postgres:** set `DATABASE_URL`. Tested with versions 16 and 17.
- **Several servers for one office:** set `REDIS_URL` as well. One server runs the agents, the others show the same office and pass work on. When the first one dies, another takes over after about 15 seconds.
- **From other computers:** read [docs/SECURITY.md](docs/SECURITY.md) first.

All settings are explained in [.env.example](.env.example).

## Working on the code

```
npm run dev         # server and web app, both reload on changes: http://localhost:5173
npm run typecheck
npm test            # unit and integration tests, with the real Claude Code and a stand-in for the model
npm run e2e         # one day in the office in a real browser (npx playwright install chromium first)
```

| Folder | What is in it |
| --- | --- |
| `apps/web` | The office: 3D engine, interface, sound |
| `apps/server` | Agents, sessions, tasks, live events, database |
| `packages/shared` | Types and rules both sides use |
| `e2e` | Browser tests |
| `windows` | The file that sets up and starts everything on Windows |
| `docs` | [Architecture](docs/ARCHITECTURE.md), [tools](docs/AGENTS.md), [security](docs/SECURITY.md) |

To support another kind of agent, write one adapter. [How that works](docs/ARCHITECTURE.md#adding-a-tool)

AgentVerse is an independent project. It is not made or endorsed by Anthropic or OpenAI. Their names say which tool somebody stands for, and the leads' heads are drawn for this game.
