// Request and response schemas, enums and event types are added here by the data model tasks.
import { PLATFORM_NAME } from '@adlc/core'

export * from './accessTokens.js'
export * from './activity.js'
export * from './ai.js'
export * from './auth.js'
export * from './boards.js'
export * from './catalog.js'
export * from './chat.js'
export * from './errors.js'
export * from './events.js'
export * from './health.js'
export * from './identity.js'
export * from './memory.js'
export * from './org.js'
export * from './profile.js'
export * from './projects.js'
export * from './rbac.js'
export * from './repositories.js'
export * from './roles.js'
export * from './runEvents.js'
export * from './runs.js'
export * from './stories.js'
export * from './tasks.js'
export * from './workflowSpec.js'

/** The title of the API this package describes. */
export const API_TITLE = `${PLATFORM_NAME} API`
