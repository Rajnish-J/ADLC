import { EVENT_ID, getScalarValue, load, parseEvents, YAMLException } from 'js-yaml'

/** Where something is in a YAML file: the keys, and the places in lists, that lead to it. */
export type YamlPath = readonly (string | number)[]

export interface LocatedYaml {
  value: unknown
  /** The line of a key, from 1. For something that is not there, the line of what it would be in. */
  lineOf(path: YamlPath): number
}

export class YamlProblem extends Error {
  constructor(
    message: string,
    readonly line: number,
  ) {
    super(message)
  }
}

const keyOf = (path: YamlPath) => JSON.stringify(path)

/** Reads YAML and remembers the lines, so that a message can say where to look. Throws a YamlProblem. */
export function loadWithLines(source: string): LocatedYaml {
  const lineAt = (position: number) => source.slice(0, Math.max(position, 0)).split('\n').length
  let value: unknown
  const lines = new Map<string, number>([[keyOf([]), 1]])
  try {
    value = load(source)
    /** The collections that are open. A mapping takes a key and its value in turns. */
    const open: { path: YamlPath; isList: boolean; key: string | null; count: number }[] = []
    for (const event of parseEvents(source, {})) {
      if (event.type === EVENT_ID.DOCUMENT) {
        // Closed by a POP like the others. Its one value is the root.
        open.push({ path: [], isList: false, key: '', count: -1 })
        continue
      }
      if (event.type === EVENT_ID.POP) {
        open.pop()
        continue
      }
      const start =
        event.type === EVENT_ID.SCALAR ? event.valueStart : 'start' in event ? event.start : event.anchorStart
      const parent = open.at(-1)
      let path: YamlPath = []
      if (parent && parent.count >= 0) {
        if (parent.isList) {
          path = [...parent.path, parent.count++]
          lines.set(keyOf(path), lineAt(start))
        } else if (parent.key === null) {
          parent.key = event.type === EVENT_ID.SCALAR ? getScalarValue(source, event) : ''
          lines.set(keyOf([...parent.path, parent.key]), lineAt(start))
          // A key that is a collection has no place in the description. It is read as the key ''.
          if (event.type === EVENT_ID.SCALAR || event.type === EVENT_ID.ALIAS) continue
          path = [...parent.path, '']
        } else {
          path = [...parent.path, parent.key]
          parent.key = null
        }
      }
      if (event.type === EVENT_ID.MAPPING || event.type === EVENT_ID.SEQUENCE) {
        open.push({ path, isList: event.type === EVENT_ID.SEQUENCE, key: null, count: 0 })
      }
    }
  } catch (error) {
    if (!(error instanceof YAMLException)) throw error
    throw new YamlProblem(`This is not valid YAML: ${error.reason}.`, (error.mark?.line ?? 0) + 1)
  }
  return {
    value,
    lineOf(path) {
      for (let length = path.length; length >= 0; length--) {
        const line = lines.get(keyOf(path.slice(0, length)))
        if (line !== undefined) return line
      }
      return 1
    },
  }
}
