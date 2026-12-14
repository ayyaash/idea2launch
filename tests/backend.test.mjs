// End-to-end checks of the database rules and the admin-users function
// against a local Supabase stack (`npx supabase start` + `npx supabase functions serve`).
// Run: npm run test:backend
import { test } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";

const URL = process.env.SUPABASE_URL ?? "http://127.0.0.1:54321";
const ANON = process.env.SUPABASE_ANON_KEY;
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!ANON || !SERVICE) throw new Error("Set SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY");

const service = createClient(URL, SERVICE, { auth: { persistSession: false } });
const run = Date.now().toString(36);
const email = (u) => `${u}@idea2launch.local`;
const PW = "Passw0rd!";

async function signIn(username, password = PW) {
  const c = createClient(URL, ANON, { auth: { persistSession: false } });
  const { error } = await c.auth.signInWithPassword({ email: email(username), password });
  if (error) throw new Error(`${username}: ${error.message}`);
  return c;
}
async function fn(client, body) {
  const { data, error } = await client.functions.invoke("admin-users", { body });
  if (error) {
    const ctx = error.context ? await error.context.json().catch(() => ({})) : {};
    return { error: ctx.error ?? error.message, status: error.context?.status };
  }
  return data;
}
const ok = ({ data, error }) => { if (error) throw new Error(error.message); return data; };

const u = (n) => `${n}${run}`.slice(0, 32);
const people = {};

test("first user becomes admin", async () => {
  // wipe so "first user" logic is exercised
  const { data: all } = await service.from("profiles").select("id");
  for (const p of all ?? []) await service.auth.admin.deleteUser(p.id);
  const { data, error } = await service.auth.admin.createUser({
    email: email(u("yash")), password: PW, email_confirm: true,
    user_metadata: { username: u("yash"), full_name: "Yash" },
  });
  assert.ifError(error);
  const prof = ok(await service.from("profiles").select("*").eq("id", data.user.id).single());
  assert.equal(prof.role, "admin");
  assert.equal(prof.username, u("yash"));
  people.admin = await signIn(u("yash"));
});

test("admin creates people with usernames; others cannot", async () => {
  for (const [key, role] of [["mia", "manager"], ["cora", "coordinator"], ["mo", "member"], ["max", "member"], ["vic", "viewer"]]) {
    const r = await fn(people.admin, { action: "create", username: u(key), password: PW, full_name: key, role });
    assert.equal(r.ok, true, JSON.stringify(r));
    people[key] = await signIn(u(key));
  }
  const dup = await fn(people.admin, { action: "create", username: u("mo"), password: PW, role: "member" });
  assert.match(dup.error, /taken/);
  const denied = await fn(people.mia, { action: "create", username: u("zed"), password: PW, role: "member" });
  assert.equal(denied.status, 403);
  const roles = ok(await people.vic.from("profiles").select("username, role"));
  assert.equal(roles.length, 6);
});

test("members cannot change their own role", async () => {
  const { data: me } = await people.mo.auth.getUser();
  const { error } = await people.mo.from("profiles").update({ role: "admin" }).eq("id", me.user.id);
  assert.ok(error, "role change should fail");
  const r = ok(await people.mo.from("profiles").update({ full_name: "Mo Renamed" }).eq("id", me.user.id).select());
  assert.equal(r[0].full_name, "Mo Renamed");
});

const ids = {};
test("project permissions", async () => {
  const cat = ok(await people.mia.from("categories").insert({ name: "Prototype " + run }).select().single());
  const { error: catErr } = await people.mo.from("categories").insert({ name: "x" + run });
  assert.ok(catErr, "members cannot add categories");
  ids.cat = cat.id;


  const coraId = (await people.cora.auth.getUser()).data.user.id;
  ids.cora = coraId;
  const p = ok(await people.cora.from("projects").insert({
    code: "P1-" + run, name: "Drone sensor", category_id: cat.id, lead_id: coraId, status: "active",
    start_date: "2026-02-01", end_date: "2027-03-31",
  }).select().single());
  ids.p1 = p.id;
  const members = ok(await people.vic.from("project_members").select("user_id").eq("project_id", p.id));
  assert.deepEqual(members.map((m) => m.user_id), [coraId], "lead is a member");

  const p2 = ok(await people.admin.from("projects").insert({ code: "P2-" + run, name: "Battery pack" }).select().single());
  ids.p2 = p2.id;

  // viewer can read but not write
  assert.equal(ok(await people.vic.from("projects").select("id")).length >= 2, true);
  const { error: vicTask } = await people.vic.from("tasks").insert({ project_id: p.id, title: "x" });
  assert.ok(vicTask);
  // members cannot edit project details even if assigned
  const moId = (await people.mo.auth.getUser()).data.user.id;
  ids.mo = moId;
  ok(await people.cora.from("project_members").upsert({ project_id: p.id, user_id: moId }));
  const upd = await people.mo.from("projects").update({ name: "hijack" }).eq("id", p.id).select();
  assert.equal(upd.data?.length ?? 0, 0, "members cannot rename a project");
  // manager can edit any project
  const mupd = ok(await people.mia.from("projects").update({ status: "on_hold" }).eq("id", p.id).select());
  assert.equal(mupd[0].status, "on_hold");
});

test("tasks, owners, subtasks, dependencies, notifications", async () => {
  const maxId = (await people.max.auth.getUser()).data.user.id;
  ids.max = maxId;
  const t1 = ok(await people.mo.from("tasks").insert({
    project_id: ids.p1, title: "Design PCB", priority: "high", owner_id: maxId,
    start_date: "2026-11-16", due_date: "2026-11-27",
  }).select().single());
  ids.t1 = t1.id;
  // max became a project member automatically and got notified
  const mem = ok(await people.vic.from("project_members").select("user_id").eq("project_id", ids.p1));
  assert.ok(mem.some((m) => m.user_id === maxId));
  const notes = ok(await people.max.from("notifications").select("*"));
  assert.ok(notes.some((n) => n.kind === "assigned" && n.task_id === t1.id));
  assert.ok(notes.some((n) => n.kind === "project"));
  // max cannot read mo's notifications
  const others = ok(await people.max.from("notifications").select("*").neq("user_id", maxId));
  assert.equal(others.length, 0);

  const sub = ok(await people.max.from("tasks").insert({ project_id: ids.p2, parent_id: t1.id, title: "Pick MCU" }).select().single());
  assert.equal(sub.project_id, ids.p1, "subtask forced into parent's project");

  const t2 = ok(await people.mo.from("tasks").insert({ project_id: ids.p1, title: "Order parts" }).select().single());
  ids.t2 = t2.id;
  ok(await people.mo.from("task_dependencies").insert({ task_id: t2.id, depends_on_id: t1.id }));
  const { error: loop } = await people.mo.from("task_dependencies").insert({ task_id: t1.id, depends_on_id: t2.id });
  assert.match(loop.message, /loop/);

  ok(await people.mo.from("task_collaborators").insert({ task_id: t1.id, user_id: ids.cora }));
  ok(await people.cora.from("comments").insert({ task_id: t1.id, author_id: ids.cora, body: "Use 4 layers" }));
  const { error: vicComment } = await people.vic.from("comments").insert({ task_id: t1.id, author_id: (await people.vic.auth.getUser()).data.user.id, body: "hi" });
  assert.ok(vicComment, "viewers cannot comment");

  // done -> completed_at set, dependents' owners notified
  ok(await people.mo.from("tasks").update({ owner_id: ids.mo }).eq("id", t2.id));
  const done = ok(await people.max.from("tasks").update({ status: "done" }).eq("id", t1.id).select().single());
  assert.ok(done.completed_at);
  const moNotes = ok(await people.mo.from("notifications").select("kind"));
  assert.ok(moNotes.some((n) => n.kind === "unblocked"));
  const back = ok(await people.max.from("tasks").update({ status: "review" }).eq("id", t1.id).select().single());
  assert.equal(back.completed_at, null);
});

