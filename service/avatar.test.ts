import { describe, expect, test } from 'bun:test';

import { avatarDataUrl, initialsAvatarDataUrl, smallAvatarUrl } from './avatar.ts';

describe('Jira avatars', () => {
  test('embeds small images as data URLs within the 2048-byte field limit', () => {
    const png = { bytes: Buffer.from([0x89, 0x50, 0x4e, 0x47]), contentType: 'image/png' };
    expect(avatarDataUrl(png)).toBe('data:image/png;base64,iVBORw==');
    expect(avatarDataUrl({ bytes: Buffer.alloc(3_000), contentType: 'image/png' })).toBeNull();
    expect(avatarDataUrl({ bytes: Buffer.from('x'), contentType: 'text/html' })).toBeNull();
  });

  test('requests the smallest Jira avatar variant', () => {
    expect(smallAvatarUrl('https://jira.example.com/secure/useravatar?ownerId=u&avatarId=1'))
      .toBe('https://jira.example.com/secure/useravatar?ownerId=u&avatarId=1&size=xsmall');
    expect(smallAvatarUrl('https://jira.example.com/secure/useravatar?size=xsmall&ownerId=u')).toBeNull();
    expect(smallAvatarUrl('not a url')).toBeNull();
  });

  test('builds bounded initials avatars', () => {
    const url = initialsAvatarDataUrl('Bannwart Tobias BIT');
    expect(url.startsWith('data:image/svg+xml;base64,')).toBe(true);
    expect(url.length).toBeLessThanOrEqual(2_048);
    const svg = Buffer.from(url.slice('data:image/svg+xml;base64,'.length), 'base64').toString('utf8');
    expect(svg).toContain('>BT</text>');
    expect(initialsAvatarDataUrl('A & <B>').length).toBeLessThanOrEqual(2_048);
    expect(initialsAvatarDataUrl('   ')).toContain('Pz');
  });
});
