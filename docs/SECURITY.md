# Security

AgentVerse gives AI agents access to files and a shell. Read this before you let anyone else in or open it to a network.

## What an agent can reach

- The file tools stay inside the project folder.
- **Commands do not.** They run as the user who started AgentVerse and can read, change and delete whatever that user can. The setting **Ask before every change** shows you each command first. **Do everything without asking** means exactly that.
- Text that an agent reads, such as a web page, an issue or a file, can contain instructions meant to mislead it. Permission requests are your protection against that, so read them.
- Keys and passwords in the environment of the server are removed before a command runs. This is done by name (`*_KEY`, `*_TOKEN`, `*_SECRET`, `*_PASSWORD` and similar), so do not hide secrets under other names.

For work you do not want to watch, run AgentVerse in a container or a virtual machine, and mount only the projects it needs.

## Your sessions

AgentVerse reads the sessions that Claude Code and Codex keep on this computer, so that you can see them. **Everybody with an account in your office can read those that have a desk**, viewers too, with everything that was said. Managers and owners also see the list of all the others and can give them a desk. Before you let others in, hide the folders that are not for them on the page **Sessions**, or turn sessions off under **Settings, Sessions**.

Files that you attach to messages are stored in `data/attachments`, and agents get their path.

## Accounts

- The first account is the owner. If the server can be reached from other computers, creating it needs a code that is printed in the server's terminal.
- **Viewers** can look. **Managers** can direct agents, which means they can run commands on the server. **Owners** can also change keys and accounts. Every request is checked on the server, not only in the interface.
- Passwords are stored as scrypt hashes. Sign-ins last 30 days, are kept as hashes and can be ended. Wrong passwords slow down further attempts.
- The session cookie is `HttpOnly` and `SameSite=Strict`. Requests and live connections from other sites are refused, and a local server only answers to `localhost`.

## Keys

- Provider keys stay on the server. The browser only ever sees the last four characters.
- Keys entered in the app are encrypted in the database with AES-256-GCM. The encryption key is `AGENTVERSE_SECRET`, or `data/secret.key` when you set none. Back it up together with the database, but not in the same place.
- The log hides fields that hold keys, passwords, tokens and cookies.

## Pages made by agents

HTML that an agent hands in runs in a sandboxed frame on a signed address that expires. It has no access to your session, no storage and no network.

## Opening it to other computers

AgentVerse listens on `127.0.0.1` by default. To reach it from elsewhere:

1. Put a reverse proxy with HTTPS in front, for example Caddy or nginx. The proxy has to pass on WebSockets. Without HTTPS, passwords travel in the clear and browsers refuse the microphone.
2. Set `SECURE_COOKIES=true`, `TRUST_PROXY=true` and `ALLOWED_ORIGINS=https://your.address`.
3. Keep `HOST=127.0.0.1` if the proxy runs on the same computer. Otherwise set `HOST=0.0.0.0` and let the firewall admit only the proxy.
4. Turn on `TRUST_PROXY` only behind a proxy. Without one, visitors could fake their address and get around the limit on wrong passwords.

A VPN such as Tailscale or WireGuard is simpler and safer than opening it to the whole internet.

## What leaves your computer

- What agents work on goes to the provider they run on. Sessions that only sit at their desks send nothing.
- When you switch a conversation to another AI and bring it along, what was said and done so far goes to the provider of the new one. A council sends the question to everybody who takes part.
- With Ollama, and with other servers on your own computer, the words of the agent stay on it.
- When you ask for a better name and title for somebody you hire, the description goes to the AI you chose. The first suggestion is made on your server.
- Your own commands are read by rules on your server first. What the rules do not understand goes to a connected provider, if there is one.
- If you choose browser speech recognition, Chrome and Edge send your voice to their makers. With OpenAI speech, it goes from your server to OpenAI.
- AgentVerse itself sends nothing else and has no telemetry. Agent programs such as Claude Code have settings of their own for that.
