import type { Call } from '../jira-api.ts';

export type ProviderHandler = (call: Call, input: any) => Promise<unknown>;
export type ProviderHandlerMap = Record<string, ProviderHandler>;
