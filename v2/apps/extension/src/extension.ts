// Entry point VS Code loads. Commands, views and sign-in are added by the extension skeleton task (#42).
import { PLATFORM_NAME } from '@adlc/core'

/** What other extensions receive from `getExtension(...).activate()`. */
export interface ExtensionApi {
  platform: string
}

export function activate(): ExtensionApi {
  return { platform: PLATFORM_NAME }
}

export function deactivate(): void {}
