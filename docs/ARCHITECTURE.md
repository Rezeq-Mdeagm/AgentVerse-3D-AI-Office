# Architecture

```mermaid
flowchart LR
  subgraph Browser
    game[3D engine] --- state[(office state)]
    ui[Interface] --- state
    sound[Sound and voice] --- state
  end
  subgraph Server
    http[HTTP and WebSocket]
    orch[Orchestration]
    lib[Library]
    sess[Sessions]
    live[Live events]
    prov[Adapters]
    db[(Postgres)]
  end
  state <--> http
  http --> orch --> sess --> prov
  lib --> orch
  prov --> lib
  prov --> sess --> live --> http
  orch --> live
  live --> db
  orch --> db
  prov --> agents[Claude Code, Codex, agents that speak ACP, models with a key, local models]
```

Seven parts, and none of them knows how another one works inside.

| Part | Where | Job |
| --- | --- | --- |
| 3D engine | `apps/web/src/game` | Floor plan, people, camera, physics. Reads the office state, never talks to the server |
| Orchestration | `apps/server/src/orchestration` | People, rooms, floors, tasks, hand-overs, meetings, deliverables, commands |
| Library | `apps/server/src/orchestration/library.ts` | Finds the sessions that tools keep on this computer, and gives them rooms and desks |
| Sessions | `apps/server/src/sessions` | One runtime per person: start, stop, reconnect, permission, status |
| Live events | `apps/server/src/events`, `http/hub.ts` | Stores what happens, in order, and streams it |
| Storage | `apps/server/src/db` | Postgres, built in (PGlite) or your own. Migrations run at start |
| Sound and voice | `apps/web/src/audio`, `apps/server/src/voice` | Office sounds, speech in both directions |

`apps/server/src/office.ts` is the only file that wires them together.

## Who is in the office

Everybody is an `Employee` with one of three roles.

- **`lead`**: one per tool that was ready once. The registry reports when a tool becomes ready, and the office adds the lead. When it stops working the lead stays, because a conversation with them should not disappear, and says in the chat what is missing.
- **`session`**: one per stored session with a desk. The library decides who that is: the ones you picked or worked with, then the latest of every folder. Their history is read from the tool when you open them for the first time, and written to the event log with the times at which it happened and the mark `past`.
- **`staff`**: the ones you hired.

A room of the kind `project` stands for a folder. `people.ts` finds a free place for it and builds another floor when there is none.

Nothing here is written to the files of a tool, with one exception: a title you change is stored where the tool keeps its titles.

## From a model to a monitor

1. An adapter turns the stream of its tool into `ProviderEvent`s: text, a tool call being written, output, a file change, a plan, a subagent that comes or goes.
2. `SessionManager` keeps the state of the session, works out the status and asks you for permission when that is needed.
3. `Live` writes finished events to the `events` table and then sends them. Streaming text is not stored, it goes straight to the browsers that look at that person.
4. `Hub` merges everything that happens within 40 milliseconds into one message per kind.
5. The browser applies what arrived in one step, and waits longer between steps when drawing takes long.
6. The 3D office and the dashboard draw from the same state.

When you switch the AI of a conversation, `SessionManager.switchTo` opens a new session for the other one in the same folder. It remembers the old session in `continues`, and sends what was said and done so far together with your next message (`sessions/transcript.ts`).

The status of a person is calculated in one place, `packages/shared/src/status.ts`, from what the tool does. Animations follow the status. That is why nobody types when nothing is being written.

## Tasks

`TaskBoard` keeps one queue per person. The most urgent task goes first, tasks that depend on others wait, and an urgent task interrupts the current one, which continues afterwards. A task is done when the agent's turn ended well, or when you approved the result if you asked for that.

Repeating background work (idle check, resting sessions, budget, cleaning up) runs through a small job table in Postgres.

## Councils and scores

`Meetings` asks everybody in a council the same question at the same time. In a blind one the interface shows the answers under letters, in an order that gives nothing away, until you have chosen the best. The choice is stored with the meeting, together with the AI that gave the answer at that time. `GET /api/scores` counts them.

