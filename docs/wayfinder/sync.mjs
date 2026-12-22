#!/usr/bin/env node
// Mirror the wayfinder map from GitHub Issues into docs/wayfinder/ as markdown.
//
// GitHub is the source of truth. This copy is read-only: edit the issue, then re-run
//   node docs/wayfinder/sync.mjs
// Needs only Node 20+ and an authenticated `gh` CLI. No npm dependencies.
//
// Layout written (everything except README.md and the .mjs files is regenerated):
//   map.md                         the map issue
//   execution-plan.md              any other `wayfinder:map` child of the map (the plan)
//   specs/NN-<slug>/spec.md        a spec
//   specs/NN-<slug>/tasks/<n>-<slug>.md   the spec's sub-issues
//
// Every file is rendered before anything on disk changes, so a failed GitHub call leaves the mirror untouched.

import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildPlan, fetchIssues } from "./plan.mjs";

const OUT = dirname(fileURLToPath(import.meta.url));

const { repo, issues } = fetchIssues();
const { map, plans, specs, orphans, byNumber } = buildPlan(issues);

const blocking = new Map();
for (const i of issues) for (const b of i.blockedBy) blocking.set(b, [...(blocking.get(b) ?? []), i.number]);

const slug = (s) =>
  s.replace(/^\[[^\]]*\]\s*/, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);
const clean = (body) => (body ?? "").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").trim();
const ref = (n) => {
  const i = byNumber.get(n);
  return i ? `#${n} ${i.title}` : `#${n}`;
};
const yamlList = (nums) =>
  nums.length ? `\n${[...nums].sort((a, b) => a - b).map((n) => `  - ${JSON.stringify(ref(n))}`).join("\n")}` : " []";

function render(issue) {
  const n = issue.number;
  const front = [
    "---",
    `issue: ${n}`,
    `title: ${JSON.stringify(issue.title)}`,
    `url: ${issue.url}`,
    `state: ${issue.open ? "open" : "closed"}`,
    `labels: [${issue.labels.join(", ")}]`,
    `assignees: [${issue.assignees.join(", ")}]`,
    `parent: ${issue.parent ? JSON.stringify(ref(issue.parent)) : "null"}`,
    `blocked_by:${yamlList(issue.blockedBy)}`,
    `blocking:${yamlList(blocking.get(n) ?? [])}`,
    "---",
  ].join("\n");
  const banner =
    `> Generated from GitHub issue [#${n}](${issue.url}). Do not edit here: ` +
    "edit the issue, then run `node docs/wayfinder/sync.mjs`.";
  return `${front}\n\n# ${issue.title}\n\n${banner}\n\n${clean(issue.body)}\n`;
}

const files = new Map([["map.md", render(map)]]);
for (const [idx, p] of plans.entries()) files.set(idx === 0 ? "execution-plan.md" : `plan-${p.number}.md`, render(p));
let taskCount = 0;
for (const [idx, { spec, tasks }] of specs.entries()) {
  const dir = join("specs", `${String(idx + 1).padStart(2, "0")}-${slug(spec.title)}`);
  files.set(join(dir, "spec.md"), render(spec));
  for (const t of tasks) {
    files.set(join(dir, "tasks", `${String(t.number).padStart(2, "0")}-${slug(t.title)}.md`), render(t));
    taskCount++;
  }
}

rmSync(join(OUT, "specs"), { recursive: true, force: true });
for (const [path, content] of files) {
  mkdirSync(dirname(join(OUT, path)), { recursive: true });
  writeFileSync(join(OUT, path), content, "utf8");
}

console.log(`Synced ${repo}: map #${map.number}, ${plans.length} plan, ${specs.length} specs, ${taskCount} tasks.`);
if (orphans.length) {
  console.warn(`Open issues without a spec (not written): ${orphans.map((o) => `#${o.number}`).join(", ")}`);
}
