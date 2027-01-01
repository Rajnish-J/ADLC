// Compares the versions in the templates for new projects with the newest ones of npm and PyPI.
//
//   node scripts/template-versions.mjs           says which ones are old, and fails when there are any
//   node scripts/template-versions.mjs --write   writes the newest ones. Then run: npm run test:templates
//
// It does not know whether they fit together. `held` is for those that have to wait.
import { readFile, writeFile } from 'node:fs/promises'

const FILE = new URL('../apps/extension/templates/versions.json', import.meta.url)
/** The major version that a package stays on. */
const held = {
  // The one that ADLC itself uses.
  typescript: '6',
  // The types of the Node.js version that the templates are made for.
  '@types/node': '24',
}

const read = async (url) => {
  const response = await fetch(url, {
    headers: { accept: 'application/vnd.npm.install-v1+json, application/json' },
    signal: AbortSignal.timeout(20_000),
  })
  if (!response.ok) throw new Error(`${url} answered ${response.status}`)
  return response.json()
}
const newest = {
  npm: async (name) => {
    const { versions, 'dist-tags': tags } = await read(`https://registry.npmjs.org/${name.replace('/', '%2f')}`)
    if (!held[name]) return tags.latest
    const numbers = (version) => version.split('.').map(Number)
    return Object.keys(versions)
      .filter((version) => /^[\d.]+$/.test(version) && version.startsWith(`${held[name]}.`))
      .sort((a, b) => numbers(a)[1] - numbers(b)[1] || numbers(a)[2] - numbers(b)[2])
      .at(-1)
  },
  pypi: async (name) => (await read(`https://pypi.org/pypi/${name}/json`)).info.version,
}

const versions = JSON.parse(await readFile(FILE, 'utf8'))
const old = []
await Promise.all(
  Object.entries(newest).flatMap(([kind, ask]) =>
    Object.keys(versions[kind]).map(async (name) => {
      const version = await ask(name)
      if (version === versions[kind][name]) return
      old.push(`${name}: ${versions[kind][name]} -> ${version}`)
      versions[kind][name] = version
    }),
  ),
)
console.log(old.length > 0 ? old.sort().join('\n') : 'The templates have the newest versions.')
if (process.argv.includes('--write')) await writeFile(FILE, `${JSON.stringify(versions, null, 2)}\n`)
else if (old.length > 0) process.exitCode = 1
