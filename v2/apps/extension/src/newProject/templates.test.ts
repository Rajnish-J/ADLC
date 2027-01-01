import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseEnvironment } from '@adlc/core/environment'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { filesOf, isEmptyFolder, packageName, TEMPLATES, writeFiles } from './templates.js'

const FOLDER = fileURLToPath(new URL('../../templates', import.meta.url))
const PROJECT = { name: 'Shop', key: 'SHOP' }
const all = { devcontainer: true }

let folder: string
beforeEach(async () => void (folder = await mkdtemp(join(tmpdir(), 'adlc-new-'))))
afterEach(() => rm(folder, { recursive: true, force: true }))

describe('the name of the package', () => {
  it.each([
    ['Shop', 'shop-web'],
    ['My first  shop!', 'my-first-shop-web'],
    ['Café Zoë', 'cafe-zoe-web'],
    ['3D printer', 'app-3d-printer-web'],
    ['next', 'next-web'],
    ['Team web', 'team-web'],
    ['買い物', 'demo-web'],
    ['../../etc', 'etc-web'],
    ['x'.repeat(200), `${'x'.repeat(50)}-web`],
  ])('of %s is %s', (name, expected) => {
    const made = packageName({ name, key: 'DEMO' }, '-web')
    expect(made).toBe(expected)
    expect(made).toMatch(/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/)
  })
})

describe.each(TEMPLATES)('the template $label', (template) => {
  it('has a README, a .gitignore and an environment with one test, and starts no container', async () => {
    const files = await filesOf(FOLDER, template, PROJECT, { devcontainer: false })
    expect([...files.keys()]).toEqual(expect.arrayContaining(['.adlc/environment.yaml', '.gitignore', 'README.md']))
    const { description, problems } = parseEnvironment(files.get('.adlc/environment.yaml')!)
    expect(problems).toEqual([])
    expect(description!.commands.test).toHaveLength(1)
    expect(description!.services.every(({ compose }) => compose === null)).toBe(true)
    expect([...files.keys()].filter((path) => /docker|compose|devcontainer/i.test(path))).toEqual([])
    expect([...files.values()].join('\n')).not.toMatch(/docker|\{\{|\r/i)
  })

  it('gets a description for Dev Containers only when it is wanted', async () => {
    const files = await filesOf(FOLDER, template, { name: 'The "shop"', key: 'SHOP' }, all)
    expect(JSON.parse(files.get('.devcontainer/devcontainer.json')!)).toMatchObject({
      name: 'The "shop"',
      image: expect.stringMatching(/:\S+$/),
    })
  })

  it('names no version itself', async () => {
    for (const entry of await readdir(join(FOLDER, template.id), { recursive: true, withFileTypes: true })) {
      if (!entry.isFile()) continue
      const text = await readFile(join(entry.parentPath, entry.name), 'utf8')
      // The first version of the project itself, and the address of this computer.
      expect(text.replace(/"?version"?(: | = )"0\.1\.0"|127\.0\.0\.1/g, ''), entry.name).not.toMatch(/\d+\.\d+\.\d+/)
    }
  })
})

it('puts a name into code as text, and never fills in what a name asks for', async () => {
  const name = 'A "b" {{npm.next}} \\ </script>'
  const files = await filesOf(FOLDER, TEMPLATES[2], { name, key: 'A' }, all)
  expect(files.get('app/main.py')).toContain(`NAME = ${JSON.stringify(name)}\n`)
  expect(files.get('README.md')).toContain(`# ${name}\n`)
})

it('never overwrites a file', async () => {
  await writeFile(join(folder, 'README.md'), 'mine')
  await expect(writeFiles(folder, new Map([['README.md', 'theirs']]))).rejects.toThrow('EEXIST')
  expect(await readFile(join(folder, 'README.md'), 'utf8')).toBe('mine')
})

it('knows an empty folder', async () => {
  expect(await isEmptyFolder(folder)).toBe(true)
  await mkdir(join(folder, '.hidden'))
  expect(await isEmptyFolder(folder)).toBe(false)
  expect(await isEmptyFolder(join(folder, 'gone'))).toBe(false)
})