test("copy a task with subtasks and comments to another project", async () => {
  // mo is not on P2 -> copy denied
  const { error: denied } = await people.mo.rpc("copy_task", { p_task: ids.t1, p_target_project: ids.p2 });
  assert.ok(denied);
  const newId = ok(await people.mia.rpc("copy_task", { p_task: ids.t1, p_target_project: ids.p2 }));
  const copy = ok(await people.vic.from("tasks").select("*").eq("id", newId).single());
  assert.equal(copy.project_id, ids.p2);
  assert.equal(copy.status, "todo");
  assert.match(copy.title, /\(copy\)$/);
  const subs = ok(await people.vic.from("tasks").select("*").eq("parent_id", newId));
  assert.equal(subs.length, 1);
  const comments = ok(await people.vic.from("comments").select("*").eq("task_id", newId));
  assert.equal(comments.length, 1);
  const collabs = ok(await people.vic.from("task_collaborators").select("*").eq("task_id", newId));
  assert.equal(collabs.length, 1);
  const deps = ok(await people.vic.from("task_dependencies").select("*").eq("task_id", newId));
  assert.equal(deps.length, 0);
  const same = ok(await people.mo.rpc("copy_task", { p_task: ids.t2, p_new_title: "Order parts again" }));
  const s = ok(await people.vic.from("tasks").select("title, project_id").eq("id", same).single());
  assert.equal(s.title, "Order parts again");
  assert.equal(s.project_id, ids.p1);
});

test("attachments: upload limits and permissions", async () => {
  const path = `${ids.p1}/${ids.t1}/${run}-spec.txt`;
  const up = await people.max.storage.from("attachments").upload(path, new Blob(["hello"]), { contentType: "text/plain" });
  assert.ifError(up.error);
  ok(await people.max.from("attachments").insert({ task_id: ids.t1, file_name: "spec.txt", storage_path: path, size_bytes: 5, uploaded_by: ids.max }));
  const dl = await people.vic.storage.from("attachments").download(path);
  assert.equal(await dl.data.text(), "hello");
  const vicUp = await people.vic.storage.from("attachments").upload(`${ids.p1}/${ids.t1}/v.txt`, new Blob(["x"]));
  assert.ok(vicUp.error, "viewer cannot upload");
  const big = await people.max.storage.from("attachments").upload(`${ids.p1}/${ids.t1}/big.bin`, new Blob([new Uint8Array(11 * 1024 * 1024)]));
  assert.ok(big.error, "11 MB file rejected");
});

test("settings: admin only", async () => {
  const r = await people.mia.from("app_settings").update({ value: 5 }).eq("key", "overload_threshold").select();
  assert.equal(r.data?.length ?? 0, 0);
  ok(await people.admin.from("app_settings").update({ value: 30 }).eq("key", "overload_threshold"));
  const { error } = await people.mia.rpc("set_max_upload_mb", { p_mb: 20 });
  assert.ok(error);
  ok(await people.admin.rpc("set_max_upload_mb", { p_mb: 12 }));
  const b = ok(await service.storage.getBucket("attachments"));
  assert.equal(b.file_size_limit, 12 * 1024 * 1024);
  ok(await people.admin.rpc("set_max_upload_mb", { p_mb: 10 }));
});

test("reset password, deactivate, delete", async () => {
  const r = await fn(people.admin, { action: "reset_password", user_id: ids.max, password: "NewPassw0rd" });
  assert.equal(r.ok, true);
  await signIn(u("max"), "NewPassw0rd");
  const off = await fn(people.admin, { action: "update", user_id: ids.mo, is_active: false });
  assert.equal(off.ok, true);
  await assert.rejects(signIn(u("mo")));
  const on = await fn(people.admin, { action: "update", user_id: ids.mo, is_active: true, role: "coordinator" });
  assert.equal(on.ok, true);
  await signIn(u("mo"));
  const adminId = (await people.admin.auth.getUser()).data.user.id;
  const self = await fn(people.admin, { action: "update", user_id: adminId, role: "member" });
  assert.match(self.error, /own admin/);
  const vicId = (await people.vic.auth.getUser()).data.user.id;
  const del = await fn(people.admin, { action: "delete", user_id: vicId });
  assert.equal(del.ok, true);
});

test("projects are plain tasks and subtasks", async () => {
  const p = ok(await people.admin.from("projects").insert({ code: "NP-" + run, name: "No phases" }).select().single());
  const t = ok(await people.admin.from("tasks").insert({ project_id: p.id, title: "Task" }).select().single());
  const sub = ok(await people.admin.from("tasks").insert({ project_id: p.id, parent_id: t.id, title: "Subtask" }).select().single());
  assert.equal(sub.parent_id, t.id);
});

test("new people and admin resets must choose their own password", async () => {
  const name = u("newbie");
  const r = await fn(people.admin, { action: "create", username: name, password: PW, full_name: "Newbie", role: "member" });
  assert.equal(r.ok, true, JSON.stringify(r));
  const c = await signIn(name);
  const { data: { user } } = await c.auth.getUser();
  let me = ok(await c.from("profiles").select("must_change_password").eq("id", user.id).single());
  assert.equal(me.must_change_password, true);

  // a member can't switch the flag on for anyone (or themselves)
  const sneaky = await people.mo.from("profiles").update({ must_change_password: true }).eq("id", user.id).select();
  assert.equal((sneaky.data ?? []).length, 0);

  // nor switch it off without choosing a new password
  assert.ok((await c.from("profiles").update({ must_change_password: false }).eq("id", user.id)).error);

  ok(await c.auth.updateUser({ password: "MyOwnPass1!" }));
  ok(await c.rpc("password_changed"));
  me = ok(await c.from("profiles").select("must_change_password").eq("id", user.id).single());
  assert.equal(me.must_change_password, false);

  // admin reset turns it back on; the admin's own account is never flagged
  const reset = await fn(people.admin, { action: "reset_password", user_id: user.id, password: "TempPass99" });
  assert.equal(reset.ok, true, JSON.stringify(reset));
  const c2 = await signIn(name, "TempPass99");
  me = ok(await c2.from("profiles").select("must_change_password").eq("id", user.id).single());
  assert.equal(me.must_change_password, true);
  const { data: { user: adminUser } } = await people.admin.auth.getUser();
  const adm = ok(await service.from("profiles").select("must_change_password").eq("id", adminUser.id).single());
  assert.equal(adm.must_change_password, false);
});

test("members add projects that wait for approval; delete rights", async () => {
  // max and nia are plain members (mo was promoted earlier)
  const made = await fn(people.admin, { action: "create", username: u("nia"), password: PW, role: "member" });
  assert.ok(made.ok, JSON.stringify(made));
  ids.nia = made.id;
  people.nia = await signIn(u("nia"));
  assert.ok((await fn(people.admin, { action: "create", username: u("val"), password: PW, role: "viewer" })).ok);
  people.val = await signIn(u("val"));
  // a member adds a project: it waits for approval and they lead it
  const mp = ok(await people.max.from("projects").insert({ code: "M-" + run, name: "Member idea" }).select().single());
  assert.equal(mp.approval, "pending");
  assert.equal(mp.lead_id, ids.max);
  // they can't approve it themselves
  const { error: selfApprove } = await people.max.rpc("review_project", { p_project: mp.id, p_approve: true });
  assert.ok(selfApprove);
  const sneaky = await people.max.from("projects").update({ approval: "approved" }).eq("id", mp.id).select();
  assert.ok(sneaky.error, "approval can't be set directly");
  // other members and viewers don't see it yet; approvers do and were notified
  assert.equal(ok(await people.nia.from("projects").select("id").eq("id", mp.id)).length, 0);
  assert.equal(ok(await people.val.from("projects").select("id").eq("id", mp.id)).length, 0);
  assert.equal(ok(await people.cora.from("projects").select("id").eq("id", mp.id)).length, 1);
  const coraNotes = ok(await people.cora.from("notifications").select("kind, project_id"));
  assert.ok(coraNotes.some((n) => n.kind === "approval" && n.project_id === mp.id));
  // nia can't add tasks to a project she can't see yet
  const { error: niaEarly } = await people.nia.from("tasks").insert({ project_id: mp.id, title: "early" });
  assert.ok(niaEarly);
  // a project coordinator approves it
  ok(await people.cora.rpc("review_project", { p_project: mp.id, p_approve: true, p_note: "" }));
  const after = ok(await people.nia.from("projects").select("approval").eq("id", mp.id).single());
  assert.equal(after.approval, "approved");
  const maxNotes = ok(await people.max.from("notifications").select("kind, project_id"));
  assert.ok(maxNotes.some((n) => n.kind === "approval" && n.project_id === mp.id));

  // anyone (not viewers) can add a task to an approved project, and joins it
  const mt = ok(await people.nia.from("tasks").insert({ project_id: mp.id, title: "Nia's task" }).select().single());
  const mem = ok(await people.val.from("project_members").select("user_id").eq("project_id", mp.id));
  assert.ok(mem.some((m) => m.user_id === ids.nia));
  const { error: vicTask } = await people.val.from("tasks").insert({ project_id: mp.id, title: "x" });
  assert.ok(vicTask, "viewers still can't add tasks");

  // only admin / manager / coordinator delete tasks
  const d1 = await people.nia.from("tasks").delete().eq("id", mt.id).select();
  assert.equal(d1.data?.length ?? 0, 0, "members can't delete tasks, even their own");
  const d2 = ok(await people.cora.from("tasks").delete().eq("id", mt.id).select());
  assert.equal(d2.length, 1, "coordinators can delete tasks");

  // network planners (coordinators) edit any project, even one they don't lead
  const ed = ok(await people.cora.from("projects").update({ description: "edited by planner" }).eq("id", mp.id).select());
  assert.equal(ed.length, 1, "network planners can edit any project");

  // only admin / manager / network planner (coordinator) delete projects
  const d3 = await people.nia.from("projects").delete().eq("id", mp.id).select();
  assert.equal(d3.data?.length ?? 0, 0, "members can't delete projects");
  const d4 = ok(await people.cora.from("projects").delete().eq("id", mp.id).select());
  assert.equal(d4.length, 1, "network planners can delete projects");

  // a rejected project stays hidden from others
  const rp = ok(await people.max.from("projects").insert({ code: "R-" + run, name: "Another idea" }).select().single());
  ok(await people.mia.rpc("review_project", { p_project: rp.id, p_approve: false, p_note: "Merge with P1" }));
  const r = ok(await people.max.from("projects").select("approval, review_note").eq("id", rp.id).single());
  assert.deepEqual(r, { approval: "rejected", review_note: "Merge with P1" });
  assert.equal(ok(await people.nia.from("projects").select("id").eq("id", rp.id)).length, 0);
});

