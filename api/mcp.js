// MCP server (Streamable HTTP, JSON responses) for Idea2Launch data: read, add and edit, never delete.
// Every call runs as the signed-in person through Supabase row-level security,
// so Claude can see and change exactly what that person can in the app.
import { ANON_KEY, SUPABASE_URL, authUser, origin, readBody, rest } from "./_lib.js";

const VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

const TABLES = {
  projects: "R&D projects: code (RD-YY-CC-NN), name, description, status (planning/active/on_hold/completed/cancelled), priority, category_id, lead_id, start_date, end_date, is_template",
  tasks: "Project tasks and subtasks (parent_id): title, status (todo/in_progress/review/done), priority, owner_id, start_date, due_date, project_id, category_id, completed_at",
  task_collaborators: "Extra people on a task: task_id, user_id, intern_name",
  task_dependencies: "Task predecessors: task_id depends on depends_on_id",
  comments: "Task comments: task_id, author_id, body, created_at",
  categories: "Project/trial categories: name, short code",
  profiles: "People: username, full_name, job_title, role (admin/manager/coordinator = Network Planner/member/viewer/intern), is_active",
  trials: "R&D trials: trial_no, planned_date, actual_date, status (planned/in_progress/done/postponed/cancelled), mould, purpose, result, feedback, project_id, owner_id (responsible), plant_id, category_id, form_type, is_mpt, parent_id",
  trial_notes: "Trial feedback log entries: trial_id, body, created_at",
  trial_collaborators: "Extra people on a trial: trial_id, user_id",
  plants: "Plants where trials run: name",
  todos: "Personal to-dos (only your own, or your interns'): title, notes, status (todo/doing/done), priority, due_date, task_id, intern_id",
  interns: "Interns: name, job title, which intern login they use",
  events: "R&D Events calendar: title, description, location, event_date, start_time, end_time",
  event_invites: "Who is invited to an event: event_id, user_id",
  purchase_requests: "Payment tracking (purchase requests): pr_no, pr_date, pr_value, usd_amount, pr_status, po_no, grn_status, category (local/capex/import), cost_center, gl, month, fy, items, responsible_id, project_id",
  purchase_orders: "Purchase orders linked to purchase requests",
  budgets: "Yearly budgets per cost center + GL",
};

// Tables Claude may add rows to and edit. People, categories, plants and settings stay app-only.
const WRITABLE = [
  "projects", "tasks", "task_collaborators", "task_dependencies", "comments", "trials", "trial_notes",
  "trial_collaborators", "todos", "events", "event_invites", "purchase_requests", "purchase_orders", "budgets",
];
// Filled in from the signed-in person when left out, as the app does.
const AUTHOR = { comments: "author_id", trial_notes: "author_id", events: "created_by" };
const SYSTEM_COLS = ["id", "created_at", "updated_at", "created_by"];

const OPS = ["eq", "neq", "gt", "gte", "lt", "lte", "like", "ilike", "in", "is"];
const RO = { readOnlyHint: true, openWorldHint: false };
const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };

