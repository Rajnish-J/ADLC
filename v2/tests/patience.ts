// Loaded before every test file. The tests of the extension start real programs, such as git and PowerShell. On a busy
// Windows computer these take longer than the 1 second that Vitest waits. A wait still ends as soon as its check passes.
import { vi } from 'vitest'

const PATIENCE_MS = 20_000

// A test that waits needs more time than the wait. Files and tests can still set their own.
vi.setConfig({ testTimeout: 30_000 })

const { waitFor } = vi
vi.waitFor = (check, options = {}) =>
  waitFor(check, { timeout: PATIENCE_MS, ...(typeof options === 'number' ? { timeout: options } : options) })