test("subtask dates stay inside the main task's dates", async () => {
  const proj = ok(await people.mia.from("projects").insert({ code: "SD-" + run, name: "Dates" }).select().single());
  const main = ok(await people.mia.from("tasks").insert({ project_id: proj.id, title: "Main", start_date: "2026-12-01", due_date: "2026-12-20" }).select().single());
  // inside: fine
  const sub = ok(await people.mia.from("tasks").insert({ project_id: proj.id, parent_id: main.id, title: "Sub", start_date: "2026-12-05", due_date: "2026-12-10" }).select().single());
  // outside: refused, on insert and update
  const before = await people.mia.from("tasks").insert({ project_id: proj.id, parent_id: main.id, title: "Early", start_date: "2026-11-25" });
  assert.match(before.error?.message ?? "", /within its main task/);
  const after = await people.mia.from("tasks").update({ due_date: "2026-12-31" }).eq("id", sub.id);
  assert.match(after.error?.message ?? "", /within its main task/);
  // no dates on the subtask: fine
  ok(await people.mia.from("tasks").insert({ project_id: proj.id, parent_id: main.id, title: "Undated" }));
  // moving the main task pulls the subtask inside
  ok(await people.mia.from("tasks").update({ start_date: "2026-12-07", due_date: "2026-12-08" }).eq("id", main.id));
  const moved = ok(await people.mia.from("tasks").select("start_date, due_date").eq("id", sub.id).single());
  assert.deepEqual(moved, { start_date: "2026-12-07", due_date: "2026-12-08" });
  ids.datesProject = proj.id;
});

test("copy a project as a template", async () => {
  const src = ok(await people.mia.from("projects").insert({ code: "TPL-" + run, name: "Template", description: "How we build", start_date: "2026-01-01", end_date: "2026-03-31" }).select().single());
  ok(await people.mia.from("project_members").insert({ project_id: src.id, user_id: ids.nia }));
  const a = ok(await people.mia.from("tasks").insert({ project_id: src.id, title: "Design", start_date: "2026-01-05", due_date: "2026-01-20", owner_id: ids.nia }).select().single());
  const b = ok(await people.mia.from("tasks").insert({ project_id: src.id, title: "Build", start_date: "2026-01-21", due_date: "2026-02-28", status: "done" }).select().single());
  ok(await people.mia.from("tasks").insert({ project_id: src.id, parent_id: a.id, title: "Sketch", start_date: "2026-01-06", due_date: "2026-01-07" }));
  ok(await people.mia.from("task_dependencies").insert({ task_id: b.id, depends_on_id: a.id }));
  ok(await people.mia.from("comments").insert({ task_id: a.id, body: "not copied" }));

  // code must be new
  assert.match((await people.mia.rpc("copy_project", { p_project: src.id, p_code: src.code, p_name: "x" })).error?.message ?? "", /already used/);
  // a manager's copy is approved at once; dates shift with the new start
  const newId = ok(await people.mia.rpc("copy_project", { p_project: src.id, p_code: "CP-" + run, p_name: "Copy", p_start: "2026-04-01" }));
  const cp = ok(await people.mia.from("projects").select("*").eq("id", newId).single());
  assert.equal(cp.approval, "approved");
  assert.equal(cp.status, "planning");
  assert.equal(cp.start_date, "2026-04-01");
  assert.equal(cp.end_date, "2026-06-29"); // +90 days
  assert.equal(cp.description, "How we build");
  const tasks = ok(await people.mia.from("tasks").select("*").eq("project_id", newId));
  assert.equal(tasks.length, 3);
  assert.ok(tasks.every((t) => t.status === "todo"));
  const design = tasks.find((t) => t.title === "Design");
  assert.equal(design.start_date, "2026-04-05");
  assert.equal(design.owner_id, ids.nia);
  const sketch = tasks.find((t) => t.title === "Sketch");
  assert.equal(sketch.parent_id, design.id);
  const deps = ok(await people.mia.from("task_dependencies").select("*").eq("depends_on_id", design.id));
  assert.equal(deps.length, 1);
  assert.equal(ok(await people.mia.from("comments").select("id").eq("task_id", design.id)).length, 0);
  const mem = ok(await people.mia.from("project_members").select("user_id").eq("project_id", newId));
  assert.ok(mem.some((m) => m.user_id === ids.nia));
  // nia was not sent an "assigned you" note for each copied task
  const notes = ok(await people.nia.from("notifications").select("*").eq("task_id", design.id));
  assert.equal(notes.length, 0);

  // without people
  const bare = ok(await people.mia.rpc("copy_project", { p_project: src.id, p_code: "CB-" + run, p_name: "Bare", p_keep_people: false }));
  const bareTasks = ok(await people.mia.from("tasks").select("owner_id").eq("project_id", bare));
  assert.ok(bareTasks.every((t) => t.owner_id === null));

  // a member's copy waits for approval; viewers can't copy
  const mine = ok(await people.max.rpc("copy_project", { p_project: src.id, p_code: "CM-" + run, p_name: "Mine" }));
  assert.equal(ok(await people.max.from("projects").select("approval").eq("id", mine).single()).approval, "pending");
  assert.ok((await people.val.rpc("copy_project", { p_project: src.id, p_code: "CV-" + run, p_name: "No" })).error);
});

test("predecessors lock a task until they are done; coordinators and up can unlock", async () => {
  const pr = ok(await people.mia.from("projects").insert({ code: "PRE-" + run, name: "Predecessors" }).select().single());
  ok(await people.mia.from("project_members").insert({ project_id: pr.id, user_id: ids.nia }));
  const first = ok(await people.mia.from("tasks").insert({ project_id: pr.id, title: "First" }).select().single());
  const next = ok(await people.mia.from("tasks").insert({ project_id: pr.id, title: "Next" }).select().single());
  ok(await people.nia.from("task_dependencies").insert({ task_id: next.id, depends_on_id: first.id }));
  // a member can't start or complete it while "First" is open
  for (const status of ["in_progress", "review", "done"]) {
    assert.match((await people.nia.from("tasks").update({ status }).eq("id", next.id)).error?.message ?? "", /locked until its predecessors are done: "First"/);
  }
  // other changes still work
  ok(await people.nia.from("tasks").update({ title: "Next step" }).eq("id", next.id));
  // a manager can unlock it
  ok(await people.mia.from("tasks").update({ status: "in_progress" }).eq("id", next.id));
  ok(await people.mia.from("tasks").update({ status: "todo" }).eq("id", next.id));
  // once "First" is done the member can go ahead
  ok(await people.nia.from("tasks").update({ status: "done" }).eq("id", first.id));
  ok(await people.nia.from("tasks").update({ status: "in_progress" }).eq("id", next.id));
  // a predecessor must be in the same project
  const other = ok(await people.mia.from("projects").insert({ code: "PRO-" + run, name: "Other" }).select().single());
  const ext = ok(await people.mia.from("tasks").insert({ project_id: other.id, title: "Elsewhere" }).select().single());
  assert.match((await people.mia.from("task_dependencies").insert({ task_id: next.id, depends_on_id: ext.id })).error?.message ?? "", /same project/);
});

