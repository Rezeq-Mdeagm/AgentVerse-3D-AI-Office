# Connecting agents

An employee is a profile (name, job, personality, desk) plus one session in an agent runtime. AgentVerse can only show and control what that runtime offers, and it says so when something is not possible. **Settings, Agents and keys** lists for every provider what works.

| | Claude Agent | Claude API | OpenAI | Other | Demo |
| --- | --- | --- | --- | --- | --- |
| Files and commands | yes | yes | yes | yes | yes, scripted |
| Asks for permission | yes | yes | yes | yes | yes |
| Interrupt, pause between steps | yes | yes | yes | yes | yes |
| Answers questions while it works | yes | yes | yes | yes | yes |
| Continues after a restart | yes | yes | yes | yes | starts anew |
| Change the model in a running session | yes | yes | yes | yes | no |
| Connect a session started elsewhere | yes | no | no | no | no |
| Searches the web | yes | yes | yes | no | no |

## Claude Agent

This is Claude Code itself. AgentVerse starts one Claude Code program per employee through the [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk/overview), which installs a matching version by itself.

**Sign in, for your own use.** In the AgentVerse folder:

```
npm run claude
```

Type `/login` and follow the steps. You need a paid Claude plan or a Console account: the free plan [does not include Claude Code](https://code.claude.com/docs/en/setup#authenticate). If you already use Claude Code on this computer, you are signed in already. Work of your employees then counts towards the limits of your Claude plan, like any other use of Claude Code. Anthropic explains how that works in its [help centre](https://support.claude.com/en/articles/15036540).

**Or use an API key.** Enter an [Anthropic API key](https://platform.claude.com/settings/keys) under **Settings, Agents and keys, Claude Agent**. This is the way to go when other people use your office: Anthropic does not allow products to offer claude.ai login to others [unless that was approved](https://code.claude.com/docs/en/agent-sdk/overview).

`ANTHROPIC_API_KEY` in the `.env` file is on purpose not passed on to Claude Agent. Claude Code would prefer the key over your sign-in, and you would pay for API use without noticing. A key that is set in the terminal where you start AgentVerse is passed on, just as it is when you start Claude Code there.

**On Windows,** install [Git for Windows](https://git-scm.com/downloads/win) so that Claude Code can use Bash. Without it, commands run in PowerShell.

**What your project already has applies here too:** `CLAUDE.md`, skills, hooks, permission rules and MCP servers, from the project and from your own Claude Code settings.

### Sessions you started somewhere else

Claude Code stores every session on your computer, in `~/.claude/projects`. AgentVerse reads that list. In an employee's file, choose **Connect an existing session**, and then:

- **Watch.** AgentVerse follows the stored session about every second and a half and shows it on the screens. It never writes to it. You can ask questions: they are answered from a copy, so the running program is not disturbed. Text appears message by message here, because only the program that owns the session sees every letter.
- **Take over.** The session continues inside AgentVerse, with everything said so far. Close it in the terminal first.

It works the other way round as well. The profile of an employee shows the session ID, and `claude --resume <id>` in the project folder continues it in a terminal. Disconnect the employee first.

Sessions in the cloud, such as Claude Code on the web, are not stored on your computer and do not appear in the list.

## Claude API and OpenAI

Here the model only thinks. AgentVerse runs the agent loop and the tools itself: reading, searching, writing and editing files, running commands, and the provider's own web search. The conversation is stored in the database of your office.

Enter the key under **Settings, Agents and keys**, or put `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` in the `.env` file. Each employee can use another model.

## Other servers

Everything that offers `/v1/chat/completions` with tool calling and streaming. For [Ollama](https://ollama.com):

1. `ollama pull` a model that supports tools.
2. Enter `http://localhost:11434/v1` as the server address. Ollama needs no key.
3. Choose the model for the employee.

Small local models often call tools clumsily. You will see that on the screens.

## Demo

A script, not a model. It writes real files and runs real commands in the project folder, so permissions, screens, reviews and teamwork behave as they do with a real agent. It cannot do the task you give it, and says so. Its events carry a mark in the database, and every place in the app shows **demo**.

## What agents may do

For each employee:

| Setting | Files | Commands |
| --- | --- | --- |
| Read and plan only | proposes | proposes |
| Ask before every change | asks | asks |
| Edit files freely, ask before commands | free | asks |
| Do everything without asking | free | free |

The file tools of AgentVerse refuse paths outside the project folder, also through links. Commands have no such limit: they can reach whatever your own account can reach. See [Security](SECURITY.md).

## Tools for working together

Every agent, whichever provider it runs on, gets a few tools from the office: see colleagues, ask one of them, hand over a task, ask for a meeting, hand in a result, report a blocker. Everything you see between employees comes from these tools, or from your own commands. In **Settings, Company** you decide whether handing over work and meetings need your approval, and whether files have to be approved before others get them.

## When something does not work

- `npm run doctor`, with AgentVerse stopped, checks Node.js, the port, the database and every provider.
- **Claude Agent is not signed in:** `npm run claude`, then `/login`.
- **Claude Code does not start:** set `CLAUDE_CODE_PATH` to a Claude Code you installed yourself.
- **An employee hangs:** open the profile and choose **Restart**. The program is started again with the same session.
