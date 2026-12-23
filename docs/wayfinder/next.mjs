#!/usr/bin/env node
// Show which specs and sub-issues can be started now, from the live GitHub issues.
//
//   node docs/wayfinder/next.mjs                      what is ready now
//   node docs/wayfinder/next.mjs --assume-closed 3,5  what is ready once #3 and #5 are closed
//
// Needs Node 20+ and an authenticated `gh` CLI.

import { parseArgs } from "node:util";
import { buildPlan, fetchIssues, pickNext } from "./plan.mjs";

const { values } = parseArgs({ options: { "assume-closed": { type: "string", default: "" } } });
const assumeClosed = values["assume-closed"].split(",").map((s) => s.trim().replace(/^#/, "")).filter(Boolean).map(Number);
if (assumeClosed.some((n) => !Number.isInteger(n) || n < 1)) {
  console.error("--assume-closed takes issue numbers, for example: --assume-closed 3,5");
  process.exit(1);
}

const plan = buildPlan(fetchIssues().issues);
const unknown = assumeClosed.filter((n) => !plan.byNumber.has(n));
if (unknown.length) {
  console.error(`No such issue: ${unknown.map((n) => `#${n}`).join(", ")}`);
  process.exit(1);
}
const { ready, finished, early, blocked } = pickNext(plan, assumeClosed);

const name = (i) => `#${i.number} ${i.title}${i.assignees.length ? ` (assigned to ${i.assignees.join(", ")})` : ""}`;
const section = (title, lines) => lines.length && console.log(`${title}\n${lines.map((l) => `  ${l}`).join("\n")}\n`);

if (assumeClosed.length) console.log(`Assuming closed: ${assumeClosed.map((n) => `#${n}`).join(", ")}\n`);
section("Ready to start", ready.flatMap(({ spec, tasks, openCount }) => [
  `${name(spec)} - ${openCount} open`,
  ...tasks.map((t) => `  ${name(t)}`),
]));
section("Can start early (the spec as a whole is still blocked)", early.map(({ spec, task }) => `${name(task)} - spec #${spec.number}`));
section("Ready to close (every sub-issue is done)", finished.map(name));
section("Blocked specs", blocked.map(({ spec, waitingFor }) => `${name(spec)} - waits for ${waitingFor.sort((a, b) => a - b).map((n) => `#${n}`).join(", ")}`));
if (!ready.length && !finished.length && !early.length && !blocked.length) console.log("Every spec is closed.");