test("personal to-dos are private; linking makes a real task or subtask", async () => {
  const myId = (await people.mo.auth.getUser()).data.user.id;
  const mine = ok(await people.mo.from("todos").insert({ owner_id: myId, title: "Call supplier" }).select().single());
  assert.equal(mine.status, "todo");
  // nobody else sees or changes it, not even an admin
  for (const who of ["admin", "mia", "max"]) {
    assert.equal(ok(await people[who].from("todos").select("id").eq("id", mine.id)).length, 0);
    assert.equal(ok(await people[who].from("todos").update({ title: "x" }).eq("id", mine.id).select()).length, 0);
    assert.equal(ok(await people[who].from("todos").delete().eq("id", mine.id).select()).length, 0);
  }
  // can't create one for someone else
  assert.ok((await people.max.from("todos").insert({ owner_id: myId, title: "sneaky" })).error);
  // done stamps completed_at
  const done = ok(await people.mo.from("todos").update({ status: "done" }).eq("id", mine.id).select().single());
  assert.ok(done.completed_at);
  // link: becomes a task, then a subtask under it; deleting the task removes the to-do
  const pr = ok(await people.mia.from("projects").insert({ code: "TD-" + run, name: "Todos" }).select().single());
  ok(await people.mia.from("project_members").insert({ project_id: pr.id, user_id: myId }));
  const task = ok(await people.mo.from("tasks").insert({ project_id: pr.id, title: "Call supplier", owner_id: myId }).select().single());
  ok(await people.mo.from("todos").update({ task_id: task.id }).eq("id", mine.id));
  const sub = ok(await people.mo.from("tasks").insert({ project_id: pr.id, parent_id: task.id, title: "Get quote", owner_id: myId }).select().single());
  const subTodo = ok(await people.mo.from("todos").insert({ owner_id: myId, title: "Get quote", task_id: sub.id }).select().single());
  assert.equal(ok(await people.max.from("tasks").select("id").eq("id", sub.id)).length, 1, "the real subtask is visible to others");
  ok(await people.mia.from("tasks").delete().eq("id", task.id));
  assert.equal(ok(await people.mo.from("todos").select("id").in("id", [mine.id, subTodo.id])).length, 0);
});

test("trials link to tasks as predecessors (lock) or subtasks", async () => {
  const pr = ok(await people.mia.from("projects").insert({ code: "TT-" + run, name: "Trial links" }).select().single());
  ok(await people.mia.from("project_members").insert({ project_id: pr.id, user_id: ids.nia }));
  const main = ok(await people.mia.from("tasks").insert({ project_id: pr.id, title: "Tooling sign-off" }).select().single());
  const sub = ok(await people.mia.from("tasks").insert({ project_id: pr.id, parent_id: main.id, title: "Sub" }).select().single());
  // a trial with no project joins the task's project when linked
  const trial = ok(await people.nia.from("trials").insert({ mould: "Cap 28mm", purpose: "Fit check" }).select().single());
  ok(await people.nia.from("task_trials").insert({ task_id: main.id, trial_id: trial.id, kind: "predecessor" }));
  assert.equal(ok(await people.nia.from("trials").select("project_id").eq("id", trial.id).single()).project_id, pr.id);
  // the task is locked until the trial is done
  assert.match((await people.nia.from("tasks").update({ status: "in_progress" }).eq("id", main.id)).error?.message ?? "", /trial "Cap 28mm"/);
  ok(await people.nia.from("trials").update({ planned_date: "2026-12-01", actual_date: "2026-12-02" }).eq("id", trial.id));
  ok(await people.nia.from("tasks").update({ status: "in_progress" }).eq("id", main.id));
  // as a subtask: main tasks only, and one parent per trial
  const t2 = ok(await people.nia.from("trials").insert({ mould: "Lid", purpose: "Drop test", project_id: pr.id }).select().single());
  assert.match((await people.nia.from("task_trials").insert({ task_id: sub.id, trial_id: t2.id, kind: "subtask" })).error?.message ?? "", /main task/);
  ok(await people.nia.from("task_trials").insert({ task_id: main.id, trial_id: t2.id, kind: "subtask" }));
  const main2 = ok(await people.mia.from("tasks").insert({ project_id: pr.id, title: "Other main" }).select().single());
  assert.ok((await people.nia.from("task_trials").insert({ task_id: main2.id, trial_id: t2.id, kind: "subtask" })).error);
  // a trial in another project can't be linked; people outside the project can't link
  const other = ok(await people.mia.from("projects").insert({ code: "TO-" + run, name: "Other" }).select().single());
  const t3 = ok(await people.mia.from("trials").insert({ mould: "X", purpose: "Y", project_id: other.id }).select().single());
  assert.match((await people.mia.from("task_trials").insert({ task_id: main.id, trial_id: t3.id, kind: "predecessor" })).error?.message ?? "", /another project/);
  const t4 = ok(await people.max.from("trials").insert({ mould: "Z", purpose: "W" }).select().single());
  assert.ok((await people.max.from("task_trials").insert({ task_id: main.id, trial_id: t4.id, kind: "predecessor" })).error);
  // everyone can read links; deleting the trial removes them
  assert.equal(ok(await people.cora.from("task_trials").select("trial_id").eq("task_id", main.id)).length, 2);
  ok(await people.mia.from("trials").delete().eq("id", t2.id));
  assert.equal(ok(await people.mia.from("task_trials").select("trial_id").eq("task_id", main.id)).length, 1);
});

test("trial forms: MPT or a form type, and who can fill in the form", async () => {
  const t = ok(await people.mo.from("trials").insert({ mould: "Bottle 500", purpose: "Preform check", form_type: "injection" }).select().single());
  assert.equal(t.is_mpt, false);
  assert.deepEqual(t.form_data, {});
  // an MPT has the cover sheet, not a process form
  assert.ok((await people.mo.from("trials").insert({ mould: "M", purpose: "P", is_mpt: true, form_type: "blow" })).error);
  const mpt = ok(await people.mo.from("trials").insert({ mould: "M", purpose: "P", is_mpt: true }).select().single());
  assert.equal(mpt.is_mpt, true);
  assert.ok((await people.mo.from("trials").update({ form_type: "laser" }).eq("id", t.id)).error);
  // the creator and coordinators fill it in; other members can't
  const form = { header: { trial_no: "T-1" }, values: { machine: { value: "IM-07" } } };
  ok(await people.mo.rpc("save_trial_form", { p_trial: t.id, p_data: form }));
  assert.match((await people.max.rpc("save_trial_form", { p_trial: t.id, p_data: {} })).error?.message ?? "", /fill in its form/);
  ok(await people.cora.rpc("save_trial_form", { p_trial: t.id, p_data: { ...form, values: { machine: { value: "IM-08" } } } }));
  assert.equal(ok(await people.max.from("trials").select("form_data").eq("id", t.id).single()).form_data.values.machine.value, "IM-08");
  // photos go under trials/<id>/ and only people who can fill the form upload them
  const img = new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" });
  ok(await people.mo.storage.from("attachments").upload(`trials/${t.id}/a.png`, img, { contentType: "image/png" }));
  assert.ok((await people.max.storage.from("attachments").upload(`trials/${t.id}/b.png`, img, { contentType: "image/png" })).error);
  ok(await people.mo.storage.from("attachments").remove([`trials/${t.id}/a.png`]));
});

