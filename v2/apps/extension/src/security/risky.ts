// Finds lines that switch off a check, in what a run added or took away. A note for a person who reads the change, not a
// verdict: each of them can be right. So it has few patterns, which seldom hit anything else.
import { extname } from 'node:path'
import { POLICY_FINDINGS_MAX } from '@adlc/contracts'
import type { RunFacts } from '../runs/changes.js'
import type { AddedText } from '../runs/git.js'
import type { Scan } from './secrets.js'

/** A longer line was written by a program. */
const LINE_MAX = 1_000
const PATH_MAX = 1_000
/** Texts that talk about code, and files that programs write. */
const NO_CODE = new Set(['.md', '.mdx', '.txt', '.rst', '.adoc', '.lock', '.svg', '.csv', '.snap', '.map', '.patch'])
const COMMENT = /^\s*(?:\/\/|\/?\*|#(?!!|\[)|--\s|<!--)/

interface Pattern {
  kind: string
  wanted: RegExp
  /** Only in files with such a path. */
  in?: RegExp
  /** It is written as a comment. */
  isComment?: boolean
}

export const RISKY_PATTERNS: Pattern[] = [
  {
    kind: 'tls-check-switched-off',
    wanted:
      /\brejectUnauthorized['"]?\s*[:=]\s*false\b|\bNODE_TLS_REJECT_UNAUTHORIZED\b['"\]]*\s*[:=]\s*['"]?0|\bverify\s*=\s*False\b|\b_create_unverified_context\b|\bCERT_NONE\b|\bInsecureSkipVerify\s*:\s*true\b|\bcurl\s(?:[^|;&]*\s)?(?:-[a-zA-Z]*k[a-zA-Z]*|--insecure)(?:\s|$)|\bGIT_SSL_NO_VERIFY\s*[:=]\s*['"]?(?:1|true)|\bstrict-ssl\s*[= ]\s*false\b|\bsslVerify\s*[= ]\s*false\b/,
  },
  {
    kind: 'shell-with-outside-text',
    wanted:
      /(?:(?<![\w.$])|\b(?:child_process|cp)\.)exec(?:Sync)?\(\s*(?:`[^`]*\$\{|(['"])[^'"]*\1\s*\+)|\bos\.(?:system|popen)\(\s*(?:[rR]?[fF]['"]|[\w.]+\s*[,+)]|(['"])[^'"]*\2\s*[+%])|\bshell\s*=\s*True\b|\bshell\s*:\s*true\b/,
  },
  {
    // The title of an issue is put into the command as it is.
    kind: 'shell-with-outside-text',
    in: /(?:^|\/)\.github\/(?:workflows|actions)\//,
    wanted: /\$\{\{\s*github\.(?:head_ref|event\.[\w.]*(?:title|body|message|label|ref|email|name))\s*\}\}/,
  },
  {
    kind: 'skipped-test',
    wanted:
      /(?<![\w.$])(?:it|test|describe|suite|context)(?:\.\w+)*\.(?:skip|todo|only|fixme|failing)\b|(?<![\w.$])(?:xit|xdescribe|xtest|fit|fdescribe)\(|@pytest\.mark\.(?:skip|xfail)|\bpytest\.skip\(|@(?:unittest\.)?skip(?:If|Unless)?\(|\bself\.skipTest\(|\bt\.Skip(?:f|Now)?\(|^\s*@(?:Disabled|Ignore)\b|#\[ignore\b|\[(?:Fact|Theory)\(\s*Skip\b/,
  },
  {
    kind: 'check-switched-off',
    isComment: true,
    wanted: /\beslint-disable(?!-(?:next-)?line)\b|@ts-nocheck\b|#\s*nosec\b|\bmypy:\s*ignore-errors\b/,
  },
  { kind: 'check-switched-off', wanted: /\bcontinue-on-error\s*:\s*true\b|\bgit\s[^|;&]*--no-verify\b/ },
]

/** The names of functions that decide who may do something. Without one of them, everybody may. */
const PERMISSION =
  /(?<!function\s|def\s)\b(assertCan|authori[sz]e\w*|(?:require|ensure|check|verify|assert)_?(?:Auth|Login|Role|Permission|Access|Admin|User|Owner|Session)\w*|(?:login|permission|roles?)_required|(?:has|is)_?(?:Permission|Role|Admin|Allowed|Authori[sz]ed|Authenticated)\w*|PreAuthorize)(?=\s*\(|\s*$)/gi
const IS_TEST = /(?:^|\/)(?:tests?|__tests__|e2e|spec)\/|[._-](?:test|spec|e2e)\.\w+$|(?:^|\/)test_[^/]+$/

interface Place {
  path: string
  line: number
  kind: string
}

export function scanRisky({ added }: Pick<RunFacts, 'added'>): Scan {
  const scan: Scan = { scan: 'risky_changes', problem: null, findings: [], count: 0 }
  if (!added) return { ...scan, problem: 'Too much text is new to look at each line.' }
  const code = added.filter(({ path }) => path.length <= PATH_MAX && !NO_CODE.has(extname(path).toLowerCase()))
  const found = [...code.flatMap(switchedOff), ...lostChecks(code)]
  scan.count = found.length
  // The kind names it, so that one kind in one file can be excepted. Code never leaves the computer.
  const findings = found.slice(0, POLICY_FINDINGS_MAX)
  scan.findings = findings.map((place) => ({ ...place, text: null, fingerprint: place.kind }))
  return scan
}

const linesOf = (parts: AddedText['parts']) =>
  parts.flatMap(({ line, text }) =>
    text
      .split('\n')
      .map((content, at) => ({ line: line + at, content }))
      .filter(({ content }) => content.length <= LINE_MAX),
  )

function switchedOff({ path, parts }: AddedText): Place[] {
  const patterns = RISKY_PATTERNS.filter((pattern) => pattern.in?.test(path) ?? true)
  return linesOf(parts).flatMap(({ line, content }) => {
    const isComment = COMMENT.test(content)
    const hits = patterns.filter((one) => (one.isComment || !isComment) && one.wanted.test(content))
    return [...new Set(hits.map(({ kind }) => kind))].map((kind) => ({ path, line, kind }))
  })
}

/** Checks that are gone, and not only at another place. */
function lostChecks(files: AddedText[]): Place[] {
  const left = new Map<string, number>()
  const code = files.filter(({ path }) => !IS_TEST.test(path))
  for (const { parts } of code) {
    for (const { content } of linesOf(parts))
      for (const name of namesIn(content)) left.set(name, (left.get(name) ?? 0) + 1)
  }
  return code.flatMap(({ path, removed }) =>
    removed.flatMap(({ line, text }) =>
      linesOf([{ line, text }]).flatMap(({ content }) =>
        namesIn(content).flatMap((name) => {
          const moved = left.get(name) ?? 0
          left.set(name, moved - 1)
          return moved > 0 ? [] : [{ path, line, kind: 'permission-check-removed' }]
        }),
      ),
    ),
  )
}

const namesIn = (line: string) =>
  COMMENT.test(line) || /^\s*(?:import|from|export \{)\b/.test(line)
    ? []
    : [...line.matchAll(PERMISSION)].map(([, name = '']) => name)
