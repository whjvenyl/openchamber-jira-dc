// Avatars for the account card are embedded as data URLs because the host's
// renderer may not trust a self-hosted Jira certificate or reach its cookie-
// protected avatar endpoint. A single fetch at connect time keeps the stored
// account self-contained, and initials are used when Jira cannot be read
// anonymously (or the image does not fit the 2 KB tracker field limit).

import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import tls from 'node:tls';

export type AvatarBytes = { bytes: Buffer; contentType: string };
export type AvatarFetcher = (url: string) => Promise<AvatarBytes | null>;

const CA_PATHS = [
  '/etc/ssl/certs/ca-certificates.crt',
  '/etc/pki/tls/certs/ca-bundle.crt',
  '/etc/ssl/cert.pem',
  '/etc/pki/ca-trust/extracted/pem/tls-ca-bundle.pem',
];

let cachedCa: string[] | null = null;
const systemCa = (): string[] => {
  if (cachedCa) return cachedCa;
  const list = [...tls.rootCertificates];
  const files = [process.env.NODE_EXTRA_CA_CERTS, ...CA_PATHS].filter((value): value is string => typeof value === 'string' && value !== '');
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

const fetchOnce = (url: string, timeoutMs: number, depth: number): Promise<AvatarBytes | null> => new Promise((resolve) => {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    resolve(null);
    return;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    resolve(null);
    return;
  }
  const client = parsed.protocol === 'https:' ? https : http;
  let settled = false;
  const finish = (value: AvatarBytes | null) => {
    if (settled) return;
    settled = true;
    resolve(value);
  };
  const request = client.get(parsed, {
    headers: { accept: 'image/*', 'user-agent': 'OpenChamber-Jira' },
    ...(parsed.protocol === 'https:' ? { ca: systemCa() } : {}),
    timeout: timeoutMs,
  }, (response) => {
    const status = response.statusCode ?? 0;
    if (status >= 300 && status < 400 && typeof response.headers.location === 'string' && depth < 3) {
      response.resume();
      const next = new URL(response.headers.location, parsed).href;
      void fetchOnce(next, timeoutMs, depth + 1).then(finish);
      return;
    }
    if (status !== 200) {
      response.resume();
      finish(null);
      return;
    }
    const contentType = String(response.headers['content-type'] ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
    if (!contentType.startsWith('image/')) {
      response.resume();
      finish(null);
      return;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    response.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > 200_000) {
        request.destroy();
        finish(null);
        return;
      }
      chunks.push(chunk);
    });
    response.on('end', () => finish({ bytes: Buffer.concat(chunks), contentType }));
    response.on('error', () => finish(null));
  });
  request.on('timeout', () => {
    request.destroy();
    finish(null);
  });
  request.on('error', () => finish(null));
});

export const fetchAvatarBytes: AvatarFetcher = (url) => fetchOnce(url, 3_500, 0);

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
