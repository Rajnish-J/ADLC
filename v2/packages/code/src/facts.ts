// What a file says about other files. The database keeps it as it is, so a change here needs a new READER_VERSION.

/** What a file says about others, as written there. Which files are meant depends on the branch, so it is resolved later. */
export interface CodeFacts {
  /** Names are those in the other file: `default`, or `*` for the whole of it. `from` is the text of the import. */
  imports: { from: string; names: { name: string; as: string }[] }[]
  /** What the file passes on from others. */
  reexports: { from: string; name: string; as: string }[]
  /** `on` is what a method is called on. `at` is the symbol the call is in, by its position. */
  calls: { name: string; on: string | null; at: number | null }[]
  /** Imported names, and tables of this file, that are used without a call. */
  uses: { name: string; at: number | null }[]
  /** Addresses that the file answers. `handlers` are functions that it names, or calls in a function written in place. */
  routes: { method: string; path: string; handlers: string[]; at: number | null }[]
}