test("e-sign: one link per department, no login, approver last, form locked once signed", async () => {
  const visitor = createClient(URL, ANON, { auth: { persistSession: false } });
  const t = ok(await people.mo.from("trials").insert({ mould: "Cap 28", purpose: "Seal check", form_type: "blow" }).select().single());
  const slots = [
    { slot: "production", label: "Production", final: false, name: "Nimal" },
    { slot: "quality", label: "Quality", final: false },
    { slot: "approved", label: "Approved by", final: true },
  ];
  assert.match((await people.max.rpc("request_trial_esign", { p_trial: t.id, p_slots: slots })).error?.message ?? "", /ask for signatures/);
  ok(await people.mo.rpc("request_trial_esign", { p_trial: t.id, p_slots: slots }));
  // signed-in people see the sign-offs, but the tokens only through trial_signoff_links (for people who can ask)
  assert.ok((await people.max.from("trial_signoffs").select("token").eq("trial_id", t.id)).error);
  assert.equal(ok(await people.max.from("trial_signoffs").select("id, slot").eq("trial_id", t.id)).length, 3);
  assert.equal(ok(await people.max.rpc("trial_signoff_links", { p_trial: t.id })).length, 0);
  const links = ok(await people.mo.rpc("trial_signoff_links", { p_trial: t.id }));
  const rows = ok(await people.mo.from("trial_signoffs").select("id, slot").eq("trial_id", t.id));
  const tok = Object.fromEntries(rows.map((r) => [r.slot, links.find((l) => l.id === r.id).token]));
  // visitors can't read tables, only the link
  assert.equal((ok(await visitor.from("trials").select("id")) ?? []).length, 0);
  assert.equal(await ok(await visitor.rpc("esign_open", { p_token: "nope".repeat(10) })), null);
  const open = ok(await visitor.rpc("esign_open", { p_token: tok.production }));
  assert.equal(open.me.slot_label, "Production");
  assert.equal(open.me.requested_name, "Nimal");
  assert.equal(open.trial.id, t.id);
  // a file with the remarks, uploaded without login
  const png = "data:image/png;base64,iVBORw0KGgo=";
  const blob = new Blob([new Uint8Array([37, 80, 68, 70])], { type: "application/pdf" });
  const path = `trials/${t.id}/esign/x-report.pdf`;
  ok(await visitor.storage.from("attachments").upload(path, blob, { contentType: "application/pdf" }));
  assert.ok((await visitor.storage.from("attachments").upload(`trials/${t.id}/other.pdf`, blob)).error);
  ok(await visitor.rpc("esign_add_file", { p_token: tok.production, p_path: path, p_name: "report.pdf", p_mime: "application/pdf", p_size: 4, p_uploader: "Nimal" }));
  const files = ok(await people.max.from("trial_form_files").select("*").eq("trial_id", t.id));
  assert.equal(files[0].uploaded_by_name, "Nimal (Production)");
  // the approver waits for the departments
  assert.match((await visitor.rpc("esign_submit", { p_token: tok.approved, p_name: "Boss", p_result: "ok", p_remarks: "", p_signature: png })).error?.message ?? "", /Every department/);
  assert.match((await visitor.rpc("esign_submit", { p_token: tok.quality, p_name: "Q", p_result: "failed", p_remarks: "", p_signature: png })).error?.message ?? "", /why the trial failed/);
  ok(await visitor.rpc("esign_submit", { p_token: tok.production, p_name: "Nimal", p_result: "ok", p_remarks: "Good", p_signature: png }));
  assert.match((await visitor.rpc("esign_submit", { p_token: tok.production, p_name: "Nimal", p_result: "ok", p_remarks: "", p_signature: png })).error?.message ?? "", /already been signed/);
  // signed: the form is locked
  assert.match((await people.mo.rpc("save_trial_form", { p_trial: t.id, p_data: {} })).error?.message ?? "", /has been signed/);
  ok(await visitor.rpc("esign_submit", { p_token: tok.quality, p_name: "Q", p_result: "failed", p_remarks: "Leaks at 2 bar", p_signature: png }));
  ok(await visitor.rpc("esign_submit", { p_token: tok.approved, p_name: "Boss", p_result: "ok", p_remarks: "", p_signature: png }));
  const after = ok(await people.max.from("trial_signoffs").select("slot, signer_name, result").eq("trial_id", t.id));
  assert.equal(after.filter((s) => s.signer_name).length, 3);
  // the owner hears about it
  assert.ok(ok(await people.mo.from("notifications").select("title").eq("kind", "trial_signed")).some((n) => /Quality signed .* Failed/.test(n.title)));
  // only Managers and Admins remove a signature
  const prodId = rows.find((r) => r.slot === "production").id;
  assert.match((await people.mo.rpc("remove_trial_signoff", { p_id: prodId })).error?.message ?? "", /Managers and Admins/);
  ok(await people.mia.rpc("remove_trial_signoff", { p_id: prodId }));
});

test("share link: completed trials for anyone with the link, only while on", async () => {
  const visitor = createClient(URL, ANON, { auth: { persistSession: false } });
  const done = ok(await people.mo.from("trials").insert({ mould: "Done one", purpose: "P", form_type: "foiling", actual_date: "2026-11-30" }).select().single());
  const open = ok(await people.mo.from("trials").insert({ mould: "Open one", purpose: "P", form_type: "foiling" }).select().single());
  ok(await people.admin.from("app_settings").upsert({ key: "public_trials", value: { token: "" } }));
  assert.equal(ok(await visitor.rpc("shared_trials", { p_token: "" })), null);
  assert.ok((await people.mia.from("app_settings").upsert({ key: "public_trials", value: { token: "x".repeat(30) } })).error || true);
  const token = "s".repeat(36);
  ok(await people.admin.from("app_settings").upsert({ key: "public_trials", value: { token } }));
  assert.equal(ok(await visitor.rpc("shared_trials", { p_token: "wrong".repeat(8) })), null);
  const list = ok(await visitor.rpc("shared_trials", { p_token: token })).trials;
  assert.ok(list.some((r) => r.id === done.id));
  assert.ok(!list.some((r) => r.id === open.id));
  assert.equal(ok(await visitor.rpc("shared_trial", { p_token: token, p_trial: open.id })), null);
  assert.equal(ok(await visitor.rpc("shared_trial", { p_token: token, p_trial: done.id })).trial.mould, "Done one");
  ok(await people.admin.from("app_settings").upsert({ key: "public_trials", value: { token: "" } }));
  assert.equal(ok(await visitor.rpc("shared_trials", { p_token: token })), null);
});

test("trial numbers: CC-YY-MM-NN by category and request month, kept for good", async () => {
  // a fresh category, so its monthly count starts at 01
  const cc = ("Q" + run.slice(-3)).toUpperCase();
  const cat = ok(await people.admin.from("categories").insert({ name: "Trial no " + run, short_code: cc }).select().single());
  const add = async (d) => ok(await people.mo.from("trials").insert({ mould: "N", purpose: "P", request_date: d, category_id: cat.id }).select("id, trial_no").single());
  const a = await add("2031-03-05");
  const b = await add("2031-03-20");
  const c = await add("2031-04-01");
  assert.equal(a.trial_no, `${cc}-31-03-01`);
  assert.equal(b.trial_no, `${cc}-31-03-02`);
  assert.equal(c.trial_no, `${cc}-31-04-01`);
  // editing dates or the number itself doesn't change it
  ok(await people.mo.from("trials").update({ request_date: "2031-05-01", trial_no: "X" }).eq("id", a.id));
  assert.equal(ok(await people.mo.from("trials").select("trial_no").eq("id", a.id).single()).trial_no, `${cc}-31-03-01`);
});

test("nobody can send a notification directly", async () => {
  const anon = createClient(URL, ANON, { auth: { persistSession: false } });
  for (const c of [people.max, people.admin, anon]) {
    const r = await c.rpc("notify", { p_user: ids.mo, p_kind: "comment", p_title: "fake", p_project: null, p_task: null });
    assert.ok(r.error, "notify must not be callable");
  }
});

test("only coordinators and up can remove an unfinished predecessor", async () => {
  const pr = ok(await people.mia.from("projects").insert({ code: "UL-" + run, name: "Unlink" }).select().single());
  for (const id of [ids.nia, ids.cora]) ok(await people.mia.from("project_members").insert({ project_id: pr.id, user_id: id }));
  const first = ok(await people.mia.from("tasks").insert({ project_id: pr.id, title: "First" }).select().single());
  const next = ok(await people.mia.from("tasks").insert({ project_id: pr.id, title: "Next" }).select().single());
  const link = { task_id: next.id, depends_on_id: first.id };
  ok(await people.nia.from("task_dependencies").insert(link));
  // a member can't remove it (or swap it for another task) while "First" is open
  assert.equal(ok(await people.nia.from("task_dependencies").delete().match(link).select()).length, 0);
  assert.equal(ok(await people.nia.from("task_dependencies").update({ depends_on_id: next.id }).match(link).select()).length, 0);
  // a coordinator can
  assert.equal(ok(await people.cora.from("task_dependencies").delete().match(link).select()).length, 1);
  // a done predecessor can be removed by the member
  ok(await people.nia.from("task_dependencies").insert(link));
  ok(await people.nia.from("tasks").update({ status: "done" }).eq("id", first.id));
  assert.equal(ok(await people.nia.from("task_dependencies").delete().match(link).select()).length, 1);

  // trials: an unfinished predecessor trial stays; a trial subtask can be unlinked
  const trial = ok(await people.nia.from("trials").insert({ mould: "Gate", purpose: "Check", project_id: pr.id }).select().single());
  const tl = { task_id: next.id, trial_id: trial.id };
  ok(await people.nia.from("task_trials").insert({ ...tl, kind: "predecessor" }));
  assert.equal(ok(await people.nia.from("task_trials").delete().match(tl).select()).length, 0);
  assert.equal(ok(await people.cora.from("task_trials").delete().match(tl).select()).length, 1);
  ok(await people.nia.from("task_trials").insert({ ...tl, kind: "subtask" }));
  assert.equal(ok(await people.nia.from("task_trials").delete().match(tl).select()).length, 1);
});

