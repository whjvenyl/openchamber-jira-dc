// Avatars for the account card are embedded as data URLs because the host's
// renderer may not trust a self-hosted Jira certificate or reach its cookie-
// protected avatar endpoint. This follows the same service-side pattern as the
// Bitbucket Data Center extension's image proxy: validate the origin and
// context path, follow only same-origin redirects, cap the size and answer a
// data URL. The tracker service has no credential of its own, so the fetch is
// anonymous; when Jira requires a login we fall back to initials instead.

import type { IncomingHttpHeaders } from 'node:http';

import { HttpTransportError, requestHttp, validateSameServerUrl } from '../http.ts';

export { systemCa } from '../http.ts';

export type AvatarBytes = { bytes: Buffer; contentType: string };
export type AvatarFetcher = (url: string, server: string) => Promise<AvatarBytes | null>;

const MAX_IMAGE_BYTES = 2_000_000;
const IMAGE_TIMEOUT_MS = 4_000;
const MAX_REDIRECTS = 3;

export type AvatarBinaryAnswer = { status: number; headers: IncomingHttpHeaders; body: Buffer };
export type AvatarBinaryRequester = (url: URL, headers: Record<string, string>) => Promise<AvatarBinaryAnswer>;

const requestBinary = async (url: URL, headers: Record<string, string>): Promise<AvatarBinaryAnswer> => {
  try {
    const response = await requestHttp(url, { headers, timeoutMs: IMAGE_TIMEOUT_MS, maxBytes: MAX_IMAGE_BYTES });
    return { status: response.status, headers: response.headers, body: response.body };
  } catch (error) {
    if (error instanceof HttpTransportError) {
      throw new Error(error.code === 'TOO_LARGE' ? 'image too large' : error.code === 'TIMEOUT' ? 'image timeout' : 'image request failed');
    }
    throw error;
  }
};

export const fetchAvatarBytes = async (
  rawUrl: string,
  server: string,
  options: { binary?: AvatarBinaryRequester } = {},
): Promise<AvatarBytes | null> => {
  let target = validateSameServerUrl(rawUrl, server);
  if (!target) return null;
  const seen = new Set<string>();
  const ask = options.binary ?? requestBinary;
  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects += 1) {
    if (seen.has(target.href)) return null;
    seen.add(target.href);
    let answer: AvatarBinaryAnswer;
    try {
      answer = await ask(target, {
        accept: 'image/*,*/*;q=0.8',
        'user-agent': 'Mozilla/5.0 (compatible; OpenChamber Jira Data Center)',
      });
    } catch {
      return null;
    }
    if (answer.status >= 300 && answer.status < 400) {
      const location = answer.headers.location;
      if (typeof location !== 'string' || location === '') return null;
      let next: URL;
      try {
        next = new URL(location, target);
      } catch {
        return null;
      }
      target = validateSameServerUrl(next.href, server);
      if (!target) return null;
      continue;
    }
    if (answer.status < 200 || answer.status >= 300) return null;
    const mime = String(answer.headers['content-type'] ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
    if (!mime.startsWith('image/') || answer.body.length === 0 || answer.body.length > MAX_IMAGE_BYTES) return null;
    return { bytes: answer.body, contentType: mime };
  }
  return null;
};

const MIME_BY_TYPE: Record<string, string> = {
  'image/png': 'image/png',
  'image/jpeg': 'image/jpeg',
  'image/jpg': 'image/jpeg',
  'image/gif': 'image/gif',
  'image/webp': 'image/webp',
};

export const avatarDataUrl = (avatar: AvatarBytes): string | null => {
  const mime = MIME_BY_TYPE[avatar.contentType];
  if (!mime) return null;
  const url = `data:${mime};base64,${avatar.bytes.toString('base64')}`;
  return url.length <= 2_048 ? url : null;
};

/** Ask Jira for its smallest avatar variant when the full image is too large. */
export const smallAvatarUrl = (url: string): string | null => {
  try {
    const parsed = new URL(url);
    parsed.searchParams.set('size', 'xsmall');
    return parsed.href !== url ? parsed.href : null;
  } catch {
    return null;
  }
};

const xmlEscape = (value: string): string => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const initialsOf = (name: string): string => {
  const words = name.trim().split(/\s+/).filter((word) => word !== '');
  if (words.length === 0) return '?';
  if (words.length === 1) return (words[0] ?? '?').slice(0, 2).toUpperCase();
  return `${(words[0] ?? '').slice(0, 1)}${(words[1] ?? '').slice(0, 1)}`.toUpperCase() || '?';
};

export const initialsAvatarDataUrl = (name: string): string => {
  const clean = name.trim();
  const initials = initialsOf(clean);
  const colors = ['#2563eb', '#7c3aed', '#0891b2', '#059669', '#d97706', '#dc2626', '#4f46e5', '#0d9488'];
  let hash = 0;
  for (let index = 0; index < clean.length; index += 1) hash = (hash * 31 + clean.charCodeAt(index)) >>> 0;
  const color = colors[hash % colors.length] ?? colors[0];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="${color}"/><text x="32" y="41" text-anchor="middle" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,Arial,sans-serif" font-size="26" font-weight="600" fill="#fff">${xmlEscape(initials)}</text></svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
};
