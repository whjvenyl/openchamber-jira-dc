// Shared Node HTTP transport for the Jira service: CA bundle handling, origin
// validation, time/size caps and response buffering. Avatar fetching, JSON
// editing calls and attachment downloads all build on this one implementation.

import fs from 'node:fs';
import type { IncomingHttpHeaders } from 'node:http';
import http from 'node:http';
import https from 'node:https';
import tls from 'node:tls';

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

export const matchesServer = (target: URL, server: string): boolean => {
  try {
    const base = new URL(server);
    if (target.origin !== base.origin) return false;
    const prefix = base.pathname.replace(/\/+$/, '');
    return !prefix || target.pathname === prefix || target.pathname.startsWith(`${prefix}/`);
  } catch {
    return false;
  }
};

export const validateSameServerUrl = (raw: string, server: string): URL | null => {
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

export type HttpTransportErrorCode = 'BAD_URL' | 'TOO_LARGE' | 'TIMEOUT' | 'UNREACHABLE' | 'CLOSED';
export class HttpTransportError extends Error {
  readonly code: HttpTransportErrorCode;

  constructor(message: string, code: HttpTransportErrorCode) {
    super(message);
    this.name = 'HttpTransportError';
    this.code = code;
  }
}

export type HttpRequestOptions = {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  maxBytes?: number;
};

export type HttpResponse = {
  status: number;
  headers: IncomingHttpHeaders;
  body: Buffer;
};

export const requestHttp = async (rawUrl: string | URL, options: HttpRequestOptions = {}): Promise<HttpResponse> => {
  let url: URL;
  try {
    url = rawUrl instanceof URL ? rawUrl : new URL(rawUrl);
  } catch {
    throw new HttpTransportError('The Jira URL is invalid.', 'BAD_URL');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new HttpTransportError('Jira requests must use http or https.', 'BAD_URL');
  }
  const timeoutMs = options.timeoutMs ?? 15_000;
  const maxBytes = options.maxBytes ?? 8_000_000;
  return new Promise((resolve, reject) => {
    let settled = false;
    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      reject(error);
    };
    const client = url.protocol === 'https:' ? https : http;
    const request = client.request(url, {
      method: options.method ?? 'GET',
      headers: options.headers ?? {},
      timeout: timeoutMs,
      ...(url.protocol === 'https:' ? { ca: systemCa() } : {}),
    }, (response) => {
      const status = response.statusCode ?? 0;
      const headers = response.headers;
      const declared = Number(headers['content-length'] ?? '0');
      if (Number.isFinite(declared) && declared > maxBytes) {
        response.destroy();
        fail(new HttpTransportError('The Jira answer is too large.', 'TOO_LARGE'));
        return;
      }
      const chunks: Buffer[] = [];
      let size = 0;
      response.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > maxBytes) {
          response.destroy();
          fail(new HttpTransportError('The Jira answer is too large.', 'TOO_LARGE'));
          return;
        }
        chunks.push(chunk);
      });
      response.on('end', () => {
        if (settled) return;
        settled = true;
        resolve({ status, headers, body: Buffer.concat(chunks) });
      });
      response.on('error', () => fail(new HttpTransportError('Jira closed the connection.', 'CLOSED')));
    });
    request.on('timeout', () => {
      request.destroy();
      fail(new HttpTransportError('Jira did not answer in time.', 'TIMEOUT'));
    });
    request.on('error', (error) => {
      const detail = error instanceof Error && error.message ? `: ${error.message}` : '';
      fail(new HttpTransportError(`Jira could not be reached${detail}.`, 'UNREACHABLE'));
    });
    if (options.body !== undefined) request.write(options.body);
    request.end();
  });
};