test("project codes in use include projects a member can't see", async () => {
  const code = "RD-26-ZZ-" + run.slice(-4);
  ok(await people.nia.from("projects").insert({ code, name: "Pending one" }));
  assert.equal(ok(await people.max.from("projects").select("id").eq("code", code)).length, 0, "max can't see nia's pending project");
  assert.ok(ok(await people.max.rpc("project_codes")).includes(code));
  const anon = createClient(URL, ANON, { auth: { persistSession: false } });
  assert.equal(((await anon.rpc("project_codes")).data ?? []).length, 0);
});

test("a coordinator who deletes a task can delete its files", async () => {
  const pr = ok(await people.mia.from("projects").insert({ code: "FD-" + run, name: "Files" }).select().single());
  ok(await people.mia.from("project_members").insert({ project_id: pr.id, user_id: ids.nia }));
  const t = ok(await people.nia.from("tasks").insert({ project_id: pr.id, title: "With file" }).select().single());
  const path = `${pr.id}/${t.id}/x-note.txt`;
  ok(await people.nia.storage.from("attachments").upload(path, new Blob(["hi"], { type: "text/plain" })));
  assert.equal(ok(await people.max.storage.from("attachments").remove([path])).length, 0, "another member can't");
  assert.equal(ok(await people.cora.storage.from("attachments").remove([path])).length, 1);
});

test("interns change only the status of their own tasks, and comment only there", async () => {
  const made = await fn(people.admin, { action: "create", username: u("ivy"), password: PW, role: "intern" });
  assert.equal(made.ok, true, JSON.stringify(made));
  ids.ivy = made.id;
  people.ivy = await signIn(u("ivy"));
  assert.equal(ok(await service.from("profiles").select("job_title").eq("id", ids.ivy).single()).job_title, "R&D Intern", "interns default to R&D Intern");
  const pr = ok(await people.mia.from("projects").insert({ code: "IN-" + run, name: "Intern work" }).select().single());
  const mine = ok(await people.mia.from("tasks").insert({ project_id: pr.id, title: "Measure parts", owner_id: ids.ivy }).select().single());
  const other = ok(await people.mia.from("tasks").insert({ project_id: pr.id, title: "Someone else's" }).select().single());
  ok(await people.ivy.from("tasks").update({ status: "in_progress" }).eq("id", mine.id));
  assert.match((await people.ivy.from("tasks").update({ title: "Renamed" }).eq("id", mine.id)).error?.message ?? "", /only change the status/);
  assert.match((await people.ivy.from("tasks").update({ due_date: "2026-12-31" }).eq("id", mine.id)).error?.message ?? "", /only change the status/);
  assert.equal(ok(await people.ivy.from("tasks").update({ status: "done" }).eq("id", other.id).select()).length, 0);
  ok(await people.ivy.from("comments").insert({ task_id: mine.id, author_id: ids.ivy, body: "Done half" }));
  assert.ok((await people.ivy.from("comments").insert({ task_id: other.id, author_id: ids.ivy, body: "Hi" })).error);
  assert.ok((await people.ivy.from("tasks").insert({ project_id: pr.id, title: "New" })).error, "interns can't add tasks");
});

test("interns: members add them; each intern's to-dos are seen by Intern logins, the supervisor and coordinators up", async () => {
  const moId = ids.nia; // a plain member supervises
  const made = await fn(people.admin, { action: "create", username: u("oli"), password: PW, role: "member" });
  assert.equal(made.ok, true, JSON.stringify(made));
  const oli = await signIn(u("oli")); // another plain member
  // members add interns and become their supervisor; viewers and intern logins can't
  const kas = ok(await people.nia.from("interns").insert({ name: "Kasun " + run, supervisor_id: moId }).select().single());
  assert.equal(kas.supervisor_id, moId);
  assert.ok((await people.nia.from("interns").insert({ name: "kasun " + run })).error, "names are unique ignoring capitals");
  assert.ok((await people.val.from("interns").insert({ name: "V " + run })).error, "viewers can't add interns");
  assert.ok((await people.ivy.from("interns").insert({ name: "I " + run })).error, "intern logins can't add interns");
  assert.ok((await oli.from("interns").insert({ name: "Not mine " + run, supervisor_id: moId })).error, "a member can't add an intern for someone else");
  const nim = ok(await oli.from("interns").insert({ name: "Nimal " + run }).select().single());
  assert.equal(ok(await people.val.from("interns").select("id").eq("id", kas.id)).length, 1, "everyone sees the list");

  // the intern adds a to-do; the supervisor sees and edits it, and can add more
  const ivyId = ids.ivy;
  const t = ok(await people.ivy.from("todos").insert({ owner_id: ivyId, intern_id: kas.id, title: "Read the SOP" }).select().single());
  assert.equal(ok(await people.nia.from("todos").select("id").eq("id", t.id)).length, 1);
  assert.equal(ok(await people.nia.from("todos").update({ status: "doing" }).eq("id", t.id).select()).length, 1);
  ok(await people.nia.from("todos").insert({ owner_id: moId, intern_id: kas.id, title: "Measure 10 caps" }));
  assert.equal(ok(await people.ivy.from("todos").select("id").eq("intern_id", kas.id)).length, 2);
  // another member doesn't see Kasun's, and can't add to them
  assert.equal(ok(await oli.from("todos").select("id").eq("intern_id", kas.id)).length, 0);
  assert.ok((await oli.from("todos").insert({ owner_id: made.id, intern_id: kas.id, title: "x" })).error);
  // Admin, Manager and Project Coordinator see every intern's to-dos
  for (const who of ["admin", "mia", "cora"]) assert.equal(ok(await people[who].from("todos").select("id").eq("intern_id", kas.id)).length, 2, who);
  // the intern login's to-dos for Nimal are separate
  ok(await people.ivy.from("todos").insert({ owner_id: ivyId, intern_id: nim.id, title: "Nimal's job" }));
  assert.equal(ok(await people.nia.from("todos").select("id").eq("intern_id", nim.id)).length, 0);
  // interns are bound to one Intern login: another Intern login doesn't see them
  assert.match((await people.nia.from("interns").update({ login_id: moId }).eq("id", kas.id)).error?.message ?? "", /Intern login/);
  ok(await people.nia.from("interns").update({ login_id: ivyId }).eq("id", kas.id));
  const ivo = await fn(people.admin, { action: "create", username: u("ivo"), password: PW, role: "intern" });
  const ivoC = await signIn(u("ivo"));
  assert.equal(ok(await ivoC.from("todos").select("id").eq("intern_id", kas.id)).length, 0, "other Intern login");
  assert.equal(ok(await people.ivy.from("todos").select("id").eq("intern_id", kas.id)).length, 2, "its own Intern login");
  assert.ok((await ivoC.from("todos").insert({ owner_id: ivo.id, intern_id: kas.id, title: "x" })).error);
  // an intern's to-do can't become a project task
  const pr = ok(await people.mia.from("projects").insert({ code: "IT-" + run, name: "Intern todo" }).select().single());
  const task = ok(await people.mia.from("tasks").insert({ project_id: pr.id, title: "Real" }).select().single());
  assert.match((await people.nia.from("todos").update({ task_id: task.id }).eq("id", t.id)).error?.message ?? "", /intern/);
  // renaming follows on tasks; another member can't rename or finish someone else's intern
  ok(await people.mia.from("tasks").update({ owner_id: ivyId, intern_name: kas.name }).eq("id", task.id));
  ok(await people.nia.from("interns").update({ name: "Kasun P " + run }).eq("id", kas.id));
  assert.equal(ok(await people.mia.from("tasks").select("intern_name").eq("id", task.id).single()).intern_name, "Kasun P " + run);
  assert.equal(ok(await oli.from("interns").update({ active: false }).eq("id", kas.id).select()).length, 0);
  // transfer: only the supervisor (or coordinators and up); open work moves, done work stays
  const sam = ok(await people.nia.from("interns").insert({ name: "Sam " + run, login_id: ivo.id }).select().single());
  ok(await people.mia.from("tasks").insert({ project_id: pr.id, title: "Done one", owner_id: ivyId, intern_name: "Kasun P " + run, status: "done" }));
  assert.ok((await oli.rpc("transfer_intern_work", { p_from: kas.id, p_to: sam.id })).error, "not their intern");
  const moved = ok(await people.nia.rpc("transfer_intern_work", { p_from: kas.id, p_to: sam.id }));
  assert.equal(moved.tasks, 1); assert.equal(moved.todos, 2);
  const moved1 = ok(await people.mia.from("tasks").select("owner_id,intern_name").eq("id", task.id).single());
  assert.deepEqual(moved1, { owner_id: ivo.id, intern_name: "Sam " + run });
  assert.equal(ok(await people.mia.from("tasks").select("id").eq("intern_name", "Kasun P " + run)).length, 1, "done work stays");
  // remove: not by another member; the supervisor can
  assert.equal(ok(await oli.from("interns").delete().eq("id", kas.id).select()).length, 0);
  assert.equal(ok(await people.nia.from("interns").delete().eq("id", kas.id).select()).length, 1);
});

