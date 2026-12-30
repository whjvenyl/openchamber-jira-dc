// Tracker provider facade. Implementation lives under ./provider/: mappers,
// shared Jira context, auth, item and workspace handlers.

export { createJiraTrackerProvider, type JiraTrackerProvider } from './provider/index.ts';
export { createProviderContext, type ProviderContext } from './provider/context.ts';
export type { ProviderHandler, ProviderHandlerMap } from './provider/types.ts';
