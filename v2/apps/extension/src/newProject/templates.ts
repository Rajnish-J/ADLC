// The templates of a new project, and how one becomes files. They lie in `templates/`, one file for each, with `.template`
// after the name: so neither git, nor a test, nor a linter of this repository takes them for its own. Every version in
// them is in `templates/versions.json`.
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

export const TEMPLATES = [
  { id: 'blank', label: 'Blank', detail: 'A README and nothing else. Bring your own stack.', suffix: '' },
  {
    id: 'nextjs',
    label: 'Next.js',
    detail: 'A web app with TypeScript and Tailwind CSS. Needs Node.js.',
    suffix: '-web',
  },
  { id: 'fastapi', label: 'FastAPI', detail: 'An HTTP service in Python. Needs uv.', suffix: '-api' },
  { id: 'python-cli', label: 'Python CLI', detail: 'A command in Python. Needs uv.', suffix: '-cli' },
] as const
export type Template = (typeof TEMPLATES)[number]

const ENDING = '.template'
const DEVCONTAINER = '.devcontainer'
/** npm allows 214 characters. A folder of this name has to fit in a path too. */
const NAME_MAX = 50

export interface NewProject {
  /** As people write it. */
  name: string
  /** Stands in for a name that has no letter of the alphabet, such as one in Japanese. */
  key: string
}

/**
 * The name of the package, which npm and Python both take: small letters, digits and hyphens, with a letter first. The
 * ending keeps it apart from packages that the template itself uses, such as `next`, and from words of Python.
 */
export function packageName({ name, key }: NewProject, suffix: string): string {
  const plain = (text: string) =>
    text
      .normalize('NFKD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
  const words = plain(name) || plain(key)
  const started = /^[a-z]/.test(words) ? words : `app-${words}`.replace(/-$/, '')
  const short = started.slice(0, NAME_MAX).replace(/-$/, '')
  return short.endsWith(suffix) ? short : short + suffix
}

/** What a placeholder stands for. */
function valuesOf(project: NewProject, { suffix }: Template, versions: Record<string, Record<string, string>>) {
  const name = project.name.replace(/\s+/g, ' ').trim() || project.key
  const ofPackage = packageName(project, suffix)
  const values = new Map([
    // Only for text. In code it would end a string that it is in.
    ['name', name],
    // With its quotes. JSON, TypeScript, Python and TOML all read it the same way.
    ['json', JSON.stringify(name)],
    ['package', ofPackage],
    ['module', ofPackage.replaceAll('-', '_')],
  ])
  for (const [kind, all] of Object.entries(versions)) {
    for (const [what, version] of Object.entries(all)) values.set(`${kind}.${what}`, version)
  }
  return values
}

/** The files of a project, by their path. Nothing is written. */
export async function filesOf(
  folder: string,
  template: Template,
  project: NewProject,
  { devcontainer }: { devcontainer: boolean },
): Promise<Map<string, string>> {
  const versions = JSON.parse(await readFile(join(folder, 'versions.json'), 'utf8')) as Record<
    string,
    Record<string, string>
  >
  const values = valuesOf(project, template, versions)
  // In one pass, so a name that looks like a placeholder stays as it is.
  const fill = (text: string) =>
    text.replace(/\{\{([^{}]+)\}\}/g, (_, name: string) => {
      const value = values.get(name)
      if (value === undefined) throw new Error(`The template ${template.id} has an unknown placeholder: ${name}`)
      return value
    })
  const root = join(folder, template.id)
  const entries = await readdir(root, { recursive: true, withFileTypes: true })
  const files = new Map<string, string>()
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(ENDING)) continue
    const from = join(entry.parentPath, entry.name)
    const path = fill(from.slice(root.length + 1, -ENDING.length).replaceAll('\\', '/'))
    if (!devcontainer && path.startsWith(`${DEVCONTAINER}/`)) continue
    // A checkout on Windows can have other line ends.
    files.set(path, fill((await readFile(from, 'utf8')).replaceAll('\r\n', '\n')))
  }
  return new Map([...files].sort(([a], [b]) => a.localeCompare(b)))
}

/** Writes them. A file that is there already makes it fail, and keeps its content. */
export async function writeFiles(folder: string, files: ReadonlyMap<string, string>): Promise<void> {
  for (const [path, text] of files) {
    const to = join(folder, path)
    await mkdir(dirname(to), { recursive: true })
    await writeFile(to, text, { flag: 'wx' })
  }
}

/** False for one that is not there, too. */
export const isEmptyFolder = async (folder: string): Promise<boolean> =>
  (await readdir(folder).catch(() => null))?.length === 0
