// Types for api-reference.mjs, so the tests can import it.

export interface ContractModule {
  name: string
  source: string
  exports: Record<string, unknown>
}

export interface ExportDocs {
  name: string
  doc: string
  props: Record<string, string>
}

export const OUTPUT: string
export function loadModules(contractsDir?: string): Promise<ContractModule[]>
export function readDocs(source: string): ExportDocs[]
export function describeType(schema: unknown): string
export function renderReference(modules: ContractModule[]): string
