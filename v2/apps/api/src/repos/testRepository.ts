// A git repository on disk that stands in for GitHub in tests.
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'

export async function createTestRepository() {
  const directory = await mkdtemp(join(tmpdir(), 'adlc-remote-'))
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'core.autocrlf=false', '-c', 'commit.gpgsign=false', ...args], {
      cwd: directory,
      encoding: 'utf8',
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: 'Ada',
        GIT_AUTHOR_EMAIL: 'ada@example.com',
        GIT_COMMITTER_NAME: 'Ada',
        GIT_COMMITTER_EMAIL: 'ada@example.com',
      },
    }).trim()
  git('init', '--quiet', '--initial-branch=main')
  return {
    url: pathToFileURL(directory).href,
    git,
    /** Writes the files, also ignored ones, and commits. A null content deletes the file. */
    async commit(files: Record<string, string | Buffer | null>, message = 'change'): Promise<void> {
      for (const [path, content] of Object.entries(files)) {
        if (content === null) {
          git('rm', '--quiet', '-f', path)
          continue
        }
        await mkdir(dirname(join(directory, path)), { recursive: true })
        await writeFile(join(directory, path), content)
        git('add', '-f', path)
      }
      git('commit', '--quiet', '--allow-empty', '-m', message)
    },
    remove: () => rm(directory, { recursive: true, force: true, maxRetries: 5 }),
  }
}
