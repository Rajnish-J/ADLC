/** Whether a path stays below the folder of the project, on every system. */
export function staysInFolder(path: string): boolean {
  return !/^([\\/]|[A-Za-z]:)/.test(path) && !path.split(/[\\/]/).includes('..')
}
