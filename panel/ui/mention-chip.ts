// Turn Jira [~username] mentions (converted by the provider into profile links
// labelled @username) into compact chips in rendered Markdown.

import { jiraMentionUsernameFromUrl } from '../model/index.ts';

export type MentionPerson = { username: string; name: string; avatarUrl?: string | null };

const initials = (name: string): string => {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const chars = parts.slice(0, 2).map((part) => part[0] ?? '').join('');
  return (chars || name.trim().slice(0, 1) || '?').toUpperCase();
};

export const decorateMentionLinks = (
  root: HTMLElement,
  resolve: (username: string) => MentionPerson,
): number => {
  let count = 0;
  const anchors = Array.from(root.querySelectorAll<HTMLAnchorElement>('a[href]'));
  for (const anchor of anchors) {
    const label = (anchor.textContent ?? '').trim();
    if (!label.startsWith('@')) continue;
    const username = jiraMentionUsernameFromUrl(anchor.getAttribute('href') ?? '');
    if (username === null) continue;
    const person = resolve(username);
    const doc = root.ownerDocument;
    const chip = doc.createElement('a');
    chip.className = 'oc-mention-chip';
    chip.href = anchor.href;
    chip.target = anchor.target || '_blank';
    chip.rel = anchor.rel || 'noopener noreferrer';
    chip.title = `Mentioned: ${person.name} (${person.username})`;
    const avatar = doc.createElement('span');
    avatar.className = 'oc-avatar-fallback oc-avatar-sm';
    avatar.textContent = initials(person.name);
    const name = doc.createElement('span');
    name.className = 'oc-mention-chip-name';
    name.textContent = `@${person.name}`;
    chip.append(avatar, name);
    anchor.replaceWith(chip);
    count += 1;
  }
  return count;
};
