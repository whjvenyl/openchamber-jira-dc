import {
  CallError,
  type JiraPerson,
} from '../jira/api.ts';
import { isRecord, textOf, truncate } from '../jira/rules.ts';
import { avatarDataUrl, initialsAvatarDataUrl, smallAvatarUrl } from '../jira/avatar.ts';
import type {
  SourceControlOutboundResponse,
  TrackerProviderAccountData,
  TrackerProviderDataByMethod,
} from '@openchamber/sdk';
import { avatarUrlOf } from './mappers.ts';
import type { ProviderContext } from './context.ts';
import type { ProviderHandlerMap } from './types.ts';

export const createAuthHandlers = (ctx: ProviderContext): ProviderHandlerMap => {
  const { client, avatarFetch, hasBrowseableProject } = ctx;
  return {
    'auth.probe': async (call): Promise<TrackerProviderDataByMethod['auth.probe']> => {
      let response: SourceControlOutboundResponse;
      try {
        response = await client.raw(call, { method: 'GET', path: '/rest/api/2/serverInfo', headers: { accept: 'application/json' } });
      } catch (error) {
        return {
          supported: false,
          message: `${call.instance} could not be reached: ${error instanceof Error ? error.message : 'unknown error'}`,
        };
      }
      if (response.status === 401 || response.status === 403 || (response.status >= 300 && response.status < 400)) {
        return { supported: true, message: 'Jira is reachable; connect the account.' };
      }
      if (response.status !== 200) {
        return { supported: false, message: `${call.instance} answered ${response.status} to /rest/api/2/serverInfo.` };
      }
      let info: unknown;
      try {
        info = JSON.parse(response.body);
      } catch {
        return { supported: false, message: `${call.instance} answered something other than JSON from /rest/api/2/serverInfo.` };
      }
      if (!isRecord(info)) return { supported: false, message: `${call.instance} is not a Jira server.` };
      const deploymentType = textOf(info.deploymentType);
      if (deploymentType && deploymentType.toLowerCase() === 'cloud') {
        return { supported: false, message: 'This is a Jira Cloud site; connect a Jira Data Center or Server URL instead.' };
      }
      const version = textOf(info.version);
      return { supported: true, ...(version ? { version } : {}) };
    },

    'auth.verify': async (call): Promise<TrackerProviderAccountData> => {
      const info = await client.request<unknown>(call, 'GET', '/rest/api/2/serverInfo');
      if (isRecord(info) && typeof info.deploymentType === 'string' && info.deploymentType.toLowerCase() === 'cloud') {
        throw new CallError('Only Jira Data Center and Server are supported; this is a Jira Cloud site.', 400, { code: 'UNSUPPORTED_SITE' });
      }
      const me = await client.request<JiraPerson>(call, 'GET', '/rest/api/2/myself');
      if (!isRecord(me)) throw new CallError('Jira answered an invalid user record.', 502, { code: 'JIRA_MALFORMED' });
      const id = textOf(me.key) ?? textOf(me.accountId) ?? textOf(me.name);
      if (!id) throw new CallError('Jira answered no account id for this credential.', 502, { code: 'JIRA_MALFORMED' });
      if (!(await hasBrowseableProject(call))) {
        throw new CallError(
          'This Jira account cannot browse any project. Add it to a project, then connect again.',
          403,
          { code: 'NO_PROJECT_ACCESS' },
        );
      }
      const login = textOf(me.name) ?? textOf(me.emailAddress) ?? textOf(me.displayName) ?? id;
      const account: TrackerProviderAccountData['account'] = { id, login };
      const name = textOf(me.displayName);
      if (name) account.name = truncate(name, 256);
      const sourceUrl = avatarUrlOf(call.instance, me as Record<string, unknown>);
      let avatarUrl: string | null = null;
      if (sourceUrl) {
        const fetched = await avatarFetch(sourceUrl, call.instance);
        if (fetched) {
          avatarUrl = avatarDataUrl(fetched);
          if (avatarUrl === null) {
            const smaller = smallAvatarUrl(sourceUrl);
            if (smaller) {
              const small = await avatarFetch(smaller, call.instance);
              if (small) avatarUrl = avatarDataUrl(small);
            }
          }
        }
      }
      account.avatarUrl = avatarUrl ?? initialsAvatarDataUrl(name ?? login ?? id);
      return { account };
    },

    // Only sent when a tracker declares auth.login; this extension uses an
    // account connected on the Settings card.
    'auth.status': async (): Promise<TrackerProviderDataByMethod['auth.status']> => ({ account: null }),

  };
};
