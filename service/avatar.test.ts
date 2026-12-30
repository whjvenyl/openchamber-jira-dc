import { describe, expect, test } from 'bun:test';

import { avatarDataUrl, fetchAvatarBytes, initialsAvatarDataUrl, smallAvatarUrl, type AvatarBinaryRequester } from './avatar.ts';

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

  test('validates origin, redirects and image answers like the Bitbucket image proxy', async () => {
    const answer = (status: number, headers: Record<string, string>, body: Buffer | string = 'png') => ({
      status, headers, body: Buffer.isBuffer(body) ? body : Buffer.from(body),
    });
    const server = 'https://jira.example.com/jira';
    const seen: string[] = [];
    const binary: AvatarBinaryRequester = async (url) => {
      seen.push(url.href);
      if (url.pathname.endsWith('/start')) return answer(302, { location: '/jira/secure/useravatar?avatarId=1' });
      if (url.pathname.endsWith('/off-origin')) return answer(302, { location: 'https://evil.example.com/a.png' });
      return answer(200, { 'content-type': 'image/png; charset=binary' }, 'png');
    };
    expect(await fetchAvatarBytes('https://jira.example.com/jira/secure/start', server, { binary })).toEqual({
      bytes: Buffer.from('png'), contentType: 'image/png',
    });
    expect(seen).toEqual([
      'https://jira.example.com/jira/secure/start',
      'https://jira.example.com/jira/secure/useravatar?avatarId=1',
    ]);
    expect(await fetchAvatarBytes('https://jira.example.com/other/a.png', server, { binary })).toBeNull();
    expect(await fetchAvatarBytes('https://jira.example.com/jira/off-origin', server, { binary })).toBeNull();
    expect(await fetchAvatarBytes('https://user:pw@jira.example.com/jira/a.png', server, { binary })).toBeNull();
    expect(await fetchAvatarBytes('https://jira.example.com/jira/not-image', server, {
      binary: async () => answer(200, { 'content-type': 'text/html' }, 'html'),
    })).toBeNull();
    expect(await fetchAvatarBytes('https://jira.example.com/jira/empty', server, {
      binary: async () => answer(200, { 'content-type': 'image/png' }, ''),
    })).toBeNull();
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
