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
    sess[Sessions]
    live[Live events]
    prov[Provider adapters]
    db[(Postgres)]
  end
  state <--> http
  http --> orch --> sess --> prov
  prov --> sess --> live --> http
  orch --> live
  live --> db
  orch --> db
  prov --> agents[Claude Code, Claude API, OpenAI, others]
```

Six parts, and none of them knows how another one works inside.

| Part | Where | Job |
| --- | --- | --- |
| 3D engine | `apps/web/src/game` | Floor plan, people, camera, physics. Reads the office state, never talks to the server |
| Orchestration | `apps/server/src/orchestration` | Tasks, hand-overs, meetings, deliverables, commands |
| Sessions | `apps/server/src/sessions` | One runtime per employee: start, stop, reconnect, permission, status |
| Live events | `apps/server/src/events`, `http/hub.ts` | Stores what happens, in order, and streams it |
| Storage | `apps/server/src/db` | Postgres, built in (PGlite) or your own. Migrations run at start |
| Sound and voice | `apps/web/src/audio`, `apps/server/src/voice` | Office sounds, speech in both directions |

`apps/server/src/office.ts` is the only file that wires them together.

## From a model to a monitor

1. An adapter turns the stream of its runtime into `ProviderEvent`s: text, a tool call being written, output, a file change, a plan.
2. `SessionManager` keeps the state of the session, works out the status and asks you for permission when that is needed.
3. `Live` writes finished events to the `events` table and then sends them. Streaming text is not stored, it goes straight to the browsers that look at that employee.
4. `Hub` merges everything that happens within 40 milliseconds into one message per kind.
5. The browser applies what arrived in one step, and waits longer between steps when drawing takes long.
6. The 3D office and the dashboard draw from the same state.

The status of an employee is calculated in one place, `packages/shared/src/status.ts`, from what the runtime does. Animations follow the status. That is why nobody types when nothing is being written.

## Tasks

`TaskBoard` keeps one queue per employee. The most urgent task goes first, tasks that depend on others wait, and an urgent task interrupts the current one, which continues afterwards. A task is done when the agent's turn ended well, or when you approved the result if you asked for that.

Repeating background work (idle check, budget, cleaning up) runs through a small job table in Postgres.

## Restarts and several servers

Sessions belong to the server process, not to a browser. When the server stops, open sessions are remembered and connected again at the next start. Work that was cut off is marked, and continues by itself only if you turned that on.

Exactly one server runs the agents of an office. With the built-in database it holds an open local socket as a claim, with your own Postgres a lease in the database. A second server on the same data stops with a message. With `REDIS_URL` it stays instead: it shows the office, passes requests on through Redis, and takes over when the lease runs out.

## The office in 3D

The floor plan is data (`rooms` in the database). `game/world/plan.ts` turns it into walls, doors, furniture, seats and a grid for finding the way. Everything is modelled in code, so there are no asset files to load and rooms can change at any time.

What keeps it fast:

- Furniture, walls and desks are drawn as instances: one draw call per kind.
- Distant desks and people use simpler shapes and update less often.
- A fixed number of canvases serves all monitors. Only nearby ones are live, and at most one is painted per frame.
- The 3D part is a separate download. The dashboard never loads it.
- `PerformanceMonitor` lowers the resolution first and the quality level second.

## Adding a provider

1. Write a class that implements `AgentProvider` in `apps/server/src/providers/types.ts`. `check()` has to look at the real thing and say honestly whether it works.
2. `open()` returns an `AgentSession`. Translate the runtime's stream into `ProviderEvent`s and call `ctx.approve()` before anything that needs permission. If your runtime has no tools or agent loop of its own, build on `providers/loop`: then you only write the part that talks to the model.
3. Declare `capabilities` truthfully. The interface hides controls that a runtime does not support.
4. Register it in `providers/registry.ts`.

`providers/demo.ts` is the shortest complete example. `apps/server/test/api-providers.test.ts` shows how to test an adapter against a fake server.

## Tests

- `npm test` runs the server for real, with a database in memory and local stand-ins for the model providers. The Claude Agent tests start the real Claude Code program. No test uses an account.
- With `TEST_DATABASE_URL` and `TEST_REDIS_URL` the same tests run on real services, and a test with two servers is added.
- `npm run e2e` plays one day in the office in Chromium, against the production build.
