import { EnvError, loadSigningKey, loadWebConfig, notConfigured } from '@adlc/core/env'

/** Stops the server with a readable message when its settings are not usable. */
export function checkEnvironment(): void {
  try {
    const missing = notConfigured(loadWebConfig(process.env))
    if (!loadSigningKey(process.env)) missing.push('sign-in keys')
    if (missing.length > 0) console.log(`Not configured (optional): ${missing.join(', ')}`)
  } catch (error) {
    console.error(error instanceof EnvError ? error.message : error)
    process.exit(1)
  }
}
