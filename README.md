# AgentVerse

[![CI](https://github.com/Rezeq-Mdeagm/AgentVerse-3D-AI-Office/actions/workflows/ci.yml/badge.svg)](https://github.com/Rezeq-Mdeagm/AgentVerse-3D-AI-Office/actions/workflows/ci.yml)

A 3D office in your browser where every employee is a real AI agent. You walk around as the CEO, look at their screens while they write code, talk to them, give them work, approve what they want to do and read what they hand in.

![Sarah has finished a task and turned around to talk](docs/images/office.webp)

The agents run on your own server, not in the browser. Close the tab and they go on working. Open it again and everything that happened is there.

## Start

You need [Node.js](https://nodejs.org) 22.12 or newer and [Git](https://git-scm.com). Nothing else: the database is built in. The installation takes about 1 GB of disk space, because it brings its own Claude Code.

```
git clone https://github.com/Rezeq-Mdeagm/AgentVerse-3D-AI-Office.git
cd AgentVerse-3D-AI-Office
npm install
npm start
```

Open <http://localhost:4300>, create your account and walk in. The first start builds the app, which takes a few seconds.

Keep **Start with a demo team** switched on for the first visit. Demo employees follow a script and are marked **demo** everywhere, but they write real files and run real commands in a sample folder. So you can try everything before you connect an account.

`npm run doctor` tells you what works on your computer and what still needs setting up.

## Connect real agents

Open **Settings, Agents and keys**. Every provider there shows honestly whether it is ready, and what to do when it is not. Then hire someone and choose what they run on.

| Runs on | What you need | Good to know |
| --- | --- | --- |
| **Claude Agent** | `npm run claude`, then `/login`. Or an Anthropic API key | The real Claude Code, through the [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk/overview). Can also watch or take over sessions you started in a terminal |
| **Claude API** | [Anthropic API key](https://platform.claude.com/settings/keys) | Claude models. AgentVerse runs the tools itself |
| **OpenAI** | [OpenAI API key](https://platform.openai.com/api-keys) | GPT models as agents, with the same tools |
| **Other** | The address of a server that speaks the OpenAI protocol | For example Ollama, LM Studio, vLLM or OpenRouter. The model has to support tool calling |
| **Demo** | Nothing | Scripted, no AI |

### Connect a Claude Code session you already have

1. Hire someone who runs on **Claude Agent**, or open the file of someone who does.
2. Choose **Connect an existing session**. The list shows the Claude Code sessions stored on this computer, with their folder and branch.
3. Choose **Watch** to follow a session that goes on in your terminal, or **Take over** to direct it from the office. After taking over, do not continue the same session in the terminal as well: two programs writing to one session mix up its history.

A normal chat on claude.ai or chatgpt.com is not an agent session. It cannot be connected, and AgentVerse does not pretend otherwise. [More about each provider](docs/AGENTS.md)

## Around the office

| Key | What it does |
| --- | --- |
| `W` `A` `S` `D`, `Shift`, `Space` | Walk, run, jump |
| Mouse | Look around. Click into the office first |
| `E` | Interact with a person or a thing |
| `F` | Look at someone's five screens |
| `T` | Hold it and speak to whoever is in front of you |
| `/` | Give a command, typed or spoken |
| `M` | See the office from above |
| `V` | Look through your own eyes, or from behind |
| `Esc` | Close something, or open the menu |

All keys can be changed. On a phone there is a stick for walking.

![The five screens of an employee](docs/images/screens.webp)

**Five screens per employee.** Live activity, code and terminal, timeline, deliverables and progress. They show what the agent really reports: progress counts the steps of its own plan, never a made-up percentage. Thoughts are the summaries the provider shares, not hidden reasoning.

**Control.** Interrupt, pause, resume, redirect, reprioritise, cancel. Stopping a task and ending a session are two different things in two different places. A button only says it worked after the server confirmed it.

**Permission.** For each employee you choose what happens without asking: nothing, file changes, or everything. Requests show the exact command or change before you approve it.

**One sentence for many steps.** "Create a new project called E-commerce Website. Assign Alex to the backend, Sarah to the frontend, and Daniel to testing." You see the plan first and can change it. Nothing happens before you agree.

![A command and the plan made from it](docs/images/command.webp)

**Teamwork.** Agents hand work to each other, ask each other questions, share approved files and hold meetings. You see a paper plane fly or people walk to the meeting room only when that really happens.

**Voice.** Hold `T` and speak. The answer comes from the agent's own session and is read aloud with that employee's voice. It works with the voices built into Chrome and Edge, or with OpenAI speech through your server.

**Nonsense.** Coffee, high fives, dancing, paper balls and slaps. They stay in the game. The agent never hears of them.

**No 3D needed.** The dashboard at `/desk` can do everything the office can, on a phone too.

![The dashboard](docs/images/dashboard.webp)

## Letting go of people

Letting an employee go never deletes their session or files. Sessions in Claude Code stay in Claude Code, everything else stays in the database, and the overview lists people who left so you can bring them back.

## Before you rely on it

- **Agents act on your computer.** A command that an agent runs can do whatever your own account can do. Start new employees with **Ask before every change** and give them a folder that is under version control. [Security](docs/SECURITY.md)
- **Agents cost money.** The dashboard shows tokens and an estimate from list prices. You can set a monthly budget, after which waiting tasks no longer start. Set a limit with your provider as well, because an estimate is not a bill.
- **Your Claude sign-in is for you.** Anthropic does not let products offer a claude.ai login to others without approval. If other people use your office, use an API key.
- **Memory.** Each Claude Agent employee is a program of its own and starts at about 150 MB.
- **Graphics.** The picture gets simpler by itself when it stutters. You can also choose between Low, Medium, High and Ultra.

## Other ways to run it

- **Docker with Postgres:** `docker compose up --build`. The log shows a setup code for the first account. Agents inside a container only see folders you mount, see the comments in [docker-compose.yml](docker-compose.yml).
- **Your own Postgres:** set `DATABASE_URL`. Tested with versions 16 and 17.
- **Several servers for one office:** set `REDIS_URL` as well. One server runs the agents, the others show the same office and pass work on. When the first one dies, another takes over after about 15 seconds.
- **From other computers:** read [docs/SECURITY.md](docs/SECURITY.md) first.

All settings are explained in [.env.example](.env.example).

## Working on the code

```
npm run dev         # server and web app, both reload on changes: http://localhost:5173
npm run typecheck
npm test            # unit and integration tests, with a real Claude Code and a fake model behind it
npm run e2e         # one day in the office in a real browser (npx playwright install chromium first)
```

| Folder | What is in it |
| --- | --- |
| `apps/web` | The office: 3D engine, interface, sound |
| `apps/server` | Agents, sessions, tasks, live events, database |
| `packages/shared` | Types and rules both sides use |
| `e2e` | Browser tests |
| `docs` | [Architecture](docs/ARCHITECTURE.md), [agents](docs/AGENTS.md), [security](docs/SECURITY.md) |

To support another kind of agent, write one adapter. [How that works](docs/ARCHITECTURE.md#adding-a-provider)
