/** Append only. Each entry runs once, inside a transaction. */
export const MIGRATIONS: string[][] = [
  [
    `CREATE TABLE users (
      id uuid PRIMARY KEY, username text NOT NULL UNIQUE, display_name text NOT NULL, password_hash text NOT NULL,
      role text NOT NULL CHECK (role IN ('owner','manager','viewer')), prefs jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now())`,
    `CREATE TABLE auth_sessions (
      id text PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE, created_at timestamptz NOT NULL DEFAULT now(),
      expires_at timestamptz NOT NULL, user_agent text NOT NULL DEFAULT '')`,
    `CREATE TABLE settings (key text PRIMARY KEY, value jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now())`,
    `CREATE TABLE secrets (name text PRIMARY KEY, ciphertext text NOT NULL, hint text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now())`,

    `CREATE TABLE departments (id uuid PRIMARY KEY, name text NOT NULL, color text NOT NULL, created_at timestamptz NOT NULL DEFAULT now())`,
    `CREATE TABLE projects (
      id uuid PRIMARY KEY, name text NOT NULL, description text NOT NULL DEFAULT '', status text NOT NULL DEFAULT 'active', color text NOT NULL,
      workspace_path text NOT NULL, created_at timestamptz NOT NULL DEFAULT now())`,
    `CREATE TABLE rooms (
      id uuid PRIMARY KEY, name text NOT NULL, kind text NOT NULL, department_id uuid REFERENCES departments(id) ON DELETE SET NULL,
      project_id uuid REFERENCES projects(id) ON DELETE SET NULL, x real NOT NULL, z real NOT NULL, w real NOT NULL, d real NOT NULL,
      door_side text NOT NULL, door_at real NOT NULL, color text NOT NULL, floor text NOT NULL, desks int NOT NULL DEFAULT 0, created_at timestamptz NOT NULL DEFAULT now())`,

    `CREATE TABLE employees (
      id uuid PRIMARY KEY, name text NOT NULL, title text NOT NULL, department_id uuid REFERENCES departments(id) ON DELETE SET NULL,
      project_id uuid REFERENCES projects(id) ON DELETE SET NULL, room_id uuid REFERENCES rooms(id) ON DELETE SET NULL, desk int,
      appearance jsonb NOT NULL, desk_style jsonb NOT NULL, personality text NOT NULL DEFAULT '', humor text NOT NULL DEFAULT 'cheerful',
      responsibilities text NOT NULL DEFAULT '', voice jsonb NOT NULL, provider text NOT NULL, model text, autonomy text NOT NULL DEFAULT 'ask',
      session_id uuid, status text NOT NULL DEFAULT 'offline', status_detail text NOT NULL DEFAULT '', status_since timestamptz NOT NULL DEFAULT now(),
      current_task_id uuid, current_tool text, stats jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), archived_at timestamptz)`,
    `CREATE UNIQUE INDEX employees_desk ON employees (room_id, desk) WHERE archived_at IS NULL AND desk IS NOT NULL`,

    `CREATE TABLE agent_sessions (
      id uuid PRIMARY KEY, employee_id uuid NOT NULL REFERENCES employees(id) ON DELETE CASCADE, provider text NOT NULL, model text,
      provider_session_id text, origin text NOT NULL, state text NOT NULL, cwd text NOT NULL, title text NOT NULL DEFAULT '', error text,
      usage jsonb NOT NULL, cost_usd double precision NOT NULL DEFAULT 0, created_at timestamptz NOT NULL DEFAULT now(),
      last_active_at timestamptz NOT NULL DEFAULT now(), ended_at timestamptz)`,
    `CREATE INDEX agent_sessions_employee ON agent_sessions (employee_id, created_at DESC)`,
    `CREATE TABLE session_items (session_id uuid NOT NULL REFERENCES agent_sessions(id) ON DELETE CASCADE, idx int NOT NULL, item jsonb NOT NULL, PRIMARY KEY (session_id, idx))`,

    `CREATE TABLE tasks (
      id uuid PRIMARY KEY, title text NOT NULL, details text NOT NULL DEFAULT '', project_id uuid REFERENCES projects(id) ON DELETE SET NULL,
      employee_id uuid REFERENCES employees(id) ON DELETE SET NULL, priority int NOT NULL DEFAULT 1, status text NOT NULL, depends_on jsonb NOT NULL DEFAULT '[]',
      requires_review boolean NOT NULL DEFAULT false, steps jsonb NOT NULL DEFAULT '[]', result text, error text, blocker text, created_by_employee_id uuid,
      session_id uuid, usage jsonb NOT NULL, cost_usd double precision NOT NULL DEFAULT 0, created_at timestamptz NOT NULL DEFAULT now(),
      started_at timestamptz, finished_at timestamptz)`,
    `CREATE INDEX tasks_queue ON tasks (employee_id, status, priority DESC, created_at)`,

    `CREATE TABLE events (
      seq bigserial PRIMARY KEY, at timestamptz NOT NULL DEFAULT now(), type text NOT NULL, employee_id uuid, session_id uuid, task_id uuid,
      demo boolean NOT NULL DEFAULT false, body jsonb NOT NULL)`,
    `CREATE INDEX events_employee ON events (employee_id, seq DESC)`,
    `CREATE INDEX events_task ON events (task_id, seq DESC) WHERE task_id IS NOT NULL`,
    `CREATE INDEX events_at ON events (at)`,

    `CREATE TABLE approvals (
      id uuid PRIMARY KEY, employee_id uuid NOT NULL REFERENCES employees(id) ON DELETE CASCADE, session_id uuid, task_id uuid, kind text NOT NULL,
      tool_name text, title text NOT NULL, detail jsonb NOT NULL DEFAULT '{}', can_always_allow boolean NOT NULL DEFAULT false, status text NOT NULL DEFAULT 'pending',
      note text, created_at timestamptz NOT NULL DEFAULT now(), decided_at timestamptz)`,
    `CREATE INDEX approvals_open ON approvals (status, created_at DESC)`,

    `CREATE TABLE artifacts (
      id uuid PRIMARY KEY, employee_id uuid NOT NULL REFERENCES employees(id) ON DELETE CASCADE, session_id uuid, task_id uuid, project_id uuid, kind text NOT NULL,
      title text NOT NULL, path text NOT NULL, root text NOT NULL, mime text NOT NULL, size bigint NOT NULL, version int NOT NULL DEFAULT 1, submitted boolean NOT NULL DEFAULT false,
      summary text, review_status text NOT NULL DEFAULT 'unreviewed', review_note text, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now())`,
    `CREATE UNIQUE INDEX artifacts_path ON artifacts (employee_id, root, path)`,
    `CREATE TABLE artifact_versions (
      artifact_id uuid NOT NULL REFERENCES artifacts(id) ON DELETE CASCADE, version int NOT NULL, sha256 text NOT NULL, size bigint NOT NULL, task_id uuid,
      created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (artifact_id, version))`,
    `CREATE TABLE artifact_shares (artifact_id uuid NOT NULL REFERENCES artifacts(id) ON DELETE CASCADE, employee_id uuid NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (artifact_id, employee_id))`,

    `CREATE TABLE notifications (
      id uuid PRIMARY KEY, kind text NOT NULL, title text NOT NULL, body text NOT NULL DEFAULT '', employee_id uuid, task_id uuid,
      created_at timestamptz NOT NULL DEFAULT now(), read_at timestamptz)`,
    `CREATE INDEX notifications_recent ON notifications (created_at DESC)`,

    `CREATE TABLE meetings (
      id uuid PRIMARY KEY, topic text NOT NULL, room_id uuid, project_id uuid, participant_ids jsonb NOT NULL, status text NOT NULL, speaking_id uuid,
      turns jsonb NOT NULL DEFAULT '[]', summary text, error text, created_at timestamptz NOT NULL DEFAULT now(), ended_at timestamptz)`,

    `CREATE TABLE jobs (
      id bigserial PRIMARY KEY, kind text NOT NULL, payload jsonb NOT NULL DEFAULT '{}', unique_key text UNIQUE, run_at timestamptz NOT NULL DEFAULT now(),
      attempts int NOT NULL DEFAULT 0, max_attempts int NOT NULL DEFAULT 5, locked_until timestamptz, last_error text, created_at timestamptz NOT NULL DEFAULT now())`,
    `CREATE INDEX jobs_due ON jobs (run_at)`,

    `CREATE TABLE usage_log (
      id bigserial PRIMARY KEY, at timestamptz NOT NULL DEFAULT now(), employee_id uuid NOT NULL, session_id uuid, task_id uuid, provider text NOT NULL, model text,
      input_tokens bigint NOT NULL, output_tokens bigint NOT NULL, cache_read_tokens bigint NOT NULL, cache_write_tokens bigint NOT NULL, cost_usd double precision)`,
    `CREATE INDEX usage_log_at ON usage_log (at)`,
  ],
  /* Floors, folder rooms, leads and real sessions. The scripted demo team of the first version leaves. */
  [
    `CREATE TABLE floors (id uuid PRIMARY KEY, name text NOT NULL, level int NOT NULL UNIQUE, created_at timestamptz NOT NULL DEFAULT now())`,
    `INSERT INTO floors (id, name, level) VALUES (gen_random_uuid(), 'Ground floor', 0)`,
    `ALTER TABLE rooms ADD COLUMN floor_id uuid REFERENCES floors(id)`,
    `UPDATE rooms SET floor_id = (SELECT id FROM floors WHERE level = 0)`,
    `ALTER TABLE rooms ALTER COLUMN floor_id SET NOT NULL`,
    // Made by the office for a folder, so the office may also take it away when nobody is left.
    `ALTER TABLE rooms ADD COLUMN auto boolean NOT NULL DEFAULT false`,
    `ALTER TABLE projects ADD COLUMN auto boolean NOT NULL DEFAULT false`,

    `ALTER TABLE employees ADD COLUMN role text NOT NULL DEFAULT 'staff', ADD COLUMN effort text`,
    `ALTER TABLE agent_sessions ADD COLUMN git_branch text, ADD COLUMN elsewhere text, ADD COLUMN context jsonb`,
    `CREATE INDEX agent_sessions_known ON agent_sessions (provider, provider_session_id)`,
    `ALTER TABLE tasks ADD COLUMN effort text, ADD COLUMN attachments jsonb NOT NULL DEFAULT '[]'`,
    `CREATE TABLE attachments (id uuid PRIMARY KEY, name text NOT NULL, mime text NOT NULL, size bigint NOT NULL, created_at timestamptz NOT NULL DEFAULT now())`,
    `CREATE TABLE library_marks (
      provider text NOT NULL, session_id text NOT NULL, mark text NOT NULL CHECK (mark IN ('seat','away')), created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (provider, session_id))`,
    `CREATE TABLE hidden_folders (path text PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now())`,

    // What scripted people did was a script. Tasks you gave them that are still open are kept, without an owner.
    `CREATE TEMP TABLE scripted ON COMMIT DROP AS SELECT id FROM employees WHERE provider = 'demo'`,
    `DELETE FROM notifications WHERE employee_id IN (SELECT id FROM scripted) OR task_id IN (SELECT id FROM tasks WHERE employee_id IN (SELECT id FROM scripted))`,
    `DELETE FROM meetings m WHERE EXISTS (SELECT 1 FROM jsonb_array_elements_text(m.participant_ids) p JOIN scripted s ON s.id::text = p)`,
    `DELETE FROM tasks WHERE employee_id IN (SELECT id FROM scripted) AND (status IN ('done','failed','cancelled','review') OR details LIKE 'Sample task%' OR created_by_employee_id IN (SELECT id FROM scripted))`,
    `UPDATE tasks SET employee_id = NULL, status = 'backlog', blocker = NULL, error = NULL, steps = '[]' WHERE employee_id IN (SELECT id FROM scripted)`,
    `UPDATE tasks t SET depends_on = coalesce((SELECT jsonb_agg(d) FROM jsonb_array_elements(t.depends_on) d WHERE EXISTS (SELECT 1 FROM tasks x WHERE to_jsonb(x.id::text) = d)), '[]') WHERE t.depends_on <> '[]'`,
    `DELETE FROM usage_log WHERE provider = 'demo'`,
    `DELETE FROM events WHERE demo OR employee_id IN (SELECT id FROM scripted)`,
    `DELETE FROM employees WHERE id IN (SELECT id FROM scripted)`,
    `DELETE FROM projects p WHERE p.name = 'Sample project' AND p.description = 'A folder the demo team works in.' AND NOT EXISTS (SELECT 1 FROM employees WHERE project_id = p.id) AND NOT EXISTS (SELECT 1 FROM tasks WHERE project_id = p.id)`,
    // The rooms that were only there for them, unless somebody real sits in one.
    `DELETE FROM rooms r WHERE EXISTS (SELECT 1 FROM scripted) AND r.project_id IS NULL AND (r.name, r.kind) IN (('Game Development','team'),('Research','team'),('Personal Projects','team'),('Project room','project'),('Private office','private'))
      AND NOT EXISTS (SELECT 1 FROM employees WHERE room_id = r.id AND archived_at IS NULL)`,
    `DELETE FROM departments d WHERE EXISTS (SELECT 1 FROM scripted) AND d.name IN ('Game Development','Research','Personal Projects') AND NOT EXISTS (SELECT 1 FROM employees WHERE department_id = d.id) AND NOT EXISTS (SELECT 1 FROM rooms WHERE department_id = d.id)`,

    `ALTER TABLE events DROP COLUMN demo, ADD COLUMN past boolean NOT NULL DEFAULT false`,
  ],
  /* Reminders were stored with quotation marks around their text. */
  [`UPDATE notifications SET body = body::jsonb #>> '{}' WHERE body LIKE '"%"'`],
  /* Councils: several agents answer the same question, each on their own. */
  [`ALTER TABLE meetings ADD COLUMN kind text NOT NULL DEFAULT 'talk'`],
  /* Another tool can go on with a conversation. */
  [`ALTER TABLE agent_sessions ADD COLUMN continues uuid REFERENCES agent_sessions(id) ON DELETE SET NULL`],
  /* You choose the best answer of a council, and the scoreboard counts. */
  [`ALTER TABLE meetings ADD COLUMN blind boolean NOT NULL DEFAULT false, ADD COLUMN best jsonb`],
];