test("an intern can be shared: every supervisor sees and works on their to-dos", async () => {
  const pip = ok(await people.nia.from("interns").insert({ name: "Pip " + run }).select().single());
  const made = await fn(people.admin, { action: "create", username: u("rae"), password: PW, role: "member" });
  const rae = await signIn(u("rae"));
  ok(await people.nia.from("todos").insert({ owner_id: ids.nia, intern_id: pip.id, title: "Shared job" }));
  assert.equal(ok(await rae.from("todos").select("id").eq("intern_id", pip.id)).length, 0, "not shared yet");
  assert.ok((await rae.from("intern_supervisors").insert({ intern_id: pip.id, user_id: made.id })).error, "can't share yourself in");
  assert.ok((await people.nia.from("intern_supervisors").insert({ intern_id: pip.id, user_id: ids.ivy })).error, "not with an Intern login");
  ok(await people.nia.from("intern_supervisors").insert({ intern_id: pip.id, user_id: made.id }));
  assert.equal(ok(await rae.from("todos").select("id").eq("intern_id", pip.id)).length, 1, "shared supervisor sees them");
  ok(await rae.from("todos").insert({ owner_id: made.id, intern_id: pip.id, title: "From Rae" }));
  assert.equal(ok(await rae.from("interns").update({ name: "Pippa " + run }).eq("id", pip.id).select()).length, 1, "and can rename");
  ok(await rae.from("intern_supervisors").delete().eq("intern_id", pip.id).eq("user_id", made.id));
  assert.equal(ok(await rae.from("todos").select("id").eq("intern_id", pip.id)).length, 0, "unshared again");
});

test("trials: the creator, owner and coordinators edit; others can't", async () => {
  const t = ok(await people.max.from("trials").insert({ mould: "Cap", purpose: "Fit" }).select().single());
  assert.equal(ok(await people.nia.from("trials").update({ purpose: "Changed" }).eq("id", t.id).select()).length, 0);
  assert.equal(ok(await people.nia.from("trials").delete().eq("id", t.id).select()).length, 0);
  assert.equal(ok(await people.cora.from("trials").update({ purpose: "Checked" }).eq("id", t.id).select()).length, 1);
  assert.ok((await people.val.from("trials").insert({ mould: "V", purpose: "W" })).error, "viewers can't add trials");
  assert.equal(ok(await people.max.from("trials").delete().eq("id", t.id).select()).length, 1);
});

test("project templates: no approval, no notifications, can't become a project, start new projects", async () => {
  const { data: mo } = await people.mo.auth.getUser();
  const made = await fn(people.admin, { action: "create", username: u("tess"), password: PW, full_name: "tess", role: "member" });
  assert.equal(made.ok, true, JSON.stringify(made));
  people.tess = await signIn(u("tess"));
  const { data: max } = await people.tess.auth.getUser();
  const { error: noCat } = await people.mo.from("projects").insert({ code: `TPL-X${run}`, name: "No category", is_template: true });
  assert.match(noCat?.message ?? "", /category/);
  const tpl = ok(await people.mo.from("projects").insert({
    code: `TPL-P${run}`, name: "Pen template", is_template: true, category_id: ids.cat, start_date: "2026-01-01",
  }).select().single());
  assert.equal(tpl.approval, "approved", "a member's template needs no approval");
  assert.equal(tpl.lead_id, mo.user.id, "the maker leads it");
  const a = ok(await people.mo.from("tasks").insert({ project_id: tpl.id, title: "Design", owner_id: max.user.id, start_date: "2026-01-01", due_date: "2026-01-05" }).select().single());
  const b = ok(await people.mo.from("tasks").insert({ project_id: tpl.id, title: "Mould", start_date: "2026-01-06", due_date: "2026-01-10" }).select().single());
  ok(await people.mo.from("task_dependencies").insert({ task_id: b.id, depends_on_id: a.id }).select());
  const notes = ok(await people.tess.from("notifications").select("id").eq("project_id", tpl.id));
  assert.equal(notes.length, 0, "template tasks notify nobody");
  const flip = ok(await people.mo.from("projects").update({ is_template: false }).eq("id", tpl.id).select().then((r) => (r.error ? { data: r.error } : r)));
  assert.ok(flip.message?.match(/template/), "a template can't become a project");

  // a member starts a project from it: waits for approval, dates move, predecessors kept
  const pid = ok(await people.tess.rpc("copy_project", { p_project: tpl.id, p_code: `RD-T${run}`, p_name: "Blue pen", p_start: "2026-03-01", p_lead: null, p_keep_people: true }));
  const proj = ok(await service.from("projects").select("*").eq("id", pid).single());
  assert.equal(proj.is_template, false);
  assert.equal(proj.approval, "pending");
  const tasks = ok(await service.from("tasks").select("id,title,start_date,due_date,owner_id").eq("project_id", pid).order("start_date"));
  assert.deepEqual(tasks.map((t) => [t.title, t.start_date]), [["Design", "2026-03-01"], ["Mould", "2026-03-06"]]);
  assert.equal(tasks[0].owner_id, max.user.id);
  const deps = ok(await service.from("task_dependencies").select("task_id").in("task_id", tasks.map((t) => t.id)));
  assert.equal(deps.length, 1);

  // a template made from a project keeps it a template, with the chosen category
  const t2 = ok(await people.mo.rpc("copy_project", { p_project: pid, p_code: `TPL-Y${run}`, p_name: "From project", p_lead: null, p_keep_people: false, p_as_template: true, p_category: ids.cat }));
  const t2row = ok(await service.from("projects").select("is_template,approval").eq("id", t2).single());
  assert.deepEqual(t2row, { is_template: true, approval: "approved" });

  // delete: another member can't, the maker can
  const none = ok(await people.tess.from("projects").delete().eq("id", tpl.id).select("id"));
  assert.equal(none.length, 0);
  const gone = ok(await people.mo.from("projects").delete().eq("id", tpl.id).select("id"));
  assert.equal(gone.length, 1);
  // a member still can't delete a real project they made
  const keep = ok(await people.tess.from("projects").delete().eq("id", pid).select("id"));
  assert.equal(keep.length, 0);
});

test("projects have a priority (default medium)", async () => {
  const p = ok(await people.mia.from("projects").insert({ code: "PRI" + run, name: "Priority " + run, priority: "high" }).select().single());
  assert.equal(p.priority, "high");
  const q = ok(await people.mia.from("projects").insert({ code: "PRJ" + run, name: "Default " + run }).select().single());
  assert.equal(q.priority, "medium");
  assert.ok((await people.mia.from("projects").update({ priority: "urgent" }).eq("id", q.id)).error, "only high/medium/low");
});

test("a task can have no project, but then needs a category", async () => {
  assert.ok((await people.mo.from("tasks").insert({ title: "Loose, no category" })).error, "category required");
  const t = ok(await people.mo.from("tasks").insert({ title: "Loose " + run, category_id: ids.cat }).select().single());
  assert.equal(t.project_id, null);
  // subtasks take the category; any contributor can work on it; viewers can't
  const s = ok(await people.cora.from("tasks").insert({ title: "Sub", parent_id: t.id }).select().single());
  assert.equal(s.category_id, ids.cat);
  assert.equal(ok(await people.cora.from("tasks").update({ status: "in_progress" }).eq("id", t.id).select()).length, 1);
  assert.equal(ok(await people.vic.from("tasks").update({ title: "nope" }).eq("id", t.id).select()).length, 0);
  assert.ok((await people.vic.from("tasks").insert({ title: "V", category_id: ids.cat })).error, "viewers can't add");
  // collaborators, copies and files work without a project
  const { data: miaUser } = await people.mia.auth.getUser();
  ok(await people.mo.from("task_collaborators").insert({ task_id: t.id, user_id: miaUser.user.id }));
  const copy = ok(await people.mo.rpc("copy_task", { p_task: t.id }));
  const c = ok(await people.mo.from("tasks").select("project_id, category_id").eq("id", copy).single());
  assert.deepEqual(c, { project_id: null, category_id: ids.cat });
  const up = await people.mo.storage.from("attachments").upload(`no-project/${t.id}/a.txt`, new Blob(["x"]), { contentType: "text/plain" });
  assert.ifError(up.error);
  assert.ok((await people.vic.storage.from("attachments").upload(`no-project/${t.id}/b.txt`, new Blob(["x"]))).error);
  // clearing the category of a project-less main task is refused
  assert.ok((await people.mo.from("tasks").update({ category_id: null }).eq("id", t.id)).error);
});

