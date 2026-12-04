// Checks the task importer (CSV / Excel rows -> main tasks, subtasks and predecessors).
// Run: npm run test:unit
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildPlan, childrenOf, choosePlan, depthsOf, parseCsv, rowsFromSheet } from "../src/lib/importTasks.ts";

const people = [
  { id: "u1", full_name: "Asha Perera", username: "asha", is_active: true, role: "member" },
  { id: "u2", full_name: "Ravi Silva", username: "ravi", is_active: true, role: "member" },
];

test("a CSV becomes main tasks, subtasks and predecessors", () => {
  const csv = [
    "Task,Main task,Owner,Start,Due,Predecessors",
    "Design,,Asha,03/04/2026,20/04/2026,",
    "Sketches,Design,Ravi,01/04/2026,25/04/2026,",
    "Tooling,,ravi,30/05/2026,01/05/2026,Design",
    "Trial run,,Nobody,,,Missing step",
  ].join("\n");
  const plan = buildPlan(rowsFromSheet(parseCsv(csv)), "CSV", { projectCode: "RD-26-PN-01", profiles: people, existing: [], skipExisting: false });
  const [design, sketches, tooling, trial] = plan.tasks;

  // 20/04 can only be day first, so 03/04 is 3 April
  assert.deepEqual([design.start, design.due], ["2026-04-03", "2026-04-20"]);
  assert.equal(design.ownerId, "u1");
  // the subtask sits under its main task, with its dates moved inside the main task's
  assert.equal(sketches.parentRef, design.ref);
  assert.deepEqual([sketches.start, sketches.due], ["2026-04-03", "2026-04-20"]);
  // dates in the wrong order are swapped; a predecessor written as a name is found
  assert.deepEqual([tooling.start, tooling.due], ["2026-05-01", "2026-05-30"]);
  assert.deepEqual(tooling.predecessorRefs, [design.ref]);
  assert.equal(tooling.ownerId, "u2");
  // unknown people and predecessors are left out, with a warning
  assert.equal(trial.ownerId, null);
  assert.ok(plan.warnings.some((w) => /"Nobody"/.test(w)));
  assert.ok(plan.warnings.some((w) => /1 predecessor/.test(w)));
});

test("tasks already in the project are skipped; their new subtasks move under them", () => {
  const csv = "Task,Main task\nDesign,\nNew detail,Design\n";
  const plan = buildPlan(rowsFromSheet(parseCsv(csv)), "CSV", {
    projectCode: "X", profiles: people, skipExisting: true,
    existing: [{ id: "t9", title: "Design", parent_id: null }],
  });
  assert.equal(plan.skipped, 1);
  assert.equal(plan.tasks.length, 1);
  assert.equal(plan.tasks[0].parentRef, "existing:t9");
});

test("a sheet without a task column is refused", () => {
  assert.throws(() => rowsFromSheet([["Owner", "Due"], ["Asha", "2026-01-01"]]), /column for task names/);
});

test("leaving tasks out drops their subtasks and the links that point to them", () => {
  const csv = [
    "ID,Task,Main task,Predecessors",
    "1,Design,,",
    "2,Sketches,Design,",
    "3,Tooling,,1",
    "4,Trial run,,3",
    "5,Report,,2",
  ].join("\n");
  const plan = buildPlan(rowsFromSheet(parseCsv(csv)), "CSV", { projectCode: "X", profiles: people, existing: [], skipExisting: false });
  const ref = (title) => plan.tasks.find((t) => t.title === title).ref;
  assert.deepEqual(childrenOf(plan).get(ref("Design")), [ref("Sketches")]);
  // leaving out the main task Design also leaves out its subtask Sketches
  const a = choosePlan(plan, new Set([ref("Design")]));
  assert.deepEqual(a.tasks.map((t) => t.title), ["Tooling", "Trial run", "Report"]);
  // Tooling waited on Design and Report on Sketches: both links are dropped, Trial run -> Tooling stays
  assert.equal(a.droppedLinks, 2);
  assert.deepEqual(a.tasks.find((t) => t.title === "Tooling").predecessorRefs, []);
  assert.deepEqual(a.tasks.find((t) => t.title === "Trial run").predecessorRefs, [ref("Tooling")]);
  // nothing left out: the plan is unchanged
  const b = choosePlan(plan, new Set());
  assert.equal(b.tasks.length, 5);
  assert.equal(b.droppedLinks, 0);
});

test("names after a comma in the owner column become collaborators", () => {
  const csv = ["Task,Resource Names", "Design,\"Asha, Ravi\"", "Build,Ravi[50%];Asha"].join("\n");
  const plan = buildPlan(rowsFromSheet(parseCsv(csv)), "CSV", { projectCode: "X", profiles: people, existing: [], skipExisting: false });
  assert.equal(plan.tasks[0].ownerId, "u1");
  assert.deepEqual(plan.tasks[0].collaboratorIds, ["u2"]);
  assert.equal(plan.tasks[1].ownerId, "u2");
  assert.deepEqual(plan.tasks[1].collaboratorIds, ["u1"]);
});

test("tasks nest up to 4 levels; deeper ones fold into level 4", () => {
  const csv = ["Task,Outline level", "A,1", "A1,2", "A11,3", "A111,4", "A1111,5", "A112,3", "B,1", "B1,3"].join("\n");
  const plan = buildPlan(rowsFromSheet(parseCsv(csv)), "CSV", { projectCode: "X", profiles: people, existing: [], skipExisting: false });
  const by = Object.fromEntries(plan.tasks.map((t) => [t.title, t]));
  const parentOf = (n) => plan.tasks.find((t) => t.ref === by[n].parentRef)?.title ?? null;
  assert.deepEqual(["A", "A1", "A11", "A111", "A1111", "A112", "B", "B1"].map(parentOf), [null, "A", "A1", "A11", "A11", "A1", null, "B"]);
  const d = depthsOf(plan);
  assert.deepEqual(plan.tasks.map((t) => d.get(t.ref)), [1, 2, 3, 4, 4, 3, 1, 2]);
  assert.ok(plan.warnings.some((w) => w.includes("more than 4 levels")));
  // leaving out A1 leaves out everything under it
  assert.deepEqual(choosePlan(plan, new Set([by.A1.ref])).tasks.map((t) => t.title), ["A", "B", "B1"]);
});
