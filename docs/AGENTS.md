# The AIs behind the people

Everybody in the office is a profile (name, looks, desk) plus one session with an AI such as Claude Code or Codex. AgentVerse can only show and control what that AI offers, and it says so when something is not possible. **Settings, Your AIs** has a card for each of them: whether it is ready, how to connect it, and what works with it.

## Which ones there are

| AI | With your own account | With an API key |
| --- | --- | --- |
| **Claude** | **Claude Code**, with a paid Claude plan or a Console account | **Claude API** |
| **ChatGPT** | **Codex**, with your ChatGPT account | **OpenAI API** |
| **Gemini** | **Antigravity**, with your Google account, also a free one. **Gemini CLI**, with a company licence | **Gemini API**. Gemini CLI uses the same key |
| **Copilot** | **GitHub Copilot**, with your Copilot plan | |
| **OpenCode** | **OpenCode**, which brings free models along, and works with the accounts you connect to it | |
| **Grok** | **Grok Build**, with your Grok plan | **Grok API**. Grok Build uses the same key |
| **DeepSeek** | | **DeepSeek API** |
| **Mistral** | | **Mistral API** |
| **OpenRouter** | | **OpenRouter**, one key for models from almost every maker |
| **Qwen** | **Qwen Code**, with the models you connect to it | |
| **Ollama** | No account and no key: open models on your own computer | |
| **Something else** | **Another agent**: any program that speaks the Agent Client Protocol | **Another server**: anything that speaks Chat Completions |

An account means a plan you already pay for or a free sign-in. A key is paid by what you use.

## What works with which

| | Claude Code | Codex | Models with a key, and Ollama | Agent programs: Antigravity, Gemini CLI, Copilot, OpenCode, Grok Build, Qwen Code and others |
| --- | --- | --- | --- | --- |
| Shows the sessions that are on this computer | yes | yes | its own | its own |
| Files and commands | yes | yes | yes | yes |
| Asks for permission | yes | yes | yes | yes |
| Interrupt | yes | yes | yes | yes |
| Pause between two steps | yes | no | yes | no |
| Answers questions while it works | yes | yes | yes | after its turn |
| Another model | yes | yes | yes | where the program can |
| Effort | yes | yes | yes | where the program can |
| Hands its conversation to another AI | yes | yes | yes | yes |
| Continues after a restart | yes | yes | yes | where the program can |
| Watch a session that runs elsewhere | yes | no | no | no |
| Subagents | yes | yes | no | its own, unseen |
| Searches the web | yes | yes | Claude, OpenAI and Gemini 3 or newer | yes |

## Who is who

Every AI has a badge, and its lead at the front desk a head of their own. The same badge hangs over their counter, is worn on the chest by everybody who works with that AI, and shows on name tags, in lists and in chats.

- **The sign and the colour say which AI it is:** a rising sun for Claude, a speech bubble for ChatGPT, twin stars for Gemini, a plane for Copilot, curly braces for OpenCode, a planet for Grok, an anchor for DeepSeek, the wind for Mistral, a signpost for OpenRouter, a house for Ollama, a paper lantern for Qwen.
- **The outline says how it runs:** a square for a program on this computer, a circle for models that are called with a key.

The badges are drawn for this game and are not the logos of the companies. Those are trademarks, and most makers ask for permission before somebody builds them into a product.

## Changing the AI or the model

Every conversation has a button that says what this person runs on. It opens **Switch the AI**: the AI, the model and how hard it thinks. In the message box, `/ai gemini` opens the same with Gemini chosen already, and `/model` changes the model at once.

- **Another model of the same AI** goes on in the same session.
- **Another AI** gets a new session in the same folder. With **Bring the conversation along** it is told what was said and done until now, with the middle left out when that is very long. Files are not touched. The old session stays where it was, and the history of the conversation leads back to it.
- Somebody you hired keeps their name, job and desk. For a session, somebody new sits down in the same room. At the front desk, the lead of the other AI goes on with it.

## Three kinds of people

**Leads** stand at the front desk, one for every AI that was connected. They are for talking: ask them anything, in the way you would ask in the terminal. They also know the office. A lead can list your folders and sessions, read what happened in one, begin a new one, hire somebody and hand over work. When you tell a lead to call somebody, that happens at once. When it is the lead's own idea to hire or to begin a session, you are asked first.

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

## Claude Code

This is the real program. AgentVerse starts one program per person who works, through the [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk/overview), which installs a matching version by itself.

**Sign in, for your own use.** In the AgentVerse folder:

```
npm run claude
```

