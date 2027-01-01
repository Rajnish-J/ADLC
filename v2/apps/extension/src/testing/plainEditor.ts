// An editor without windows: it changes the files on disk. `unsaved` has what the person typed and did not save.
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { Editor, Step } from '../agent/changes.js'

export function plainEditor() {
  const unsaved = new Map<string, string>()
  const applied: Step[][] = []
  const editor: Editor & { unsavedTexts: typeof unsaved; applied: Step[][]; failAt: number | null } = {
    unsavedTexts: unsaved,
    applied,
    /** Breaks off before this step. */
    failAt: null,
    unsaved: (full) => unsaved.get(full) ?? null,
    async apply(steps) {
      applied.push(steps)
      for (const [at, step] of steps.entries()) {
        if (at === editor.failAt) return false
        if (step.type === 'delete') await rm(step.full)
        else if (step.type === 'move') {
          await mkdir(dirname(step.to), { recursive: true })
          await rename(step.full, step.to)
        } else {
          await mkdir(dirname(step.full), { recursive: true })
          await writeFile(step.full, step.bytes)
          unsaved.delete(step.full)
        }
      }
      return true
    },
  }
  return editor
}
