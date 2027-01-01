// The description of what a project needs to run: reading it, proposing it, and what can be said about it without a
// computer (ADR 0014). Kept out of the main @adlc/core entry, so that the web bundle does not carry js-yaml.
export * from './checks.js'
export * from './model.js'
export { parseEnvironment, type DescriptionProblem, type ParsedDescription } from './parse.js'
export * from './propose.js'
export * from './versions.js'