Type `/login` and follow the steps. On Windows you can double-click **Claude sign-in** in the folder `windows` instead. You need a paid Claude plan or a Console account: the free plan [does not include Claude Code](https://code.claude.com/docs/en/setup#authenticate). If you already use Claude Code on this computer, you are signed in already. The work done here then counts towards the limits of your Claude plan, like any other use of Claude Code. Anthropic explains how that works in its [help centre](https://support.claude.com/en/articles/15036540).

**Or use an API key.** Enter an [Anthropic API key](https://platform.claude.com/settings/keys) under **Settings, Your AIs, Claude**. This is the way to go when other people use your office: Anthropic does not allow products to offer claude.ai login to others [unless that was approved](https://code.claude.com/docs/en/agent-sdk/overview).

`ANTHROPIC_API_KEY` in the `.env` file is on purpose not passed on to Claude Code. Claude Code would prefer the key over your sign-in, and you would pay for API use without noticing. A key that is set in the terminal where you start AgentVerse is passed on, just as it is when you start Claude Code there.

**On Windows,** install [Git for Windows](https://git-scm.com/downloads/win) so that Claude Code can use Bash. Without it, commands run in PowerShell.

**What your project already has applies here too:** `CLAUDE.md`, skills, hooks, permission rules and MCP servers, from the project and from your own Claude Code settings. Agents from `.claude/agents` can be hired as they are.

## Codex

This is OpenAI's own Codex program. AgentVerse talks to it through its app server, the way editors do.

- **A Codex you already have** is used as it is, with your sign-in, your settings and your sessions.
- **No Codex yet?** Choose **Install Codex** on its card. It goes into AgentVerse's data folder and needs about 500 MB.
- **Sign in** with the button. A page of OpenAI opens in your browser. AgentVerse never sees your password.

Codex keeps its own rules for what may happen without asking. AgentVerse chooses the one that fits your setting, and shows you every question that Codex asks.

The connection was made for version 0.180 and newer.

## Models with a key

Claude API, OpenAI API, Gemini API, Grok API, DeepSeek API, Mistral API and OpenRouter. Here the model only thinks. AgentVerse runs the agent loop and the tools itself: reading, searching, writing and editing files, and running commands. Claude, OpenAI and Gemini also search the web with their own search. The conversation is stored in the database of your office.

Paste the key on the card of the AI, or put it in the `.env` file:

| | Where you get a key | In `.env` |
| --- | --- | --- |
| Claude API | <https://platform.claude.com/settings/keys> | `ANTHROPIC_API_KEY` |
| OpenAI API | <https://platform.openai.com/api-keys> | `OPENAI_API_KEY` |
| Gemini API | <https://aistudio.google.com/apikey> | `GEMINI_API_KEY` |
| Grok API | <https://console.x.ai> | `XAI_API_KEY` |
| DeepSeek API | <https://platform.deepseek.com/api_keys> | `DEEPSEEK_API_KEY` |
| Mistral API | <https://console.mistral.ai/api-keys> | `MISTRAL_API_KEY` |
| OpenRouter | <https://openrouter.ai/settings/keys> | `OPENROUTER_API_KEY` |

Every person can use another model. On Gemini 3 and newer, Google Search works beside the office's own tools. If your key may not do that, the office goes on without it.

## Agent programs

Antigravity, Gemini CLI, GitHub Copilot, OpenCode, Grok Build and Qwen Code are programs of their own that speak the [Agent Client Protocol](https://agentclientprotocol.com). AgentVerse starts them, shows what they do, puts their questions to you and reads and writes files for them. Your own settings for each program apply.

- **Install** is a button on the card for all of them except Antigravity, which has an installer of its own. The card shows its command. What the button installs goes into AgentVerse's data folder. A program you already have is used first.
- **Sign in** is a button for Antigravity, Copilot and Grok Build. A page of Google, GitHub or xAI opens in your browser. AgentVerse never sees your password, and the program keeps the sign-in in your own user folder.
- **Gemini with a Google account:** personal accounts moved from Gemini CLI to Antigravity in June 2026. Gemini CLI still works with an API key or a company licence. A key saved under Gemini API opens it too, and one saved under Grok API opens Grok Build.
- **Somewhere else?** `ANTIGRAVITY_PATH`, `GEMINI_CLI_PATH`, `COPILOT_CLI_PATH`, `OPENCODE_PATH`, `GROK_CLI_PATH` and `QWEN_CODE_PATH` name a program that is not on your `PATH`.
- **Any other agent:** put its command in the `.env` file, such as `ACP_COMMAND=goose acp`, and restart.
- The office lends them its own tools (asking a colleague, handing work over) through a small MCP server that only this computer can reach.

## Models on your own computer

With [Ollama](https://ollama.com) nothing leaves your computer and nothing costs anything.

1. Install Ollama and start it.
2. Get a model that can use tools: `ollama pull gpt-oss:20b`
3. Give it room to remember: set `OLLAMA_CONTEXT_LENGTH=64000` before you start Ollama. With less, it forgets the beginning of its own work.

The office finds it at `http://localhost:11434/v1`. Another address goes on its card, or into `OLLAMA_BASE_URL`.

LM Studio, vLLM and everything else that offers `/v1/chat/completions` with tool calling and streaming goes under **Something else**. Enter its address there.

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

Every agent, whichever AI it runs on, gets a few more from the office: see colleagues, ask one of them, hand over a task, ask for a meeting, hand in a result, report a blocker. Everything you see between people comes from these, or from your own commands. In **Settings, Company** you decide whether handing over work and meetings need your approval, and whether files have to be approved before others get them.

## When something does not work

- `npm run doctor`, with AgentVerse stopped, checks Node.js, the port, the database and every AI.
- **Claude Code is not signed in:** `npm run claude`, then `/login`.
- **Claude Code or Codex does not start:** set `CLAUDE_CODE_PATH` or `CODEX_PATH` to one you installed yourself.
- **A session is missing:** use **Look again** on the page **Sessions**. If Claude Code keeps its files somewhere else, set `CLAUDE_CONFIG_DIR` before you start AgentVerse. For Codex it is `CODEX_HOME`.
- **Somebody hangs:** open the profile and choose **Restart**. The program is started again with the same session.
