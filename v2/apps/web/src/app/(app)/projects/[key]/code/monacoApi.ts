// Monaco, bundled with the app: nothing is loaded from a CDN. Only the browser imports this module.
// It has the editor and the colors of every language, but not the language services: they check one file without the
// rest of its project, and so would report errors that are none.
import 'monaco-editor/basic-languages/monaco.contribution.js'
import * as monaco from 'monaco-editor/editor/editor.api.js'
import 'monaco-editor/features/register.all.js'
import { jsonDefaults } from 'monaco-editor/languages/features/json/register.js'

// For JSON, only the colors.
jsonDefaults.setModeConfiguration({ tokens: true })

window.MonacoEnvironment = {
  // Compares the texts of a diff, among other things.
  getWorker: () =>
    new Worker(new URL('monaco-editor/editor/editor.worker.js', import.meta.url), {
      type: 'module',
      name: 'editor',
    }),
}

export { monaco }
