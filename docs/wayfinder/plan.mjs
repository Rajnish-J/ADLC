// Reads the v2 plan from GitHub Issues: the map, its specs and their sub-issues. Used by sync.mjs and next.mjs.
// Any GitHub error throws, so callers never work from a partial plan.

import { execFileSync } from "node:child_process";

const QUERY = `query($owner: String!, $name: String!, $endCursor: String) {
  repository(owner: $owner, name: $name) {
    issues(first: 100, after: $endCursor) {
      pageInfo { hasNextPage endCursor }
      nodes {
        number title body state url
        parent { number }
        subIssues(first: 100) { totalCount nodes { number } }
        blockedBy(first: 50) { totalCount nodes { number } }
        labels(first: 50) { totalCount nodes { name } }
        assignees(first: 20) { totalCount nodes { login } }
      }
    }
  }
}`;

const gh = (args) => execFileSync("gh", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });

function list(issue, field, key) {
  const { totalCount, nodes } = issue[field];
  if (totalCount !== nodes.length) throw new Error(`#${issue.number}: read ${nodes.length} of ${totalCount} ${field}.`);
  return nodes.map((n) => n[key]);
}

/** Every issue in the repository, as plain data. */
export function fetchIssues() {
  const repo = JSON.parse(gh(["repo", "view", "--json", "nameWithOwner"])).nameWithOwner;
  const [owner, name] = repo.split("/");
  const pages = JSON.parse(
    gh(["api", "graphql", "--paginate", "--slurp", "-f", `query=${QUERY}`, "-f", `owner=${owner}`, "-f", `name=${name}`]),
  );
  const issues = pages.flatMap((p) => p.data.repository.issues.nodes).map((i) => ({
    number: i.number,
    title: i.title,
    body: i.body,
    open: i.state === "OPEN",
    url: i.url,
    parent: i.parent?.number ?? null,
    subIssues: list(i, "subIssues", "number"),
    blockedBy: list(i, "blockedBy", "number"),
    labels: list(i, "labels", "name"),
    assignees: list(i, "assignees", "login"),
  }));
  return { repo, issues };
}

/** The map, the plan issues beside the specs, and each spec with its tasks, in GitHub's order. */
export function buildPlan(issues) {
  const byNumber = new Map(issues.map((i) => [i.number, i]));
  const isMap = (i) => i.labels.includes("wayfinder:map");
  const isSpec = (i) => i.labels.includes("spec");
  const childrenOf = (i) => i.subIssues.map((n) => byNumber.get(n)).filter(Boolean);

  const map = issues.find((i) => isMap(i) && i.parent === null);
  if (!map) throw new Error("No root issue labelled wayfinder:map.");
  const plans = childrenOf(map).filter(isMap);
  const specs = childrenOf(map).filter(isSpec).map((spec) => ({ spec, tasks: childrenOf(spec) }));
  if (!specs.length) throw new Error(`Map #${map.number} has no sub-issue labelled spec.`);

  const covered = new Set([map, ...plans, ...specs.flatMap((s) => [s.spec, ...s.tasks])].map((i) => i.number));
  const orphans = issues.filter(
    (i) => i.open && !covered.has(i.number) && i.labels.some((l) => l === "spec" || l.startsWith("wayfinder:")),
  );
  return { map, plans, specs, orphans, byNumber };
}

/**
 * What can be worked on, treating `assumeClosed` as already closed.
 * - ready: specs with no open blocker, with their unblocked tasks
 * - finished: open specs whose tasks are all closed
 * - early: unblocked tasks of specs that are still blocked
 * - blocked: specs with the open issues they wait for
 */
export function pickNext({ specs, byNumber }, assumeClosed = []) {
  const assumed = new Set(assumeClosed);
  const isOpen = (i) => i.open && !assumed.has(i.number);
  const blockers = (i) => i.blockedBy.filter((n) => !byNumber.has(n) || isOpen(byNumber.get(n)));

  const result = { ready: [], finished: [], early: [], blocked: [] };
  for (const { spec, tasks } of specs) {
    if (!isOpen(spec)) continue;
    const openTasks = tasks.filter(isOpen);
    const startable = openTasks.filter((t) => blockers(t).length === 0);
    if (tasks.length && !openTasks.length) result.finished.push(spec);
    else if (blockers(spec).length) {
      result.blocked.push({ spec, waitingFor: blockers(spec) });
      result.early.push(...startable.map((task) => ({ spec, task })));
    } else result.ready.push({ spec, tasks: startable, openCount: openTasks.length });
  }
  return result;
}
