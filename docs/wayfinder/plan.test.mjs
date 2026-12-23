import assert from "node:assert/strict";
import { test } from "node:test";
import { buildPlan, pickNext } from "./plan.mjs";

const issue = (number, extra = {}) => ({
  number, title: `Issue ${number}`, body: "", open: true, url: "", parent: null,
  subIssues: [], blockedBy: [], labels: ["wayfinder:task"], assignees: [], ...extra,
});

/** Map 1 with spec 10 (tasks 11 then 12) and spec 20 (tasks 21, 22), which waits for 12. */
function sample(change = {}) {
  const issues = [
    issue(1, { subIssues: [2, 10, 20], labels: ["wayfinder:map"] }),
    issue(2, { parent: 1, labels: ["wayfinder:map"] }),
    issue(10, { parent: 1, subIssues: [11, 12], labels: ["spec"] }),
    issue(11, { parent: 10 }),
    issue(12, { parent: 10, blockedBy: [11] }),
    issue(20, { parent: 1, subIssues: [21, 22], blockedBy: [12], labels: ["spec"] }),
    issue(21, { parent: 20, blockedBy: [12] }),
    issue(22, { parent: 20, blockedBy: [11] }),
  ];
  return issues.map((i) => ({ ...i, ...change[i.number] }));
}
const summary = (r) => ({
  ready: r.ready.map(({ spec, tasks }) => [spec.number, tasks.map((t) => t.number)]),
  finished: r.finished.map((s) => s.number),
  early: r.early.map(({ task }) => task.number),
  blocked: r.blocked.map(({ spec, waitingFor }) => [spec.number, waitingFor]),
});
const next = (issues, assumeClosed) => summary(pickNext(buildPlan(issues), assumeClosed));

test("offers only unblocked work", () => {
  assert.deepEqual(next(sample()), { ready: [[10, [11]]], finished: [], early: [], blocked: [[20, [12]]] });
});

test("an assumed-closed issue unblocks what waits for it", () => {
  assert.deepEqual(next(sample(), [11]), { ready: [[10, [12]]], finished: [], early: [22], blocked: [[20, [12]]] });
});

test("closing the last blocker opens the next spec and finishes the previous one", () => {
  const issues = sample({ 11: { open: false } });
  assert.deepEqual(next(issues, [12]), { ready: [[20, [21, 22]]], finished: [10], early: [], blocked: [] });
});

test("offers nothing when every spec is closed", () => {
  const closed = { open: false };
  assert.deepEqual(next(sample({ 10: closed, 20: closed })), { ready: [], finished: [], early: [], blocked: [] });
});

test("reports open tasks without a spec and ignores closed ones", () => {
  const issues = [...sample(), issue(30), issue(31, { open: false }), issue(32, { labels: ["bug"] })];
  assert.deepEqual(buildPlan(issues).orphans.map((i) => i.number), [30]);
});

test("refuses a plan without specs", () => {
  assert.throws(() => buildPlan([issue(1, { labels: ["wayfinder:map"] })]), /no sub-issue labelled spec/);
});