const TOOLS = [
  {
    name: "whoami",
    description: "Who is signed in: name, username, role and job title.",
    inputSchema: { type: "object", properties: {} },
    annotations: RO,
  },
  {
    name: "list_tables",
    description: "List the Idea2Launch tables you can read, with what each holds and its main columns.",
    inputSchema: { type: "object", properties: {} },
    annotations: RO,
  },
  {
    name: "describe_table",
    description: "Show every column of a table (read from one sample row).",
    inputSchema: { type: "object", properties: { table: { type: "string", enum: Object.keys(TABLES) } }, required: ["table"] },
    annotations: RO,
  },
  {
    name: "query",
    description:
      "Read rows from one table. `select` uses PostgREST syntax and can embed related rows, e.g. " +
      "\"code,name,status,lead:profiles!lead_id(full_name)\" on projects, or \"title,status,due_date,project:projects(code,name),owner:profiles!owner_id(full_name)\" on tasks. " +
      "Filters are ANDed. ilike values use * as wildcard (\"*mould*\"). `in` takes a list. `is` takes null/true/false. " +
      "Returns rows plus the total matching count. Dates are YYYY-MM-DD.",
    inputSchema: {
      type: "object",
      properties: {
        table: { type: "string", enum: Object.keys(TABLES) },
        select: { type: "string", description: "Columns, default *" },
        filters: {
          type: "array",
          items: {
            type: "object",
            properties: {
              column: { type: "string" },
              op: { type: "string", enum: OPS },
              value: { description: "string, number, boolean, null, or array for `in`" },
            },
            required: ["column", "op"],
          },
        },
        order: { type: "string", description: "Column to sort by" },
        ascending: { type: "boolean", description: "Default true" },
        limit: { type: "integer", minimum: 1, maximum: 500, description: "Default 100" },
        offset: { type: "integer", minimum: 0 },
      },
      required: ["table"],
    },
    annotations: RO,
  },
  {
    name: "my_work",
    description: "Your open tasks, open trials (you are responsible) and open to-dos, soonest due first.",
    inputSchema: { type: "object", properties: {} },
    annotations: RO,
  },
  {
    name: "search",
    description: "Find projects (name/code), tasks (title) and trials (number/purpose/mould) containing some text.",
    inputSchema: { type: "object", properties: { text: { type: "string", minLength: 2 } }, required: ["text"] },
    annotations: RO,
  },
  {
    name: "create_row",
    description:
      "Add one row to a table (you can only add what you could add in the app). Use describe_table first to see the columns. " +
      "Projects: code is filled in (RD-YY-CC-NN) when left out; new projects from non-approvers wait for approval. " +
      "Trial numbers, PR numbers and financial year are filled in by the database. Returns the saved row.",
    inputSchema: {
      type: "object",
      properties: {
        table: { type: "string", enum: WRITABLE },
        values: { type: "object", description: "Column: value pairs. Dates YYYY-MM-DD. People and links are ids (uuid)." },
      },
      required: ["table", "values"],
    },
    annotations: WRITE,
  },
  {
    name: "update_row",
    description:
      "Edit one row by id: only the columns given change (you can only edit what you could edit in the app). " +
      "Nothing can be deleted. Returns the saved row.",
    inputSchema: {
      type: "object",
      properties: {
        table: { type: "string", enum: WRITABLE },
        id: { type: "string", description: "The row's id (uuid)" },
        values: { type: "object", description: "Columns to change" },
      },
      required: ["table", "id", "values"],
    },
    annotations: { ...WRITE, idempotentHint: true },
  },
];

const ident = (s) => {
  if (!/^[a-z_][a-z0-9_]*$/i.test(String(s))) throw new Error(`Bad column name: ${s}`);
  return s;
};
const lit = (v) => String(v).replace(/[,()*]/g, " ").trim();
const quote = (v) => `"${String(v).replace(/["\\]/g, "\\$&")}"`;

function buildQuery(a) {
  if (!TABLES[a.table]) throw new Error(`Unknown table: ${a.table}`);
  const p = new URLSearchParams();
  p.set("select", (a.select || "*").replace(/\s+/g, ""));
  for (const f of a.filters || []) {
    if (!OPS.includes(f.op)) throw new Error(`Bad op: ${f.op}`);
    let v;
    if (f.op === "in") v = `(${(Array.isArray(f.value) ? f.value : [f.value]).map(quote).join(",")})`;
    else if (f.op === "is") v = f.value === null || f.value === undefined ? "null" : String(f.value);
    else v = String(f.value ?? "");
    p.append(ident(f.column), `${f.op}.${v}`);
  }
  if (a.order) p.set("order", `${ident(a.order)}.${a.ascending === false ? "desc" : "asc"}.nullslast`);
  p.set("limit", String(Math.min(Math.max(Number(a.limit) || 100, 1), 500)));
  if (a.offset) p.set("offset", String(Math.max(Number(a.offset) || 0, 0)));
  return `${a.table}?${p}`;
}

