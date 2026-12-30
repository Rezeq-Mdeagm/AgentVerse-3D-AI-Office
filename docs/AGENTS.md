# The tools behind the people

Everybody in the office is a profile (name, looks, desk) plus one session in a tool such as Claude Code or Codex. AgentVerse can only show and control what that tool offers, and it says so when something is not possible. **Settings, Tools and keys** lists for each of them what works.

| | Claude Agent | Codex | Claude API | OpenAI API | Gemini API | Gemini CLI and other ACP agents | Other |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Shows the sessions on this computer | yes | yes | its own | its own | its own | its own | its own |
| Files and commands | yes | yes | yes | yes | yes | yes | yes |
| Asks for permission | yes | yes | yes | yes | yes | yes | yes |
| Interrupt | yes | yes | yes | yes | yes | yes | yes |
| Pause between two steps | yes | no | yes | yes | yes | no | yes |
| Answers questions while it works | yes | yes | yes | yes | yes | after its turn | yes |
| Effort | yes | yes | yes | yes | yes | no | yes |
| Continues after a restart | yes | yes | yes | yes | yes | where the program can | yes |
| Watch a session that runs elsewhere | yes | no | no | no | no | no | no |
| Subagents | yes | yes | no | no | no | its own, unseen | no |
| Searches the web | yes | yes | yes | yes | yes, Gemini 3 and newer | yes | no |

## Who is who

Every tool has a crest, and its lead at the front desk a head of their own. The colour and outline say which family of models somebody works with: an arch for Claude, a square for GPT, a shield for Gemini. The sign says how it runs: a prompt for a program in a terminal, a bolt for a model called through its API. People wear their crest on their chest, and it shows on their badge photo and name tag. The crests are drawn for this game and are not the logos of the companies.

## Three kinds of people

**Leads** stand at the front desk, one for every tool that is ready. They are for talking: ask them anything, in the way you would ask in the terminal. They also know the office. A lead can list your folders and sessions, read what happened in one, begin a new one, hire somebody and hand over work. When you tell a lead to call somebody, that happens at once. When it is the lead's own idea to hire or to begin a session, you are asked first.

**Sessions** sit in the room of their folder. Each stands for one conversation in Claude Code or Codex, and carries its title. While nobody writes to them they rest, and need no memory.

**Employees** are the ones you hired. They have a job, instructions, a model, an effort and rules for permission. They keep all of that when they begin a new session.

## Sessions on this computer

AgentVerse looks for sessions when it starts, and again every few seconds while somebody has the office open.

- **One folder, one room.** Sessions in a worktree that Claude Code made belong to the room of the project. A folder without sessions gets a room when you add one for it.
- **Who gets a desk by itself:** the latest six sessions of a folder, when they are not older than 30 days, and at most 60 in the whole office. The first two numbers are under **Settings, Sessions**, where you can also turn it off. Everything else is on the page **Sessions**, one click away from a desk. People you have worked with here always keep their desk.
- **Sessions that a program made** through an SDK are listed, but nobody sits down for them.
- **Folders that do not exist any more** are listed as well. Their sessions cannot go on.
- **Open somewhere else?** A session that is open in a terminal or an editor is watched: you see what it does, message by message, and AgentVerse never writes to it. You can ask questions, which are answered from a copy, so the running program is not disturbed. **Continue here** takes it over. Close it in the other program first, because two programs writing to one session mix up its history.
- **Back to the terminal:** the profile shows the session ID. `claude --resume <id>` or `codex resume <id>` in the same folder goes on with it. Disconnect it in the office first.

Sessions in the cloud, such as Claude Code on the web, are not stored on your computer and do not appear.

## Claude Agent

This is Claude Code itself. AgentVerse starts one program per person who works, through the [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk/overview), which installs a matching version by itself.

**Sign in, for your own use.** In the AgentVerse folder:

```
npm run claude
```

