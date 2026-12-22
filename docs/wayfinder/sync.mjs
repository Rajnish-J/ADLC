#!/usr/bin/env node
// Mirror the wayfinder map from GitHub Issues into docs/wayfinder/ as markdown.
//
// GitHub is the source of truth. This copy is read-only: edit the issue, then re-run
//   node docs/wayfinder/sync.mjs
// Needs only Node 20+ and an authenticated `gh` CLI. No npm dependencies.
//
// Layout written (everything except README.md and this script is regenerated):
//   map.md                         the map issue
//   execution-plan.md              any other `wayfinder:map` child of the map (the plan)
//   epics/NN-<slug>/README.md      an epic
//   epics/NN-<slug>/spec.md        the epic's [Spec] sub-issue
//   epics/NN-<slug>/tasks/<n>-<slug>.md   the spec's sub-issues (or the epic's own)

import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const OUT = dirname(fileURLToPath(import.meta.url));
const MAP_LABEL = "wayfinder:map";

function gh(args) {
  return execFileSync("gh", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
}
function ghJson(args) {
  return JSON.parse(gh(args));
}
function api(path) {
  try {
    return ghJson(["api", path]);
  } catch {
    return null; // endpoint unavailable (e.g. dependencies API on an older GHES)
  }
}

const repo = ghJson(["repo", "view", "--json", "nameWithOwner"]).nameWithOwner;

const issues = ghJson([
  "issue", "list", "--state", "all", "--limit", "1000",
  "--json", "number,title,body,labels,state,url,assignees",
]);
const byNumber = new Map(issues.map((i) => [i.number, i]));

const labelsOf = (i) => i.labels.map((l) => l.name);
const isMap = (i) => labelsOf(i).includes(MAP_LABEL);

// The root map: a wayfinder:map issue that is nobody's sub-issue.
const subIssues = new Map(); // parent -> [child numbers]
const parentOf = new Map(); // child -> parent
function children(n) {
  if (!subIssues.has(n)) {
    const list = api(`repos/${repo}/issues/${n}/sub_issues?per_page=100`) ?? [];
    subIssues.set(n, list.map((c) => c.number));
    for (const c of list) parentOf.set(c.number, n);
  }
  return subIssues.get(n);
}

const maps = issues.filter(isMap);
for (const m of maps) children(m.number);
const root = maps.find((m) => !parentOf.has(m.number));
if (!root) throw new Error(`No root issue labelled ${MAP_LABEL} found in ${repo}.`);

const rootChildren = children(root.number).map((n) => byNumber.get(n)).filter(Boolean);
const planIssues = rootChildren.filter(isMap);
const epics = rootChildren.filter((i) => !isMap(i));
// Tasks are sub-issues of an epic's spec, or of the epic itself.
const isSpec = (i) => /^\[Spec\]/i.test(i.title);
function epicIssues(epic) {
  const direct = children(epic.number).map((n) => byNumber.get(n)).filter(Boolean);
  const underSpecs = direct.filter(isSpec).flatMap((s) => children(s.number).map((n) => byNumber.get(n)).filter(Boolean));
  return [...direct, ...underSpecs];
}
for (const e of epics) epicIssues(e);

// Blocking edges.
const blockedBy = new Map();
const blocking = new Map();
for (const i of issues) {
  const list = api(`repos/${repo}/issues/${i.number}/dependencies/blocked_by?per_page=100`) ?? [];
  blockedBy.set(i.number, list.map((b) => b.number));
  for (const b of list) {
    if (!blocking.has(b.number)) blocking.set(b.number, []);
    blocking.get(b.number).push(i.number);
  }
}

const slug = (s) =>
  s.replace(/^\[[^\]]*\]\s*/, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);
const clean = (body) => (body ?? "").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").trim();
const ref = (n) => {
  const i = byNumber.get(n);
  return i ? `#${n} ${i.title}` : `#${n}`;
};
const yamlList = (nums) => (nums.length ? `\n${nums.map((n) => `  - ${JSON.stringify(ref(n))}`).join("\n")}` : " []");

function render(issue) {
  const n = issue.number;
  const parent = parentOf.get(n);
  const front = [
    "---",
    `issue: ${n}`,
    `title: ${JSON.stringify(issue.title)}`,
    `url: ${issue.url}`,
    `state: ${issue.state.toLowerCase()}`,
    `labels: [${labelsOf(issue).join(", ")}]`,
    `assignees: [${issue.assignees.map((a) => a.login).join(", ")}]`,
    `parent: ${parent ? JSON.stringify(ref(parent)) : "null"}`,
    `blocked_by:${yamlList(blockedBy.get(n) ?? [])}`,
    `blocking:${yamlList((blocking.get(n) ?? []).sort((a, b) => a - b))}`,
    "---",
  ].join("\n");
  const banner =
    `> Generated from GitHub issue [#${n}](${issue.url}). Do not edit here: ` +
    "edit the issue, then run `node docs/wayfinder/sync.mjs`.";
  return `${front}\n\n# ${issue.title}\n\n${banner}\n\n${clean(issue.body)}\n`;
}

function write(path, content) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content, "utf8");
}

// Regenerate.
rmSync(join(OUT, "epics"), { recursive: true, force: true });
write(join(OUT, "map.md"), render(root));
for (const [idx, p] of planIssues.entries()) {
  write(join(OUT, idx === 0 ? "execution-plan.md" : `plan-${p.number}.md`), render(p));
}

let taskCount = 0;
for (const [idx, epic] of epics.entries()) {
  const dir = join(OUT, "epics", `${String(idx + 1).padStart(2, "0")}-${slug(epic.title)}`);
  write(join(dir, "README.md"), render(epic));
  const kids = epicIssues(epic);
  for (const k of kids.sort((a, b) => a.number - b.number)) {
    if (isSpec(k)) {
      write(join(dir, "spec.md"), render(k));
    } else {
      write(join(dir, "tasks", `${String(k.number).padStart(2, "0")}-${slug(k.title)}.md`), render(k));
      taskCount++;
    }
  }
}

const covered = new Set([root.number, ...planIssues.map((p) => p.number), ...epics.map((e) => e.number)]);
for (const e of epics) for (const i of epicIssues(e)) covered.add(i.number);
const orphans = issues.filter((i) => !covered.has(i.number) && labelsOf(i).some((l) => l.startsWith("wayfinder:")));

console.log(`Synced ${repo}: map #${root.number}, ${planIssues.length} plan, ${epics.length} epics, ${taskCount} tasks.`);
if (orphans.length) {
  console.warn(`Not under any epic (not written): ${orphans.map((o) => `#${o.number}`).join(", ")}`);
}