function cleanValues(table, values, keepCreatedBy) {
  if (!WRITABLE.includes(table)) throw new Error(`Claude can't add or edit ${table}`);
  if (!values || typeof values !== "object" || Array.isArray(values)) throw new Error("values must be an object");
  const out = {};
  for (const [k, v] of Object.entries(values)) {
    ident(k);
    if (SYSTEM_COLS.includes(k) && !(keepCreatedBy && k === "created_by")) continue;
    out[k] = v;
  }
  if (!Object.keys(out).length) throw new Error("Nothing to save");
  return out;
}

/** Next free project code RD-YY-CC-NN, the same way the app suggests it. */
async function nextProjectCode(jwt, categoryId, startDate) {
  const [codes, cats] = await Promise.all([
    fetch(`${SUPABASE_URL}/rest/v1/rpc/project_codes`, {
      method: "POST",
      headers: { apikey: ANON_KEY, Authorization: `Bearer ${jwt}`, "Content-Type": "application/json" },
      body: "{}",
    }).then((r) => (r.ok ? r.json() : [])),
    categoryId ? rest(jwt, `categories?id=eq.${encodeURIComponent(categoryId)}&select=name,short_code`) : { rows: [] },
  ]);
  const cat = cats.rows[0];
  let cc = cat?.short_code?.trim().toUpperCase();
  if (!cc) {
    const words = (cat?.name || "").toUpperCase().replace(/[^A-Z0-9 ]/g, " ").split(/\s+/).filter(Boolean);
    cc = !words.length ? "XX" : words.length === 1 ? words[0].slice(0, 2).padEnd(2, "X") : words[0][0] + words[1][0];
  }
  const yy = /^\d{4}/.test(startDate || "") ? startDate.slice(2, 4) : String(new Date().getFullYear()).slice(2);
  const prefix = `RD-${yy}-${cc}-`;
  const nums = (Array.isArray(codes) ? codes : [])
    .map(String)
    .filter((c) => c.toUpperCase().startsWith(prefix))
    .map((c) => parseInt(c.slice(prefix.length), 10))
    .filter((n) => !isNaN(n));
  return `${prefix}${String((nums.length ? Math.max(...nums) : 0) + 1).padStart(2, "0")}`;
}

