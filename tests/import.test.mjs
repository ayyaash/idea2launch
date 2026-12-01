// Checks the task importer (CSV / Excel rows -> main tasks, subtasks and predecessors).
// Run: npm run test:unit
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildPlan, parseCsv, rowsFromSheet } from "../src/lib/importTasks.ts";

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
