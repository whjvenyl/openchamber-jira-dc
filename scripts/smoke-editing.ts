// Read-only smoke test of the editing-token service routes against a real
// Jira Data Center issue. It never prints the token and never mutates Jira.
//
//   JIRA_SERVER=https://jira.example.com JIRA_PAT=… JIRA_ISSUE=PROJ-1 \
//     bun run smoke:editing

import { EDIT_ROUTES } from '../src/shared/edit-contract.ts';
import { createJiraEditing } from '../service/editing.ts';

const server = (process.env.JIRA_SERVER ?? '').trim().replace(/\/+$/, '');
const token = (process.env.JIRA_PAT ?? '').trim();
const identifier = (process.env.JIRA_ISSUE ?? 'PROJ-1').trim().toUpperCase();
if (!server || !token) {
  console.error('Set JIRA_SERVER and JIRA_PAT.');
  process.exit(2);
}
const issueUrl = `${server}/browse/${encodeURIComponent(identifier)}`;
const editing = createJiraEditing({ readSettings: async () => ({ 'editing-token': token }) });

const call = async <T,>(path: string, payload: Record<string, unknown>): Promise<T> => {
  const reply = await editing.handle(path, JSON.stringify(payload));
  const body = reply.body as { ok?: boolean; data?: T; error?: { message?: string; code?: string } };
  if (!body.ok) throw new Error(`${path}: ${body.error?.code ?? 'ERROR'} ${body.error?.message ?? ''}`.trim());
  return body.data as T;
};

const main = async () => {
  const containers = await call<{ containers: Array<{ kind: string }> }>(EDIT_ROUTES.containers, { issueUrl });
  const counts = containers.containers.reduce<Record<string, number>>((result, entry) => {
    result[entry.kind] = (result[entry.kind] ?? 0) + 1;
    return result;
  }, {});
  console.log('containers:', counts);

  const meta = await call<{ editable: Record<string, boolean>; priorityOptions: unknown[]; customFields: unknown[] }>(EDIT_ROUTES.meta, { identifier, issueUrl });
  console.log('editable fields:', Object.entries(meta.editable).filter(([, editable]) => editable).map(([field]) => field).join(', ') || 'none');
  console.log('priority options:', meta.priorityOptions.length);
  console.log('editable custom fields:', meta.customFields.length);

  const createMeta = await call<{ projects: unknown[]; issueTypes: unknown[]; fields: unknown[] }>(EDIT_ROUTES.createMeta, { issueUrl });
  console.log('create projects:', createMeta.projects.length, 'issue types:', createMeta.issueTypes.length, 'fields:', createMeta.fields.length);

  const recentFilters = await call<{ filters: unknown[] }>(EDIT_ROUTES.filters, { issueUrl });
  console.log('favourite filters:', recentFilters.filters.length);

  const links = await call<{ links: unknown[] }>(EDIT_ROUTES.links, { identifier, issueUrl });
  console.log('issue links:', links.links.length);

  const attachments = await call<{ attachments: unknown[] }>(EDIT_ROUTES.attachments, { identifier, issueUrl });
  console.log('attachments:', attachments.attachments.length);

  const transitions = await call<{ transitions: unknown[] }>(EDIT_ROUTES.transitions, { identifier, issueUrl });
  console.log('workflow transitions:', transitions.transitions.length);

  const people = await call<{ people: unknown[] }>(EDIT_ROUTES.people, { issueUrl, query: 'a' });
  console.log('people lookup:', people.people.length);
};

await main();
