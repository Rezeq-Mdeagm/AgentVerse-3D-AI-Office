# AgentVerse

[![CI](https://github.com/Rezeq-Mdeagm/AgentVerse-3D-AI-Office/actions/workflows/ci.yml/badge.svg)](https://github.com/Rezeq-Mdeagm/AgentVerse-3D-AI-Office/actions/workflows/ci.yml)

A 3D office for the AI agents on your computer. Claude, ChatGPT, Gemini, Copilot, Grok, DeepSeek, Mistral, OpenCode, Qwen and models on your own computer stand at the front desk, each with a face and a sign of their own. Chat with them, and they call the others. Every session of Claude Code or Codex sits at a desk, in the room of its folder. Walk up to one, read what was said and go on from there, with the same AI or with another one.

![The front desk, with somebody for every connected AI](docs/images/front-desk.webp)

The agents run on your own server, not in the browser. Close the tab and they go on working. Open it again and everything that happened is there.

**On this page:** [Start](#start) · [What stands for what](#what-stands-for-what) · [Connect your AIs](#connect-your-ais) · [Who is who](#who-is-who) · [Talk to people](#talk-to-people) · [Switch the AI](#switch-the-ai) · [Permission and control](#permission-and-control) · [Tasks, projects and teamwork](#tasks-projects-and-teamwork) · [Hire people](#hire-people) · [Your sessions](#your-sessions) · [The office](#the-office) · [The phone](#the-phone) · [The dashboard](#the-dashboard) · [Voice and sound](#voice-and-sound) · [Settings](#settings) · [Keys](#keys) · [What has been tried](#what-has-been-tried) · [Before you rely on it](#before-you-rely-on-it) · [Other ways to run it](#other-ways-to-run-it) · [Working on the code](#working-on-the-code)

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
| Somebody at the front desk | An AI you connected, such as Claude or ChatGPT. Chat about anything. They see your sessions, start new ones, hire people and hand work to them |
| An employee with a job title | An agent with instructions of its own, whom you hired |
| Somebody with a tablet next to a desk | A subagent that works for that person right now. When there are many, the others are sticky notes on the screens |
| Two people talking, or on the phone | One agent asks another or hands over work, in the words that were really written. Next door they walk over, on other floors they call |
| A small gadget with eyes at the shoulder | The tool in use: a pencil writes files, a terminal runs commands, a book reads, a magnifying glass searches, a globe is the web, a flask runs tests |
| A light between two phones | Your message or decision on its way, or a request for you |
| A paper plane | A file, or work for somebody on another floor |
| The office cat | It sits down next to whoever has waited longest for you |
| Another floor | Room for more rooms. New ones are built when the lower floors are full, or when you add one |

Nobody is made up. If there is nobody in a room, nothing has happened in that folder.

![The ground floor from above, with a room for every folder](docs/images/above.webp)

## Connect your AIs

Open **Settings, Your AIs**, or walk up to the free counter at the front desk. Every AI has a card there. It says what it is good for and how you can connect it, installs what is missing where that is possible, opens the page for signing in, and tells you what is left to do. You need only one of them, and you can connect as many as you like. Each one that is ready gets somebody at the front desk.

![Your AIs, each with a face and a badge of its own](docs/images/ais.webp)

| AI | With your own account | With an API key |
| --- | --- | --- |
| **Claude** | **Claude Code.** Run `npm run claude` and type `/login`. On Windows double-click **Claude sign-in** in the folder `windows`. It needs a paid Claude plan or a Console account | [Claude API](https://platform.claude.com/settings/keys) |
| **ChatGPT** | **Codex.** Two buttons: one installs it, one signs you in with your ChatGPT account | [OpenAI API](https://platform.openai.com/api-keys). It also gives you OpenAI voices and speech recognition |
| **Gemini** | **Antigravity**, with your Google account, also a free one. Install it with the command on its card, then press **Sign in with Google** | [Gemini API](https://aistudio.google.com/apikey). The same key opens **Gemini CLI** |
| **Copilot** | **GitHub Copilot.** Two buttons: install, and sign in with your GitHub account | |
| **OpenCode** | One button installs it. It brings free models along, so you can start without any account | |
| **Grok** | **Grok Build.** Two buttons: install, and sign in with your Grok account | [Grok API](https://console.x.ai). The same key opens Grok Build |
| **DeepSeek** | | [DeepSeek API](https://platform.deepseek.com/api_keys) |
| **Mistral** | | [Mistral API](https://console.mistral.ai/api-keys) |
| **OpenRouter** | | [One key](https://openrouter.ai/settings/keys) for hundreds of models from almost every maker |
| **Qwen** | **Qwen Code.** One button installs it. Connect a model with `/auth` in a terminal | |
| **Ollama** | No account and no key. Open models run on your own computer, and nothing leaves it | |
| **Something else** | Any program that speaks the Agent Client Protocol, such as Goose, Kimi or Cline: put the command that starts it in `ACP_COMMAND` | Any server that speaks Chat Completions, such as LM Studio, vLLM or Groq: enter its address |

**All sessions of Claude Code and Codex on this computer appear by themselves**, from the terminal, the editor and the desktop app. The other AIs have the sessions that you begin in the office, and those go on after a restart.

A key you save in the office is stored encrypted, and only its last characters are ever shown again. Keys can also go into a file called `.env`, see [.env.example](.env.example). The ones you save in the office win.

Chats on claude.ai, chatgpt.com and gemini.google.com, and sessions that run in the cloud, are not stored on your computer. They cannot be shown here. [More about each AI](docs/AGENTS.md)

## Who is who

You can tell the AIs apart from across the room. Each has a character at the front desk, a lit sign above it, and a badge that everybody who works with it wears on the chest, on the name tag and next to every answer.

![Everybody who can stand at the front desk, each with a face and a badge of their own](docs/images/badges.webp)

- **The sign and the colour say which AI it is:** a rising sun for Claude, a speech bubble for ChatGPT, twin stars for Gemini, a plane for Copilot, a planet for Grok, an anchor for DeepSeek, the wind for Mistral, curly braces for OpenCode, a paper lantern for Qwen, a house for Ollama, a signpost for OpenRouter.
- **The outline says how it runs:** a square is a program on your computer, a circle is a model that is called with a key.

They are drawn for this game. The real logos are trademarks of their makers and are not used.

## Talk to people

![A chat with somebody at work](docs/images/chat.webp)

Walk up to somebody and press `E`, or click their name in any list, in the menu or in a message. You stand next to them, on whatever floor they are.

- **Go on with a session.** Whatever began in a terminal continues here with your next message.
- **Say what you mean by it.** A message can be an instruction, a question, feedback or a request for a report. A question is answered on the side while the work goes on. You can also let a message interrupt first.
- **Type as in a terminal.** `/report`, `/stop`, `/compact`, `/ai`, `/model`, `/effort`, `/council` and `/meeting` work in every chat. Commands the office does not know go to the agent unchanged.
- **Name a file with `@`.** You get a list of the files in that person's folder.
- **Give them files.** Attach them, drag them in, paste a screenshot, or drop files on somebody in the office. Up to 30 MB each.
- **Choose model, effort and permission** right under the message box, or [another AI](#switch-the-ai).
- **See how full the conversation is.** **Sum up** makes it shorter when it gets long.
- **Try again, or let them go on,** when an answer broke off.
- **Read less.** The work between two messages folds into one line, which you can open. Notes of subagents have their own place.
- **Keep it.** Rename a conversation, start a new one, open an earlier one, or save the whole thing as a Markdown file. Code has its own Copy button, and every answer can be read aloud.

What you typed and did not send is still there when you come back.

**Five screens per person.** Press `F` for live activity, code and terminal, timeline, deliverables and progress. They show what the agent really reports. Thoughts are the summaries the provider shares, not hidden reasoning. Progress counts the steps of the agent's own plan, never a made-up percentage. An agent that writes no plan has nothing to show there.

![The five screens of somebody at work](docs/images/screens.webp)

## Switch the AI

![Choosing another AI in the middle of a conversation](docs/images/switch.webp)

Every conversation has a button that says what it runs on. Press it, choose another AI or another model, and go on. The new one is told what was said and done so far, so you do not have to repeat yourself, and it works in the same folder. The old session stays where it was, and you can go back to it. `/ai gemini` does the same from the message box.

Somebody you hired keeps their name, their job and their desk, and only thinks with another AI from then on.

## Permission and control

For each person you choose what happens without asking:

| Level | What they may do |
| --- | --- |
| **Read and plan only** | Look at files and make a plan. Nothing is changed |
| **Ask before every change** | You approve each file change and each command |
| **Edit files freely, ask before commands** | Files are changed without asking. Commands wait for you |
| **Do everything** | Nothing waits for you |

A request shows the exact command, change or plan before you approve it. You can also say **Approve, and stop asking for this**. Questions that an agent asks come with their answers to choose from. Write something else while a request is open, and the request is dropped: the agent hears your message instead.

![Somebody waits for permission](docs/images/work.webp)

You can interrupt, pause, resume, redirect, reprioritise and cancel. Stopping a task and ending a session are two different things in two different places. A button only says it worked after the server confirmed it.

## Tasks, projects and teamwork

![The task board](docs/images/tasks.webp)

- **Tasks.** Give one a priority, files, and how hard to think about it. It can wait for other tasks, and it can need your review before it counts as finished. The board shows what is not assigned, waiting, running, your turn and finished.
- **Projects.** A folder with a description that everybody who works in it reads. A project can be active, on hold or done.
- **One sentence for many steps.** Press `/` and write "Create a new project called E-commerce Website. Assign Alex to the backend, Sarah to the frontend, and Daniel to testing." You see the plan first and can change it. Nothing happens before you agree.
- **Review.** What people hand in keeps its versions. Look at web pages in desktop or phone width, pictures, video, sound, Markdown, tables and code. Then approve it, ask for changes or reject it.
- **They help each other.** People can ask a colleague, hand over work, share a result, report what blocks them, ask you, and ask for a meeting. At first, handing work over needs your yes. You can change that.

![A sentence, and the plan made from it](docs/images/command.webp)

![A web page that somebody handed in, ready for your review](docs/images/review.webp)

**Ask a council.** Put one question to two to eight people at once, for example Claude, ChatGPT and Gemini. Each answers on its own, the answers stand side by side, and one click lets whoever had the best one do it. With **Blind comparison** you choose the best answer before you see who wrote it. The page **Meetings** counts whose answers you liked best, and so does a board on the wall next to the front desk.

![Three answers to one question, and which one was the best](docs/images/council.webp)

**Hold a meeting.** People come to the meeting room and speak in turn, for one to four rounds. Everyone hears what the others said, and the first one sums it up at the end.

![A meeting, with what was decided](docs/images/meeting.webp)

## Hire people

![Hiring somebody](docs/images/hire.webp)

Write in one sentence what they should do. A name and a job title are suggested from that. Or pick a common job, or hire the agents you already have in your `.claude/agents` folder.

You choose the AI behind them, the model, how hard they think and what they may do. You also choose the department, the desk, how they talk, their humour, their voice and their looks: hair, clothes, glasses, a hijab and more. Let somebody go, and their session and files stay. You find them under **People who left** and can bring them back.

## Your sessions

![All sessions on this computer, by folder](docs/images/sessions.webp)

The page **Sessions** has every session of Claude Code and Codex on this computer, sorted by folder. Search by title, branch or ID, or for words that were said in conversations held here.

- Give a session a desk, or put it away. Hide a folder, or show it again.
- If a session is still open somewhere else, you can watch it, and take it over when you want.
- Which ones get a desk by themselves is up to you. At first it is the six newest of each folder, from the last 30 days.

What happens to them:

- AgentVerse reads the sessions that Claude Code and Codex keep on this computer. It changes nothing in them before you write to somebody.
- Putting a session away, hiding a folder or letting an employee go never deletes a session or a file. They stay where they were, and can come back.
- A session that you go on with here can go on in a terminal later: the profile shows its ID, for `claude --resume` or `codex resume`.

## The office

**Walk, or look from above.** Press `V` for first person and `M` for the whole floor. The elevator goes to the other floors.

![The office in first person](docs/images/first-person.webp)

**Move the walls.** The page **Rooms** has a plan you can drag around, with undo. Every desk and counter on it shows who works there and on which AI. Add floors, team rooms, private offices, meeting rooms, a kitchen, a lounge or a recreation room, and give each a name and a colour.

![The plan of a floor](docs/images/rooms.webp)

**Day and night.** The light can follow the time where you are, or stay at day, evening or night.

![The front desk in the evening](docs/images/evening.webp)

**The sky shows how the work goes.** It is clear while all is well, clouds come up when somebody waits for you, it rains after something broke, and a rainbow appears once it is mended. You can also have it always clear, raining or snowing.

**Use what stands around.** Coffee machine, water cooler, fridge, sofas, ping-pong table, printer and bookshelf. The whiteboard opens your tasks, and the screens at your own desk show the company.

**Wait with a game.** The arcade machine in the recreation room has **Bug hunt**. Any AI can be the one who catches the bugs, each with its own best score. A yellow strip tells you when an agent needs you.

**Take photos.** `C` puts a camera in your hands. Fly wherever you want, press **Say cheese** and everybody turns to you, choose a look, and save the picture, as a postcard too. Your AIs are on it with their badges.

![The camera, with everybody waving](docs/images/photo.webp)

**Badges.** There are sixteen small ones to find. The first six are a tour: they lead you to the things worth trying first.

**Nonsense.** Press `E` and pick from the wheel: high five, fist bump, handshake, a pat on the back, coffee, applause, a wave, a slap, a paper ball, a spin on the chair, a dance. You see your hand land, and they answer in their own way, with one of five kinds of humour. `G` does the last one again. All of it stays in the game. The agent never hears of it.

![A slap, and what comes back](docs/images/gestures.webp)

## The phone

Everything that is not next to you happens on your phone: messages from people, requests, reviews and notifications. It looks up from the edge of the screen when something arrives, and `P` takes it out. Choose **Go to** to stand next to somebody instead. If you allow it in the settings, your browser tells you too when the office is in the background.

![A request on the phone](docs/images/phone.webp)

## The dashboard

No 3D needed. The dashboard at `/desk` can do everything the office can, on a real phone too.

![The overview](docs/images/overview.webp)

| Page | What is there |
| --- | --- |
| **Overview** | Who works on what, and what waits for you |
| **Sessions** | Every session on this computer |
| **Tasks**, **Projects** | The board, and the folders people work in |
| **Review** | Everything that was handed in |
| **Activity** | What happened, in order |
| **Meetings** | Meetings and councils with every word, and whose answers you liked best |
| **Usage** | Tokens and estimated cost by day, by person and by AI, and the longest tasks |
| **Rooms** | The plan of the office |
| **Settings** | Everything below |

![The dashboard and the office on a phone](docs/images/mobile.webp)

## Voice and sound

Hold `T` and speak to whoever is in front of you, or leave the microphone on. The answer comes from the agent's own session and is read aloud with that person's voice. It works with the voices and the speech recognition built into Chrome and Edge, or with OpenAI through your server. You can choose from 18 languages, among them Arabic and Hebrew.

Office sounds, effects, voices and music each have their own volume, and so has every person.

## Settings

| Part | What you can set |
| --- | --- |
| **Your AIs** | Connect them, see how much of a plan is used, and what each one can do |
| **Sessions** | Which sessions get a desk by themselves, and how many |
| **Company** | The name, whether handing work over needs your yes, whether only approved files are shared, what happens after a restart, a monthly budget with a notice at 80 and 100 percent, and when to tell you that somebody has nothing to do |
| **Graphics** | Low, Medium, High or Ultra, simpler by itself when it stutters, walls, time of day, weather, names, the cat, light or dark |
| **Sound and voice** | All of the above |
| **Controls** | Every key, mouse speed, first or third person, how the camera follows you |
| **Accounts** | Other people for this office: an owner may do everything, a manager works with the agents but cannot change keys, a viewer only looks |
| **You** | Your looks, your alerts and your password |

## Keys

| Key | What it does |
| --- | --- |
| `W` `A` `S` `D` or arrows, `Shift`, `Space` | Walk, run, jump |
| Mouse | Look around. Click into the office first |
| `E` | Interact with a person or a thing |
| `F` | Look at someone's five screens |
| `G` | The last gesture again, a high five at first |
| `T` | Hold it and speak to whoever is in front of you |
| `/` | Give a command, typed or spoken, or type a name to go there |
| `M` | See the office from above |
| `V` | First person on or off |
| `P` | Take out your phone |
| `C` | Take out the camera |
| `Esc` | Close something, or open the menu |

All keys can be changed. On a phone there is a stick for walking.

## What has been tried

The tests start the real AgentVerse, the real Claude Code and the real Codex, but the model behind them is a stand-in with fixed answers, so that they cost nothing and always run the same way. This is what that means for each tool:

| AI | Tested with | Not tried yet |
| --- | --- | --- |
| **Claude Code** | The real program, with a stand-in for the model | |
| **Codex** | The real program, with a stand-in for the model | |
| **Gemini CLI**, **GitHub Copilot**, **OpenCode**, **Qwen Code** | The tests use a stand-in program that speaks the same protocol. The real programs were tried by hand, from the first hello to a restart, with a stand-in for the model | Signing in with a real account |
| **Antigravity**, **Grok Build**, **Another agent** | A stand-in program that speaks the same protocol | The real program |
| **Claude API**, **OpenAI API**, **Gemini API**, **Grok API**, **DeepSeek API**, **Mistral API**, **OpenRouter**, **Ollama**, **Another server** | A stand-in server that speaks the same protocol, and that refuses what the real one refuses | A real key |
| **OpenAI voices and speech recognition** | A stand-in server | A real key |

The pictures on this page show the real app. The people in them are connected to the same stand-ins, so their words were written for the picture.

## Before you rely on it

- **Agents act on your computer.** A command that an agent runs can do whatever your own account can do. Start with **Ask before every change** and with folders that are under version control. [Security](docs/SECURITY.md)
- **Agents cost money, or use up your plan.** The dashboard shows tokens and an estimate from list prices. You can set a monthly budget, after which waiting tasks no longer start. Set a limit with your provider as well, because an estimate is not a bill.
- **Your sign-ins are for you.** Anthropic does not let products offer a claude.ai login to others without approval. If other people use your office, use an API key.
- **Memory.** Each person who runs on Claude Code is a program of its own while they work, and starts at about 150 MB. Sessions that rest need nothing.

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
| `docs` | [Architecture](docs/ARCHITECTURE.md), [the AIs](docs/AGENTS.md), [security](docs/SECURITY.md) |

Another program that speaks the Agent Client Protocol, or another server that speaks Chat Completions, is one entry in a list. Everything else is one adapter. [How that works](docs/ARCHITECTURE.md#adding-a-tool)

AgentVerse is an independent project. It is not made or endorsed by Anthropic, OpenAI, Google, GitHub, xAI, DeepSeek, Mistral, Alibaba, OpenRouter, Ollama or the makers of OpenCode. Their names say which AI somebody stands for. The characters and badges are drawn for this game.