## Restarts and several servers

Sessions belong to the server process, not to a browser. When the server stops, open sessions are remembered and connected again at the next start. Work that was cut off is marked, and continues by itself only if you turned that on. Leads and sessions that nobody has written to for 20 minutes are closed to save memory, and open again with the next message.

Exactly one server runs the agents of an office. With the built-in database it holds an open local socket as a claim, with your own Postgres a lease in the database. A second server on the same data stops with a message. With `REDIS_URL` it stays instead: it shows the office, passes requests on through Redis, and takes over when the lease runs out.

## The office in 3D

The floor plan is data (`floors` and `rooms` in the database). `game/world/plan.ts` turns one floor into walls, doors, furniture, seats and a grid for finding the way. Only the floor you are on is built. Everything is modelled in code, so there are no asset files to load and rooms can change at any time.

What keeps it fast:

- What agents do with each other and with tools is played out by `engine/teamwork.ts`, always from events that really happened.
- Furniture, walls, desks, tools and sticky notes are drawn as instances: one draw call per kind.
- Distant desks and people use simpler shapes and update less often.
- A fixed number of canvases serves all monitors. Only nearby ones are live, and at most one is painted per frame.
- The 3D part is a separate download. The dashboard never loads it.
- `PerformanceMonitor` lowers the resolution first and the quality level second, and goes back up when there is room again.

**Gestures** (`engine/fun.ts`) are a table: what you do, what the other person does, how far apart you stand, and when your hands meet. The point where they meet is calculated first, and both arms reach for it (`character/pose.ts`). Sound and flash wait for that moment.

**The world around it.** `engine/weather.ts` decides what the sky does, and `scene/Sky.tsx` and `scene/Outside.tsx` draw it. The cat (`engine/cat.ts`) has a small life of its own and goes to whoever has waited longest. `engine/photo.ts` holds the camera and develops the pictures. The rules of the arcade game are in `arcade.ts`, without anything that draws, so that they can be tested. None of this is stored on the server or told to an agent.

## Adding a tool

Two kinds need no code, only an entry in a list: a program that speaks the Agent Client Protocol goes into `providers/acp/presets.ts`, and a server that speaks Chat Completions into `providers/chat-providers.ts`. Everything else is an adapter of its own:

1. Write a class that implements `AgentProvider` in `apps/server/src/providers/types.ts`. `check()` has to look at the real thing and say honestly whether it works. `lead` says who stands at the front desk for it.
2. `open()` returns an `AgentSession`. Translate the stream of the tool into `ProviderEvent`s and call `ctx.approve()` before anything that needs permission. If your tool has no agent loop of its own, build on `providers/loop`: then you only write the part that talks to the model.
3. If it keeps sessions on the computer, add `existingSessions()` and `readPast()`. Rooms, desks and the list of sessions follow from that.
4. Declare `capabilities` truthfully. The interface hides controls that a tool does not support.
5. Register it in `providers/registry.ts`.

Every new one also needs a name and a family in `packages/shared/src/ais.ts` and a badge in `packages/shared/src/crests.ts`. The cards, signs, name tags and lists follow from that. `packages/shared/test` checks that none is forgotten. Draw the badge yourself: logos are trademarks.

`providers/api-providers.ts` with `providers/loop` is the shortest example, `providers/codex` one that talks to a program. `apps/server/test/api-providers.test.ts` shows how to test an adapter against a fake server.

## Tests

- `npm test` runs the server for real, with a database in memory and local stand-ins for the models. The Claude Code tests start the real program. With `CODEX_PATH` the Codex tests start the real Codex as well. No test uses an account.
- With `TEST_DATABASE_URL` and `TEST_REDIS_URL` the same tests run on real services, and a test with two servers is added.
- `npm run e2e` plays one day in the office in Chromium, against the production build. `e2e/world.ts` first makes a computer on which somebody has worked with Claude Code for a while, and `e2e/stand-in.ts` holds what the model says.
