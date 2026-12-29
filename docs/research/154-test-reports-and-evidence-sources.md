# Research: test reports and evidence sources

- **Issue:** [#154](https://github.com/Rajnish-J/ADLC/issues/154), part of spec [#153](https://github.com/Rajnish-J/ADLC/issues/153)
- **Unblocks:** [#155](https://github.com/Rajnish-J/ADLC/issues/155) (schema), [#156](https://github.com/Rajnish-J/ADLC/issues/156) (runner and collectors), [#160](https://github.com/Rajnish-J/ADLC/issues/160) (flaky tests)
- **Researched:** 2026-12-29, with Vitest 5.1.2, Jest 30.5.2, Playwright 1.63.0 and pytest 9.2.0

Each runner was run on a small made-up shop. Statements marked **(seen)** come from those runs. Their reports are in
[`v2/tests/reports/`](../../v2/tests/reports/README.md), and the tests of later tasks use them. Numbers in brackets point
to the [sources](#9-sources).

## 1. Summary and recommendations

**First version**

| Question | Recommendation |
|---|---|
| Which report? | JSON for Vitest, Jest and Playwright. JUnit XML for pytest and everything else |
| How to turn it on? | Flags at the end of the project's own command (§3). No file of the project changes |
| Browser evidence? | Read the Playwright trace, only the fields listed in §4, and only for versions we know |
| How to connect? | By time, then method and path of the request, then file and line. Not by request id (§5) |
| OpenTelemetry? | Not in the first version (§6) |
| What is flaky? | The same test both passed and failed on the same code (§7) |

**Three traps that a reader must handle**

1. **A file that cannot be loaded is not a failed test (seen).** Vitest counts 2 failed tests of 5, and the broken file
   is not among them. A reader that trusts the counts can report "0 failed" for a run that failed. Read the status of
   every file too, and treat a failed exit code without a failed test as an error.
2. **A retried test looks like a passed one (seen).** Only Playwright calls it flaky. In the others, look for the traces
   of the first attempt (§2).
3. **The Playwright trace holds secrets (seen).** Cookies, headers, request bodies and pictures are all in it. The file
   itself must never leave the computer.

**Left out of the first version:** OpenTelemetry, request ids, coverage, pictures and videos, output of single tests,
and reports of other runners beyond JUnit XML.

## 2. What the reports contain

| Field | Vitest JSON | Jest JSON | Playwright JSON | pytest JUnit XML | JUnit XML in general |
|---|---|---|---|---|---|
| Name | `title`, `ancestorTitles`, `fullName` | the same | `specs[].title`, nested in `suites[]` | `name` and `classname` | `name` and `classname`, with no common rule |
| File | `testResults[].name`, absolute | the same | `file`, relative to `config.rootDir` | `file`, only with `junit_family=xunit1` | often missing |
| Line of the test | `location`, only with `--includeTaskLocation` | `location`, with `--testLocationInResults` | `line`, `column` | `line`, only with `xunit1`, counted from 0 | often missing |
| Status | `passed`, `failed`, `skipped` | `passed`, `failed`, `pending` | `expected`, `unexpected`, `flaky`, `skipped`; each attempt has its own | child element: `failure`, `error`, `skipped`, or none | the same |
| Duration | ms | ms | ms for each attempt | seconds, as text | seconds, as text |
| Error and stack | `failureMessages[]`, one text for both | the same, also `failureDetails` | `error.message`, `error.stack`, `error.location` | `message` and the text | the same, as free text |
| Retries | not counted | `invocations` | `results[]`, one for each attempt | the test appears once for each attempt | not described |
| File that cannot be loaded | file with `status: "failed"`, no tests, and `message` | the same | in `errors[]` | a test case with `error`, without a class | differs |
| Start time | `startTime` of the file | `startAt` of the test | `startTime` of each attempt | `timestamp` of the suite | of the suite, if at all |

**Retries in detail (seen)**

- **Vitest:** the test has `status: "passed"` and still has `failureMessages`. That is the only sign.
- **Jest:** `invocations` is 2 or more. `retryReasons` and `retryMessages` were empty.
- **Playwright:** the test has `status: "flaky"`, and `results[]` holds each attempt with its error.
- **pytest** with `pytest-rerunfailures`: the test appears twice. The first attempt has **no** failure, so it reads like
  a pass and is counted in `tests`. Put cases with the same class and name together: one failure makes it failed, and
  the number of cases less one is the number of retries. Whether a passed test failed first cannot be told for certain.

**What JUnit XML loses:** the start of each test, retries, the line of the error, the kinds of attachments, and the order
of attempts. Vitest's JUnit file also counts a broken file as one failed test, so its numbers differ from the JSON of the
same run: 6 tests and 3 failures, against 5 and 2 (seen).

**Colours:** Playwright puts terminal codes into its error messages (seen). `redactSecrets` in `packages/core` removes
them already.

## 3. Turning a report on from outside

| Runner | Add to the command | Notes |
|---|---|---|
| Vitest | `--reporter=default --reporter=json --outputFile.json=<file> --includeTaskLocation` | `--reporter` replaces the reporters of the config, so `default` keeps the output for people [3] |
| Jest | `--json --outputFile=<file> --testLocationInResults` | Other output goes to stderr [4] |
| Playwright | `--reporter=list,json --trace retain-on-failure --output <folder>` and the variable `PLAYWRIGHT_JSON_OUTPUT_FILE=<file>` | Reporters of the config do not run then, so its HTML report is missing |
| pytest | `--junitxml=<file> -o junit_family=xunit1` | Built in. A JSON report needs a plugin, so it would change the project |

- A command behind a script needs `--` first: `npm test -- --reporter=json`. pnpm and yarn differ, so the settings
  should name the runner and the full command, and a person confirms the result.
- pytest also reads flags from `PYTEST_ADDOPTS` (seen). That helps when pytest is started by another tool.
- Reports go to the `.adlc` folder, which git ignores. Delete an old report before each run: a crash would otherwise
  leave the report of the run before.

**Exit codes**

- pytest has a meaning for each code: 1 for failed tests, 2 for an interrupted run, 4 for wrong usage, 5 for no tests
  [5]. A file that cannot be loaded stops the whole run with code 2, and no other test runs (seen).
- Vitest, Jest and Playwright answered 1 for failed tests **and** for a file that cannot be loaded (seen).

So the code alone does not tell a failed test from a broken setup, except with pytest.

## 4. The Playwright trace

**What is in it (seen).** A zip with one JSON object in each line:

| File | Content | Use |
|---|---|---|
| `test.trace` | steps of the test, with file and line, and the error | which step failed |
| `N-trace.trace` | `console` events with type, text and place; actions; snapshots of the page | console errors |
| `N-trace.network` | one `resource-snapshot` for each request, in the form of a HAR entry | failed requests |
| `resources/`, `attachments/`, `screencast/` | bodies of requests and answers, attachments, pictures | never read |

**Is the format stable?** No. It is not documented, and version 1.63 writes `"version": 9`. Playwright's own viewer has a
conversion for each older version and refuses a newer one [2]. The documentation describes only the viewer [1].

**May we read it without the viewer?** Yes, it is a plain file on the developer's computer. But treat it as a source that
can disappear:

- Read the `version` first. For an unknown version, send no browser evidence and say so. The test results still work,
  because they come from the JSON report.
- Take only: type, text and place of a console event; method, address, status, start and duration of a request.
- Remove the values of the address's query, as redaction does for names that look secret.
- Set a limit for the size of an entry before unpacking it, because the file could be made to blow up.

**Times.** Events carry milliseconds of a clock that starts somewhere, `monotonicTime`. The first line has the same moment
as `wallTime`, so `wallTime + (time - monotonicTime)` is the real time. Requests have `startedDateTime` as well.

**Cost (seen).** 25 short tests with five page loads each, on one worker, each setting twice:

| `--trace` | Time | Left on disk |
|---|---|---|
| `off` | 5.9 s, 6.4 s | nothing |
| `retain-on-failure` | 7.4 s, 7.7 s | nothing for passed tests |
| `on` | 8.2 s, 7.9 s | 508 KB |

That is about a quarter more for very short tests. It is a small sample on one machine. The documentation calls `on`
"performance heavy" [1]. `retain-on-failure` is the right choice: it works without retries, unlike `on-first-retry`.

## 5. Connecting a request with a log line

| Way | Works when | Problem |
|---|---|---|
| Request id | the server sends one back and writes it to its log | We store no headers ([ADR 0011](../adr/0011-evidence-of-a-run.md)), and most projects have none |
| `traceparent` | the server knows OpenTelemetry or logs the header [7] | Playwright would have to send it, which changes the project's tests |
| Time and path | always, on one computer | Requests at the same time can be mixed up |

**Recommendation:** time first. The browser, the server and the tests run on the same computer, so there is one clock.

1. Take log lines from the start of the request to its end, and a little on both sides.
2. Prefer lines that name the path or the status of the request.
3. Prefer lines that look like an error.
4. When two requests fit equally well, show both and lower the confidence. Do not guess.

A log line without a time gets the moment at which the extension read it. That works only for a server that the extension
started. For a log file, lines without a time count only by their order.

An id that already stands in the text of a log line still helps, because lines with the same id belong together. Keeping
the id of a request would need a change of ADR 0011, so that is a decision for the repo owner.

## 6. OpenTelemetry

Node.js can be instrumented without changing code: with two packages and `NODE_OPTIONS="--require
@opentelemetry/auto-instrumentations-node/register"` [6]. That gives spans for requests and database calls, with one
trace id. For this feature:

- **For:** exact connections, also across services, and the time a database call took.
- **Against:** the packages must be installed in the project, something has to receive the data, it covers only the
  languages and libraries it knows, and spans can hold addresses and database statements that need redaction.

**Not worth it in the first version.** Projects that already log a trace id profit from §5 without extra work.

## 7. When is a test flaky?

Playwright calls a test flaky when it failed first and passed when retried [8]. pytest describes a flaky test as one that
sometimes passes and sometimes fails, without a clear reason [9]. In both cases the code did not change in between. So:

> A test is flaky when it both **passed and failed on the same code**: at least one pass and one failure with the same
> fingerprint of the working tree, in one run through a retry, or in two runs.

- **The same test** means the same runner, file and full name.
- **The same code** means the same commit and the same fingerprint of changed files. Without a fingerprint, a run does
  not count.
- **Show the numbers,** not only the word: "failed 3 of 20 runs on unchanged code, first on 12 December".
- **A run that was cancelled, or a file that could not be loaded,** does not count.
- **After 30 days** without a new sign, a test is not called flaky any more. The number is a proposal.
- **Not flaky:** a test that failed, was fixed and passes. The code is different.
- **Limit of the rule:** the environment is not part of the fingerprint. A database that was down for one run makes a
  test look flaky. So a diagnosis says "known to be flaky" next to the cause, and never instead of it.

## 8. What this means for the next tasks

- **#155:** a test result needs `retries`, and a test run needs a place for errors without a test (a broken file). The
  signature must ignore terminal codes, absolute paths, line numbers, ids and durations.
- **#156:** the settings name the runner, because the flags depend on it. The reader answers with a clear error for a
  missing, old or broken report.
- **#157:** the confidence of a connection by time alone is "medium" at most.
- **#160:** uses the rule in §7.

**Not tested:** Windows, older major versions of the runners, Playwright with several projects or browsers, tests in
parallel on many workers, and JUnit files of runners in other languages. Check the versions again when #156 starts.

## 9. Sources

Read on 2026-12-29.

1. Playwright 1.63, [Trace viewer](https://github.com/microsoft/playwright/blob/v1.63.0/docs/src/trace-viewer.md), and
   [Reporters](https://github.com/microsoft/playwright/blob/v1.63.0/docs/src/test-reporters-js.md)
2. `playwright-core` 1.63.0 from npm, `lib/coreBundle.js`: the conversions `_modernize_0_to_1` to `_modernize_8_to_9`, and
   the message "The trace was created by a newer version of Playwright and is not supported by this version of the viewer"
3. Vitest, [Reporters](https://github.com/vitest-dev/vitest/blob/main/docs/guide/reporters.md)
4. Jest, [CLI options](https://github.com/jestjs/jest/blob/main/docs/CLI.md)
5. pytest, [Exit codes](https://github.com/pytest-dev/pytest/blob/main/doc/en/reference/exit-codes.rst)
6. OpenTelemetry, [JavaScript zero-code instrumentation](https://opentelemetry.io/docs/zero-code/js/)
7. W3C, [Trace Context](https://github.com/w3c/trace-context/blob/main/spec/20-http_request_header_format.md)
8. Playwright 1.63, [Retries](https://github.com/microsoft/playwright/blob/v1.63.0/docs/src/test-retries-js.md)
9. pytest, [Flaky tests](https://github.com/pytest-dev/pytest/blob/main/doc/en/explanation/flaky.rst)
10. [JUnit XML, common conventions](https://github.com/testmoapp/junitxml), used for "JUnit XML in general"
