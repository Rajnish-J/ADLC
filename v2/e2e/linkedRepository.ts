// A linked repository without GitHub: its rows, as a finished sync leaves them.
import { createHash } from 'node:crypto'
import { posix } from 'node:path'
import { and, eq } from 'drizzle-orm'
import { withDb } from '../apps/api/src/db/client.js'
import { projectRepositories, projects, repoBlobs, repoBranches, repoFiles } from '../apps/api/src/db/schema.js'

const OWNER = 'adlc-e2e'
const sha = (text: string) => createHash('sha1').update(text).digest('hex')

export function databaseUrl(): string {
  const url = process.env.DATABASE_URL
  if (!url) throw new Error('DATABASE_URL is not set. Run the browser tests with npm run test:e2e.')
  return url
}

/** Links a repository with these files on `main` to a project. Returns the function that removes it again. */
export async function linkRepository(projectKey: string, files: Record<string, string>): Promise<() => Promise<void>> {
  const id = await withDb(databaseUrl(), (db) =>
    db.transaction(async (tx) => {
      const [project] = await tx.select({ id: projects.id }).from(projects).where(eq(projects.key, projectKey))
      const now = new Date()
      const [repository] = await tx
        .insert(projectRepositories)
        .values({
          projectId: project!.id,
          owner: OWNER,
          name: projectKey.toLowerCase(),
          defaultBranch: 'main',
          status: 'ready',
          lastSyncedAt: now,
        })
        .returning()
      const repositoryId = repository!.id
      const commit = sha(projectKey)
      const [branch] = await tx
        .insert(repoBranches)
        .values({
          repositoryId,
          name: 'main',
          remoteSha: commit,
          indexedSha: commit,
          indexedAt: now,
          isDefault: true,
          commitMessage: 'First commit',
          committedAt: now,
          fileCount: Object.keys(files).length,
        })
        .returning()
      const branchId = branch!.id
      const place = (path: string) => {
        const { dir, base } = posix.parse(path)
        return { branchId, path, dir, name: base }
      }
      const dirs = new Set<string>()
      for (const [path, content] of Object.entries(files)) {
        for (let { dir } = posix.parse(path); dir; { dir } = posix.parse(dir)) dirs.add(dir)
        const size = Buffer.byteLength(content)
        const blobSha = sha(`blob ${size}\0${content}`)
        await tx.insert(repoBlobs).values({ repositoryId, sha: blobSha, size, content }).onConflictDoNothing()
        await tx
          .insert(repoFiles)
          .values({ ...place(path), type: 'file', mode: '100644', blobSha, size, status: 'stored' })
      }
      for (const dir of dirs) await tx.insert(repoFiles).values({ ...place(dir), type: 'dir', mode: '040000' })
      return repositoryId
    }),
  )
  return () =>
    withDb(databaseUrl(), async (db) => {
      await db
        .delete(projectRepositories)
        .where(and(eq(projectRepositories.id, id), eq(projectRepositories.owner, OWNER)))
    })
}
