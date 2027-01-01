// Writes stored values of variables into the local file that sets them (ADR 0018). Only into a file that git ignores, and
// only at its end: what is in the file already stays as it is. Values pass through here and are kept nowhere else.
import { chmod } from 'node:fs/promises'
import { parseEnv } from 'node:util'
import type { VariableValues } from '@adlc/contracts'
import type { EnvironmentDescription } from '@adlc/core/environment'
import { CommandProblem } from '../debug/command.js'
import { isKnownEnvFile } from '../runs/evidence.js'
import type { WorkFolder } from '../runs/folder.js'
import type { GitFiles } from '../runs/git.js'

export interface FillPlan {
  /** From the folder of the project. */
  file: string
  exists: boolean
  names: string[]
}

type Place = { folder: WorkFolder; git: GitFiles }

/** What the file sets now. An empty one is not set. */
const setIn = (text: string): Record<string, string> =>
  Object.fromEntries(Object.entries(parseEnv(text)).flatMap(([name, value]) => (value ? [[name, value]] : [])))

/** @throws CommandProblem when no file of the project is safe to write to. */
async function checkFile({ folder, git }: Place, file: string): Promise<string | null> {
  // ADLC takes the values of these files out of evidence, logs and prompts. It would not know those of another file.
  if (!isKnownEnvFile(file)) {
    throw new CommandProblem(`${file} is not a .env file, and ADLC writes values only into one. Add them by hand.`)
  }
  let text: string | null
  try {
    text = await folder.read(file)
  } catch {
    throw new CommandProblem(`${file} is behind a link or cannot be read, so nothing was written to it.`)
  }
  if ((await git.isTracked(file)) || !(await git.isIgnored(file))) {
    throw new CommandProblem(
      `Git does not ignore ${file}, so the values could be committed. Add it to .gitignore, and take it out of git if it ` +
        'is there.',
    )
  }
  return text
}

/**
 * Where the values of these variables would go. Null when there is nothing to do.
 * @param missing Those that the check did not find.
 * @param stored Those that the project has a value for.
 * @throws CommandProblem when there is no safe file for them.
 */
export async function planFill(
  place: Place,
  { envFiles }: Pick<EnvironmentDescription, 'envFiles'>,
  missing: readonly string[],
  stored: readonly string[],
): Promise<FillPlan | null> {
  const names = missing.filter((name) => stored.includes(name))
  // Without a file nothing would read the values.
  if (names.length === 0 || envFiles.length === 0) return null
  let problem: unknown
  // The first one that is safe: a project can have one in git with values for everybody, and another for each person.
  for (const file of envFiles) {
    try {
      return { file, exists: (await checkFile(place, file)) !== null, names }
    } catch (error) {
      problem ??= error
    }
  }
  throw problem
}

/** One line of a .env file. Null when no way of quoting keeps the value as it is. */
export function envLine(name: string, value: string): string | null {
  const ways = [/^[\w./:@%+,=-]+$/.test(value) ? value : null, `'${value}'`, `"${value}"`, `\`${value}\``]
  for (const way of ways) {
    if (way === null) continue
    const line = `${name}=${way}`
    // Read back with the rest of a file after it: a quote inside could end the value early.
    const read = parseEnv(`${line}\nADLC_NEXT=1\n`)
    if (read[name] === value && read.ADLC_NEXT === '1' && Object.keys(read).length === 2) return line
  }
  return null
}

/** Writes them, and returns the names that were written. One that got a value in the meantime is left alone. */
export async function fill(
  place: Place,
  { file, names, exists }: FillPlan,
  { values }: VariableValues,
): Promise<{ written: string[] }> {
  // A question can stay open for long, so everything is looked at again.
  const text = (await checkFile(place, file)) ?? ''
  const before = setIn(text)
  const wanted = values.filter(({ name }) => names.includes(name) && before[name] === undefined)
  if (wanted.length === 0) return { written: [] }
  const newLine = text.includes('\r\n') ? '\r\n' : '\n'
  const lines = wanted.map(({ name, value }) => {
    const line = envLine(name, value)
    if (line === null)
      throw new CommandProblem(`The value of ${name} has every kind of quote. Add it to ${file} by hand.`)
    return line + newLine
  })
  const added = (text === '' || text.endsWith('\n') ? '' : newLine) + lines.join('')
  const after = setIn(text + added)
  const isGood =
    Object.entries(before).every(([name, value]) => after[name] === value) &&
    wanted.every(({ name, value }) => after[name] === value)
  if (!isGood) {
    throw new CommandProblem(`${file} has a quote that does not end, so nothing was written to it. Correct it first.`)
  }
  await place.folder.append(file, added)
  // Only for this person. The rights of a file that was there are theirs to choose.
  if (!exists) await chmod(await place.folder.locate(file), 0o600)
  return { written: wanted.map(({ name }) => name) }
}
