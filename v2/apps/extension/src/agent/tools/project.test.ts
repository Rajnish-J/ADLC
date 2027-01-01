import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { tempFolder, type TempFolder } from '../../testing/folder.js'
import { plainEditor } from '../../testing/plainEditor.js'
import { FILE_MAX_BYTES } from '../changes.js'
import { CodeReader } from '../code.js'
import { AgentFolder } from '../paths.js'
import { projectTools } from './project.js'

let folder: TempFolder
beforeEach(async () => {
  folder = await tempFolder()
})
afterEach(() => folder.remove())

async function run(name: string, input: object = {}) {
  const disk = { folder: await AgentFolder.open(folder.root), editor: plainEditor() }
  const tool = projectTools(new CodeReader(disk, async () => null)).find((one) => one.name === name)!
  expect(tool.changes).toBe(false)
  const signal = new AbortController().signal
  const call = await tool.prepare(tool.input.parse(input), signal)
  expect(call.question).toBeUndefined()
  return call.run(signal)
}

const PACKAGE = {
  name: 'demo-app',
  version: '1.2.3',
  engines: { node: '>=22' },
  scripts: { dev: 'next dev', test: 'vitest run' },
  dependencies: { next: '16.3.2', react: '19.2.8' },
  devDependencies: { typescript: '5.9.0' },
}
const writePackage = (path = 'package.json') => folder.write(path, JSON.stringify(PACKAGE))

describe('project_overview', () => {
  it('has the packages with their scripts as written, and the files that matter', async () => {
    await writePackage()
    await folder.write('api/pyproject.toml', '[project]\nname = "svc"\nrequires-python = ">=3.12"\n')
    await folder.write('api/pytest.ini', '[pytest]\n')
    await folder.write('.github/workflows/ci.yml', 'on: push\n')
    await folder.write('CLAUDE.md', 'x')
    await folder.write('old/pom.xml', '<project/>')
    await folder.write('node_modules/react/package.json', '{}')
    expect((await run('project_overview')).split('\n')).toEqual([
      '6 files. What git ignores is left out.',
      'Folders: api/ 2, .github/ 1, old/ 1',
      'Files by ending: .ini 1, .json 1, .md 1, .toml 1, .xml 1, .yml 1',
      '',
      'package.json: demo-app, 1.2.3, needs node >=22',
      '  dev: next dev',
      '  test: vitest run',
      'api/pyproject.toml: svc, needs python >=3.12',
      'Not read here: old/pom.xml',
      '',
      'Notes for agents: CLAUDE.md',
      'CI: .github/workflows/ci.yml',
      'Tests: api/pytest.ini',
    ])
  })

  it('works in an empty folder and without a manifest', async () => {
    expect(await run('project_overview')).toBe('There are no files here.')
    await folder.write('a.txt', 'x')
    expect(await run('project_overview')).toContain('No file of a package manager was found')
  })

  it('looks at one folder, and not outside', async () => {
    await writePackage('web/package.json')
    await folder.write('other/a.ts', '')
    const found = await run('project_overview', { path: 'web' })
    expect(found).toContain('1 file in web')
    expect(found).not.toContain('.ts')
    await expect(run('project_overview', { path: '../x' })).rejects.toThrow('..')
  })

  it('takes secrets out of scripts', async () => {
    const token = `ghp_${'a1B2'.repeat(9)}`
    await folder.write('package.json', JSON.stringify({ scripts: { ship: `TOKEN=${token} run` } }))
    expect(await run('project_overview')).not.toContain(token)
  })
})

describe('list_dependencies', () => {
  it('reads package.json, with or without what is for development', async () => {
    await writePackage()
    const all = await run('list_dependencies')
    expect(all).toContain('  next 16.3.2\n  react 19.2.8\n  typescript 5.9.0 (dev)')
    expect(all).toContain('not as installed')
    expect(await run('list_dependencies', { include_dev: false })).not.toContain('typescript')
  })

  it('reads the files of Python, Rust and Go', async () => {
    await folder.write('requirements.txt', '# a comment\n\nfastapi==0.115.0\nhttpx[http2]>=0.28 # why\n-r other.txt\n')
    await folder.write(
      'svc/pyproject.toml',
      `[project]
name = "svc" # "quoted"
dependencies = [
  "pydantic>=2", # [not closed
  'uvicorn[standard]',
]
[dependency-groups]
dev = ["pytest>=8", { include-group = "lint" }]
[tool.poetry.dependencies]
python = "^3.12"
rich = { version = "^13", extras = ["a"] }
`,
    )
    await folder.write(
      'rs/Cargo.toml',
      '[package]\nname = "box"\n[dependencies]\nserde = { version = "1", features = ["derive"] }\n[dev-dependencies]\ninsta = "1.4"\n',
    )
    await folder.write(
      'go/go.mod',
      'module example.com/app\n\ngo 1.23\n\nrequire (\n\tgithub.com/a/b v1.2.0\n\tgithub.com/c/d v0.1.0 // indirect\n)\nrequire github.com/e/f v2.0.0\n',
    )
    const found = await run('list_dependencies')
    expect(found).toContain(
      'requirements.txt:\n  fastapi ==0.115.0\n  httpx[http2] >=0.28\n  (-r other.txt was not followed.)',
    )
    expect(found).toContain('  pydantic >=2\n  uvicorn[standard]\n  pytest >=8 (dev)\n  rich ^13\n')
    expect(found).toContain('  serde 1\n  insta 1.4 (dev)')
    expect(found).toContain('  github.com/a/b v1.2.0\n  github.com/e/f v2.0.0\n  (Indirect ones are left out.)')
  })

  it('names a file that cannot be read, and goes on with the others', async () => {
    await folder.write('package.json', '{not json')
    await expect(run('list_dependencies')).rejects.toThrow('package.json cannot be read')
    await writePackage('web/package.json')
    expect(await run('list_dependencies')).toMatch(/^package\.json cannot be read[^]*next 16\.3\.2/)
  })

  it('says when there is nothing to read', async () => {
    await folder.write('Gemfile', '')
    expect(await run('list_dependencies')).toBe(
      'No file with dependencies was found that can be read here.\nNot read here: Gemfile',
    )
  })
})

describe('file_stats', () => {
  it('counts a file', async () => {
    await folder.write('a.py', '# note\nx = 1\n\ny = 2\n')
    expect(await run('file_stats', { path: 'a.py' })).toBe(
      'a.py: 20 bytes\nlines: 4, not empty: 3\nlines that are a comment: 1\ndeclarations: 2',
    )
  })

  it('counts a folder by ending, or only what matches', async () => {
    await folder.write('a.py', 'x = 1\n')
    await folder.write('b.py', 'y = 2')
    await folder.write('src/c.ts', 'const z = 3\n\n')
    const all = await run('file_stats')
    expect(all).toContain('3 files, 4 lines of text')
    expect(all).toContain('.py: 2 files, 2 lines, 11 bytes')
    expect(await run('file_stats', { pattern: '**/*.ts' })).toMatch(/^1 file, 2 lines/)
    expect(await run('file_stats', { path: 'src' })).not.toContain('.py')
  })

  it('warns about files that no tool reads', async () => {
    await folder.write('big.txt', 'x'.repeat(FILE_MAX_BYTES + 1))
    expect(await run('file_stats')).toContain('1 file over')
    expect(await run('file_stats', { path: 'big.txt' })).toContain('read_file refuses it')
  })
})
