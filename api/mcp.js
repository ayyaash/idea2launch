// Read-only MCP server (Streamable HTTP, JSON responses) for Idea2Launch data.
// Every call runs as the signed-in person through Supabase row-level security,
// so Claude sees exactly what that person can see in the app and can change nothing.
import { authUser, origin, readBody, rest } from "./_lib.js";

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

const OPS = ["eq", "neq", "gt", "gte", "lt", "lte", "like", "ilike", "in", "is"];
const RO = { readOnlyHint: true, openWorldHint: false };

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
        "Idea2Launch is an R&D project tracker (projects, tasks, R&D trials, payments, to-dos, events). Read-only. " +
        "Start with my_work or search; use list_tables / describe_table before writing a query.",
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