async function callTool(name, a, jwt, me) {
  switch (name) {
    case "whoami": {
      const { rows } = await rest(jwt, `profiles?id=eq.${me.id}&select=id,username,full_name,job_title,role`);
      return rows[0] || { id: me.id };
    }
    case "list_tables":
      return TABLES;
    case "describe_table": {
      const { rows, total } = await rest(jwt, buildQuery({ table: a.table, limit: 1 }));
      return { table: a.table, about: TABLES[a.table], columns: rows[0] ? Object.keys(rows[0]) : "no rows you can see", rows_you_can_see: total };
    }
    case "query": {
      const { rows, total } = await rest(jwt, buildQuery(a));
      return { total, returned: rows.length, rows };
    }
    case "my_work": {
      const [tasks, trials, todos] = await Promise.all([
        rest(jwt, `tasks?owner_id=eq.${me.id}&status=neq.done&select=id,title,status,priority,start_date,due_date,project:projects(code,name)&order=due_date.asc.nullslast&limit=200`),
        rest(jwt, `trials?owner_id=eq.${me.id}&status=in.(planned,in_progress,postponed)&select=id,trial_no,status,planned_date,mould,purpose,project:projects(code,name)&order=planned_date.asc&limit=200`),
        rest(jwt, `todos?owner_id=eq.${me.id}&status=neq.done&select=id,title,status,priority,due_date&order=due_date.asc.nullslast&limit=200`),
      ]);
      return { tasks: tasks.rows, trials: trials.rows, todos: todos.rows };
    }
    case "search": {
      const t = lit(a.text);
      if (t.length < 2) throw new Error("Search text too short");
      const like = encodeURIComponent(`*${t}*`);
      const [projects, tasks, trials] = await Promise.all([
        rest(jwt, `projects?or=(name.ilike.${like},code.ilike.${like})&select=id,code,name,status&limit=50`),
        rest(jwt, `tasks?title=ilike.${like}&select=id,title,status,due_date,project:projects(code,name)&limit=50`),
        rest(jwt, `trials?or=(trial_no.ilike.${like},purpose.ilike.${like},mould.ilike.${like})&select=id,trial_no,status,planned_date,purpose,mould&limit=50`),
      ]);
      return { projects: projects.rows, tasks: tasks.rows, trials: trials.rows };
    }
    case "create_row": {
      const values = cleanValues(a.table, a.values);
      const author = AUTHOR[a.table];
      if (author && !values[author]) values[author] = me.id;
      if (a.table === "projects" && !String(values.code || "").trim())
        values.code = await nextProjectCode(jwt, values.category_id, values.start_date);
      const { rows } = await rest(jwt, a.table, "POST", values);
      return { saved: rows?.[0] ?? rows };
    }
    case "update_row": {
      if (!/^[0-9a-f-]{36}$/i.test(String(a.id))) throw new Error("id must be a uuid");
      const values = cleanValues(a.table, a.values);
      const { rows } = await rest(jwt, `${a.table}?id=eq.${a.id}`, "PATCH", values);
      if (!rows?.length) throw new Error("No row changed: it doesn't exist or you aren't allowed to edit it.");
      return { saved: rows[0] };
    }
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

async function rpc(msg, jwt, me) {
  const { id, method, params = {} } = msg || {};
  const ok = (result) => ({ jsonrpc: "2.0", id, result });
  if (method === "initialize")
    return ok({
      protocolVersion: VERSIONS.includes(params.protocolVersion) ? params.protocolVersion : "2025-06-18",
      capabilities: { tools: {} },
      serverInfo: { name: "idea2launch", version: "1.0.0" },
      instructions:
        "Idea2Launch is an R&D project tracker (projects, tasks, R&D trials, payments, to-dos, events). " +
        "You can read, add (create_row) and edit (update_row) as the signed-in person; nothing can be deleted. " +
        "Start with my_work or search; use list_tables / describe_table before a query or a write. Look up ids (people, projects, categories) with query first.",
    });
  if (method === "ping") return ok({});
  if (method === "tools/list") return ok({ tools: TOOLS });
  if (method === "tools/call") {
    try {
      const out = await callTool(params.name, params.arguments || {}, jwt, me);
      return ok({ content: [{ type: "text", text: JSON.stringify(out, null, 1) }] });
    } catch (e) {
      return ok({ content: [{ type: "text", text: `Error: ${e.message}` }], isError: true });
    }
  }
  return { jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${method}` } };
}

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, MCP-Protocol-Version, Mcp-Session-Id");
  res.setHeader("Access-Control-Expose-Headers", "WWW-Authenticate");
  if (req.method === "OPTIONS") return res.end();

  const jwt = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  const me = jwt && (await authUser(jwt));
  if (!me) {
    res.statusCode = 401;
    res.setHeader("WWW-Authenticate", `Bearer resource_metadata="${origin(req)}/.well-known/oauth-protected-resource"`);
    return res.end(JSON.stringify({ error: "invalid_token" }));
  }
  if (req.method !== "POST") {
    res.statusCode = 405;
    res.setHeader("Allow", "POST");
    return res.end();
  }

  const body = readBody(req);
  const msgs = Array.isArray(body) ? body : [body];
  const replies = [];
  for (const m of msgs) if (m && m.id !== undefined && m.method) replies.push(await rpc(m, jwt, me));
  if (!replies.length) {
    res.statusCode = 202;
    return res.end();
  }
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(Array.isArray(body) ? replies : replies[0]));
}