Type `/login` and follow the steps. On Windows you can double-click **Claude sign-in** in the folder `windows` instead. You need a paid Claude plan or a Console account: the free plan [does not include Claude Code](https://code.claude.com/docs/en/setup#authenticate). If you already use Claude Code on this computer, you are signed in already. The work done here then counts towards the limits of your Claude plan, like any other use of Claude Code. Anthropic explains how that works in its [help centre](https://support.claude.com/en/articles/15036540).

**Or use an API key.** Enter an [Anthropic API key](https://platform.claude.com/settings/keys) under **Settings, Tools and keys, Claude Agent**. This is the way to go when other people use your office: Anthropic does not allow products to offer claude.ai login to others [unless that was approved](https://code.claude.com/docs/en/agent-sdk/overview).

`ANTHROPIC_API_KEY` in the `.env` file is on purpose not passed on to Claude Agent. Claude Code would prefer the key over your sign-in, and you would pay for API use without noticing. A key that is set in the terminal where you start AgentVerse is passed on, just as it is when you start Claude Code there.

**On Windows,** install [Git for Windows](https://git-scm.com/downloads/win) so that Claude Code can use Bash. Without it, commands run in PowerShell.

**What your project already has applies here too:** `CLAUDE.md`, skills, hooks, permission rules and MCP servers, from the project and from your own Claude Code settings. Agents from `.claude/agents` can be hired as they are.

## Codex

This is OpenAI's own Codex program. AgentVerse talks to it through its app server, the way editors do.

- **A Codex you already have** is used as it is, with your sign-in, your settings and your sessions.
- **No Codex yet?** Choose **Install Codex** in the settings. It goes into AgentVerse's data folder and needs about 500 MB.
- **Sign in** with the button. A page of OpenAI opens in your browser. AgentVerse never sees your password.

Codex keeps its own rules for what may happen without asking. AgentVerse chooses the one that fits your setting, and shows you every question that Codex asks.

The connection was made for version 0.180 and newer.

## Claude API and OpenAI API

Here the model only thinks. AgentVerse runs the agent loop and the tools itself: reading, searching, writing and editing files, running commands, and the provider's own web search. The conversation is stored in the database of your office.

Enter the key under **Settings, Tools and keys**, or put `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` in the `.env` file. Every person can use another model.

## Gemini API

The same kind of agent as the two above: the model thinks, AgentVerse runs the tools. Create a key in [Google AI Studio](https://aistudio.google.com/apikey) and enter it under **Settings, Tools and keys**, or put `GEMINI_API_KEY` in the `.env` file. On Gemini 3 and newer, Google Search works beside the office's own tools. If your key may not do that, the office goes on without it.

## Gemini CLI, GitHub Copilot CLI, OpenCode and other agents

These are programs of their own that speak the [Agent Client Protocol](https://agentclientprotocol.com). AgentVerse starts them, shows what they do, puts their questions to you and reads and writes files for them. Your own settings for each program apply.

- Install the program, run it once in a terminal and sign in. It is found on your `PATH`. `GEMINI_CLI_PATH`, `COPILOT_CLI_PATH` and `OPENCODE_PATH` name it when it is somewhere else.
- A Gemini API key saved in the office also signs Gemini CLI in. Note that Google moved the free tier of Gemini CLI to Antigravity CLI in June 2026; a paid key or plan still works.
- Any other agent: put its command in the `.env` file, such as `ACP_COMMAND=goose acp`, and restart.
- The office lends them its own tools (asking a colleague, handing work over) through a small MCP server that only this computer can reach.

## Other servers

Everything that offers `/v1/chat/completions` with tool calling and streaming. For [Ollama](https://ollama.com):

1. `ollama pull` a model that supports tools.
2. Enter `http://localhost:11434/v1` as the server address. Ollama needs no key.
3. Choose the model when you hire somebody.

Small local models often call tools clumsily. You will see that on the screens.

## What agents may do

For each person:

| Setting | Files | Commands |
| --- | --- | --- |
| Read and plan only | proposes | proposes |
| Ask before every change | asks | asks |
| Edit files freely, ask before commands | free | asks |
| Do everything without asking | free | free |

The file tools of AgentVerse refuse paths outside the project folder, also through links. Commands have no such limit: they can reach whatever your own account can reach. See [Security](SECURITY.md).

## Tools for working together

Every agent, whichever tool it runs on, gets a few more from the office: see colleagues, ask one of them, hand over a task, ask for a meeting, hand in a result, report a blocker. Everything you see between people comes from these, or from your own commands. In **Settings, Company** you decide whether handing over work and meetings need your approval, and whether files have to be approved before others get them.

## When something does not work

- `npm run doctor`, with AgentVerse stopped, checks Node.js, the port, the database and every tool.
- **Claude Agent is not signed in:** `npm run claude`, then `/login`.
- **Claude Code or Codex does not start:** set `CLAUDE_CODE_PATH` or `CODEX_PATH` to one you installed yourself.
- **A session is missing:** use **Look again** on the page **Sessions**. If Claude Code keeps its files somewhere else, set `CLAUDE_CONFIG_DIR` before you start AgentVerse. For Codex it is `CODEX_HOME`.
- **Somebody hangs:** open the profile and choose **Restart**. The program is started again with the same session.
