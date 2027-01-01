// Bundles the extension into one CommonJS file. VS Code provides the `vscode` module at runtime. The parser for code needs
// its grammars as files, so they are copied next to it.
import { GRAMMAR_FILES } from '@adlc/code'
import { build } from 'esbuild'
import { cp, mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

await build({
  entryPoints: ['src/extension.ts'],
  outfile: 'dist/extension.cjs',
  bundle: true,
  format: 'cjs',
  platform: 'node',
  target: 'node22',
  external: ['vscode'],
  // Only used to find the grammars in node_modules. In the bundle, src/extension.ts says where they are.
  define: { 'import.meta.url': '""' },
  sourcemap: true,
  logLevel: 'warning',
})

const code = createRequire(import.meta.resolve('@adlc/code'))
const grammars = dirname(code.resolve('@vscode/tree-sitter-wasm/wasm/tree-sitter.wasm'))
await mkdir('dist/grammars', { recursive: true })
await Promise.all(GRAMMAR_FILES.map((name) => cp(join(grammars, name), join('dist/grammars', name))))
