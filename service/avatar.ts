// Avatars for the account card are embedded as data URLs because the host's
// renderer may not trust a self-hosted Jira certificate or reach its cookie-
// protected avatar endpoint. This follows the same service-side pattern as the
// Bitbucket Data Center extension's image proxy: validate the origin and
// context path, follow only same-origin redirects, cap the size and answer a
// data URL. The tracker service has no credential of its own, so the fetch is
// anonymous; when Jira requires a login we fall back to initials instead.

import fs from 'node:fs';
import type { IncomingHttpHeaders, IncomingMessage } from 'node:http';
import http from 'node:http';
import https from 'node:https';
import tls from 'node:tls';

export type AvatarBytes = { bytes: Buffer; contentType: string };
export type AvatarFetcher = (url: string, server: string) => Promise<AvatarBytes | null>;

const MAX_IMAGE_BYTES = 2_000_000;
const IMAGE_TIMEOUT_MS = 4_000;
const MAX_REDIRECTS = 3;

const CA_PATHS = [
  '/etc/ssl/certs/ca-certificates.crt',
  '/etc/pki/tls/certs/ca-bundle.crt',
  '/etc/ssl/ca-bundle.pem',
  '/etc/ssl/cert.pem',
];

let cachedCa: string[] | null = null;
export const systemCa = (): string[] => {
  if (cachedCa) return cachedCa;
  const list = [...tls.rootCertificates];
  const files = [
    process.env.NODE_EXTRA_CA_CERTS,
    process.env.SSL_CERT_FILE,
    `${process.env.HOME ?? ''}/.config/opencode/certs/ca-bundle.crt`,
    `${process.env.HOME ?? ''}/.config/openchamber/certs/ca-bundle.crt`,
    ...CA_PATHS,
  ].filter((value): value is string => typeof value === 'string' && value !== '');
  for (const path of files) {
    try {
      const pem = fs.readFileSync(path, 'utf8');
      if (pem.trim() !== '') list.push(pem);
    } catch {
      // Missing optional bundle: keep Node's built-in roots.
    }
  }
  cachedCa = list;
  return list;
};

const matchesServer = (target: URL, server: string): boolean => {
  try {
    const base = new URL(server);
    if (target.origin !== base.origin) return false;
    const prefix = base.pathname.replace(/\/+$/, '');
    return !prefix || target.pathname === prefix || target.pathname.startsWith(`${prefix}/`);
  } catch {
    return false;
  }
};

const validateUrl = (raw: string, server: string): URL | null => {
  if (raw.length > 4_096) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.username || url.password) return null;
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  url.hash = '';
  return matchesServer(url, server) ? url : null;
};

export type AvatarBinaryAnswer = { status: number; headers: IncomingHttpHeaders; body: Buffer };
export type AvatarBinaryRequester = (url: URL, headers: Record<string, string>) => Promise<AvatarBinaryAnswer>;

const requestBinary = (url: URL, headers: Record<string, string>): Promise<AvatarBinaryAnswer> => new Promise((resolve, reject) => {
  let settled = false;
  const fail = (error: Error) => {
    if (settled) return;
    settled = true;
    reject(error);
  };
  const client = url.protocol === 'https:' ? https : http;
  const request = client.get(url, {
    headers,
    timeout: IMAGE_TIMEOUT_MS,
    ...(url.protocol === 'https:' ? { ca: systemCa() } : {}),
  }, (response: IncomingMessage) => {
    const status = response.statusCode ?? 0;
    if (status >= 300 && status < 400) {
      response.resume();
      if (!settled) {
        settled = true;
        resolve({ status, headers: response.headers, body: Buffer.alloc(0) });
      }
      return;
    }
    if (status < 200 || status >= 300) {
      response.resume();
      fail(new Error(`image host answered ${status}`));
      return;
    }
    const mime = String(response.headers['content-type'] ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
    if (!mime.startsWith('image/')) {
      response.resume();
      fail(new Error('not an image'));
      return;
    }
    const declared = Number(response.headers['content-length'] ?? '0');
    if (Number.isFinite(declared) && declared > MAX_IMAGE_BYTES) {
      response.destroy();
      fail(new Error('image too large'));
      return;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    response.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_IMAGE_BYTES) {
        response.destroy();
        fail(new Error('image too large'));
        return;
      }
      chunks.push(chunk);
    });
    response.on('end', () => {
      if (settled) return;
      settled = true;
      resolve({ status, headers: response.headers, body: Buffer.concat(chunks) });
    });
    response.on('error', () => fail(new Error('image read failed')));
  });
  request.on('timeout', () => {
    request.destroy();
    fail(new Error('image timeout'));
  });
  request.on('error', () => fail(new Error('image request failed')));
});

export const fetchAvatarBytes = async (
  rawUrl: string,
  server: string,
  options: { binary?: AvatarBinaryRequester } = {},
): Promise<AvatarBytes | null> => {
  let target = validateUrl(rawUrl, server);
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
      target = validateUrl(next.href, server);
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
