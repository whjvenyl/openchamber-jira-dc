import type { GuestSessionLink, GuestSessionRecord } from '@openchamber/sdk';

export type LinkedJiraIssue = {
  identifier: string;
  title: string;
  url: string;
  kind: 'issue';
};

export const jiraKeyFromUrl = (url: string): string | null => {
  try {
    const parsed = new URL(url);
    const match = /\/browse\/([A-Za-z][A-Za-z0-9_]*-\d+)\/?$/i.exec(parsed.pathname);
    return match?.[1]?.toUpperCase() ?? null;
  } catch {
    return null;
  }
};

export const linkedJiraIssuesOf = (record: GuestSessionRecord | null): LinkedJiraIssue[] => {
  const links: GuestSessionLink[] = record?.links ?? [];
  const seen = new Set<string>();
  const result: LinkedJiraIssue[] = [];
  for (const link of links) {
    if (link.kind !== 'issue') continue;
    const identifier = jiraKeyFromUrl(link.url);
    if (!identifier || seen.has(identifier)) continue;
    seen.add(identifier);
    result.push({
      identifier,
      title: link.title?.trim() || identifier,
      url: link.url,
      kind: 'issue',
    });
  }
  return result;
};

export const projectIdForDirectory = (
  projects: ReadonlyArray<{ id: string; directory: string }>,
  directory: string | null,
): string | null => {
  if (!directory) return null;
  const normalized = directory.replace(/\/+$/, '');
  let matched: { id: string; length: number } | null = null;
  for (const project of projects) {
    const root = project.directory.replace(/\/+$/, '');
    if (root === '' || (normalized !== root && !normalized.startsWith(`${root}/`))) continue;
    if (!matched || root.length > matched.length) matched = { id: project.id, length: root.length };
  }
  if (matched) return matched.id;
  return projects.length === 1 ? projects[0]?.id ?? null : null;
};