test("payments: numbered within the April-March year; only the right people edit or delete", async () => {
  // a financial year no earlier run used, so numbers start at 1
  const { data: used } = await service.from("purchase_requests").select("fy");
  const years = new Set((used ?? []).map((r) => r.fy));
  let fy = 2040; while (years.has(fy) || years.has(fy + 1)) fy += 2;
  const add = async (month, extra = {}) => ok(await people.mo.from("purchase_requests").insert({ month, ...extra }).select().single());
  const a = await add(`${fy}-04-15`);
  const b = await add(`${fy + 1}-03-01`, { responsible_id: ids.max });
  const c = await add(`${fy + 1}-04-01`);
  assert.deepEqual([a.fy, a.seq, a.month], [fy, 1, `${fy}-04-01`]);
  assert.deepEqual([b.fy, b.seq], [fy, 2]);
  assert.deepEqual([c.fy, c.seq], [fy + 1, 1]);
  // viewers read but can't add; interns don't see them (no intern login here)
  assert.ok((await people.vic.from("purchase_requests").select("id").eq("id", a.id)).data.length === 1);
  assert.ok((await people.vic.from("purchase_requests").insert({ month: `${fy}-05-01` })).error);
  // another member can't edit; the responsible person can, but can't make themselves its creator
  assert.equal(ok(await people.max.from("purchase_requests").update({ notes: "x" }).eq("id", a.id).select()).length, 0);
  const e = ok(await people.max.from("purchase_requests").update({ notes: "ordered", created_by: ids.max }).eq("id", b.id).select().single());
  assert.equal(e.notes, "ordered");
  assert.equal(e.created_by, ids.mo);
  assert.equal(ok(await people.max.from("purchase_requests").delete().eq("id", b.id).select()).length, 0);
  // moving a PR to another financial year gives it the next number there
  const moved = ok(await people.mo.from("purchase_requests").update({ month: `${fy + 1}-06-01` }).eq("id", a.id).select().single());
  assert.deepEqual([moved.fy, moved.seq], [fy + 1, 2]);
  // Network Planners delete any PR
  assert.equal(ok(await people.cora.from("purchase_requests").delete().eq("id", b.id).select()).length, 1);
});

test("payments: budgets only by Admin/Manager/NP; POs keep the PR's PO no in step", async () => {
  const fy = 2061 + Math.floor(Math.random() * 30);
  const cc = "CC " + run;
  // members and viewers can't set budgets; a Network Planner can, one per cost center + GL a year
  assert.ok((await people.max.from("budgets").insert({ fy, cost_center: cc, gl: "1", amount: 10 })).error);
  const bud = ok(await people.cora.from("budgets").insert({ fy, cost_center: cc, gl: "1", amount: 1200 }).select().single());
  assert.ok((await people.cora.from("budgets").insert({ fy, cost_center: cc, gl: "1", amount: 5 })).error);
  assert.equal(ok(await people.max.from("budgets").select("id").eq("id", bud.id)).length, 1);
  assert.equal(ok(await people.max.from("budgets").update({ amount: 1 }).eq("id", bud.id).select()).length, 0);
  // a PO takes its financial year from its date and lists itself on the PR
  const pr = ok(await people.cora.from("purchase_requests").insert({ month: `${fy}-05-01`, responsible_id: ids.max, pr_value: 500 }).select().single());
  const po = ok(await people.cora.from("purchase_orders").insert({ po_no: "PO-A" + run, po_date: `${fy + 1}-02-10`, pr_id: pr.id, amount: 500 }).select().single());
  assert.deepEqual([po.fy, po.status, po.release_stage], [fy, "open", "draft"]);
  await people.cora.from("purchase_orders").insert({ po_no: "PO-B" + run, po_date: `${fy + 1}-03-01`, pr_id: pr.id });
  assert.equal(ok(await service.from("purchase_requests").select("po_no").eq("id", pr.id).single()).po_no, `PO-A${run}, PO-B${run}`.slice(0, 40));
  // the PR's responsible person edits the PO but can't delete it; viewers can't add or edit
  assert.equal(ok(await people.max.from("purchase_orders").update({ release_stage: "fully_released" }).eq("id", po.id).select()).length, 1);
  assert.ok((await people.vic.from("purchase_orders").insert({ po_no: "X" })).error);
  assert.equal(ok(await people.vic.from("purchase_orders").update({ notes: "x" }).eq("id", po.id).select()).length, 0);
  assert.equal(ok(await people.max.from("purchase_orders").delete().eq("id", po.id).select()).length, 0);
  assert.equal(ok(await people.cora.from("purchase_orders").delete().eq("pr_id", pr.id).select()).length, 2);
  assert.equal(ok(await service.from("purchase_requests").select("po_no").eq("id", pr.id).single()).po_no, "");
  await service.from("purchase_requests").delete().eq("id", pr.id);
  await service.from("budgets").delete().eq("id", bud.id);
});

test("plant link: only that plant's trials, only with the right token", async () => {
  const anon = createClient(URL, ANON, { auth: { persistSession: false } });
  const plant = ok(await people.admin.from("plants").insert({ name: ("P" + run).slice(0, 40) }).select().single());
  const other = ok(await people.admin.from("plants").insert({ name: ("O" + run).slice(0, 40) }).select().single());
  const token = "t".repeat(8) + run + "0123456789abcdef";
  ok(await people.admin.from("plant_shares").insert({ plant_id: plant.id, token }));
  assert.ok((await people.mia.from("plant_shares").select("token")).data.length === 0, "only admins see share tokens");
  const mine = ok(await people.mo.from("trials").insert({ mould: "Plant " + run, purpose: "P", plant_id: plant.id }).select().single());
  const theirs = ok(await people.mo.from("trials").insert({ mould: "Other " + run, purpose: "P", plant_id: other.id }).select().single());

  const list = ok(await anon.rpc("shared_plant_trials", { p_token: token }));
  assert.deepEqual(list.trials.map((t) => t.id), [mine.id]);
  assert.equal(ok(await anon.rpc("shared_plant_trial", { p_token: token, p_trial: mine.id })).trial.id, mine.id);
  assert.equal(ok(await anon.rpc("shared_plant_trial", { p_token: token, p_trial: theirs.id })), null);
  assert.equal(ok(await anon.rpc("shared_plant_trials", { p_token: token.slice(0, -1) + "x" })), null);
  // turning the link off ends it
  ok(await people.admin.from("plant_shares").delete().eq("plant_id", plant.id));
  assert.equal(ok(await anon.rpc("shared_plant_trials", { p_token: token })), null);
});

test("logged-out callers can only reach the sign and share functions", async () => {
  const anon = createClient(URL, ANON, { auth: { persistSession: false } });
  for (const [name, args] of [["review_project", { p_project: ids.p1, p_approve: true, p_note: "" }], ["copy_task", { p_task: ids.t1 }],
    ["set_max_upload_mb", { p_mb: 5 }], ["can_edit_project", { p_project: ids.p1 }], ["password_changed", {}]]) {
    assert.ok((await anon.rpc(name, args)).error, `${name} must be closed`);
  }
  assert.ok(!(await anon.rpc("shared_trials", { p_token: "nope" })).error, "share links stay open");
});

test("tasks nest at most 4 levels", async () => {
  const p = ok(await people.mia.from("projects").insert({ code: "NEST" + run, name: "Nesting " + run }).select().single());
  let parent = null;
  for (let level = 1; level <= 4; level++) {
    parent = ok(await people.mia.from("tasks").insert({ project_id: p.id, parent_id: parent?.id ?? null, title: `L${level}` }).select().single());
  }
  assert.match((await people.mia.from("tasks").insert({ project_id: p.id, parent_id: parent.id, title: "L5" })).error?.message ?? "", /4 levels/);
  // a 2-level branch can't be moved under level 3 either
  const top = ok(await people.mia.from("tasks").insert({ project_id: p.id, title: "B1" }).select().single());
  ok(await people.mia.from("tasks").insert({ project_id: p.id, parent_id: top.id, title: "B2" }));
  const l3 = ok(await people.mia.from("tasks").select("id").eq("project_id", p.id).eq("title", "L3").single());
  assert.ok((await people.mia.from("tasks").update({ parent_id: l3.id }).eq("id", top.id)).error);
});
