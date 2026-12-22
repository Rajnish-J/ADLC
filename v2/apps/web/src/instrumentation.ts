/** Next.js calls this once when the server starts. It does not run during `next build`. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return
  const { checkEnvironment } = await import('./startup')
  checkEnvironment()
}
