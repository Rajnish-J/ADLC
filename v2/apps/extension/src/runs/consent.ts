// Whether the coding agent of ADLC may work for this person anywhere: some project of theirs has to allow that code goes
// to an AI provider. Only then the window offers it, so nothing changes for everybody else.
import { codeToAiOf, type ProjectList } from '@adlc/contracts'
import type { PlatformClient } from '../platform/client.js'
import type { CallPlatform } from './material.js'

/** The window says every few seconds what it can do, and the setting changes seldom. */
const KNOWN_MS = 60_000

export class CodeConsent {
  private known: { isGiven: boolean; at: number } | null = null

  constructor(
    private readonly call: CallPlatform<Pick<PlatformClient, 'projects'>>,
    private readonly knownMs = KNOWN_MS,
  ) {}

  /** Takes what somebody else just asked for. */
  know(projects: ProjectList['projects']): void {
    this.known = { isGiven: projects.some(({ project }) => codeToAiOf(project.settings)), at: Date.now() }
  }

  async isGiven(): Promise<boolean> {
    if (this.known && Date.now() - this.known.at < this.knownMs) return this.known.isGiven
    try {
      this.know((await this.call((client) => client.projects())).projects)
    } catch {
      // The window says later what it can do. Until then the latest answer counts.
    }
    return this.known?.isGiven ?? false
  }
}
