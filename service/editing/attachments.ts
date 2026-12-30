import { isRecord, textOf, truncate } from '../jira/rules.ts';
import {
  EDIT_ROUTES,
  type EditAttachment,
  type EditAttachmentDownload,
  type EditAttachmentsData,
  type EditUploadData,
} from '../../src/shared/edit-contract.ts';
import { rememberCapped } from './cache.ts';
import { ATTACHMENT_META_TTL_MS, MAX_ATTACHMENT_BYTES, MAX_ATTACHMENT_UPLOAD_BYTES } from './constants.ts';
import type { EditingContext } from './context.ts';
import { parseFailure, parseJson } from './parsing.ts';
import { EditingError, type EditHandler } from './types.ts';

export const createAttachmentHandlers = (ctx: EditingContext): Record<string, EditHandler> => {
  const { api, binaryRequest, uploadRequest, parseTarget, readToken } = ctx;

  const attachmentCache = new Map<string, { attachments: EditAttachment[]; expiresAt: number }>();
  const loadAttachments = async (input: unknown): Promise<EditAttachmentsData> => {
    const { key, server } = parseTarget(input);
    const cacheKey = `${server}\0${key}`;
    const cached = attachmentCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) return { identifier: key, attachments: cached.attachments };
    const token = await readToken(server);
    const payload = await api(server, token, 'GET', `/rest/api/2/issue/${encodeURIComponent(key)}`, {
      query: { fields: 'attachment' },
    });
    const fields = isRecord(payload) && isRecord(payload.fields) ? payload.fields : {};
    const rawList = Array.isArray(fields.attachment) ? fields.attachment : [];
    const base = new URL(server.endsWith('/') ? server : `${server}/`);
    const list: EditAttachment[] = [];
    for (const raw of rawList) {
      if (!isRecord(raw)) continue;
      const rawId = typeof raw.id === 'number' ? String(raw.id) : textOf(raw.id);
      const id = rawId?.trim() ?? '';
      const filename = textOf(raw.filename)?.trim() ?? '';
      const content = textOf(raw.content);
      if (!/^\d+$/.test(id) || filename === '' || !content) continue;
      let url: URL;
      try {
        url = new URL(content, base);
      } catch {
        continue;
      }
      if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.origin !== base.origin) continue;
      const sizeRaw = typeof raw.size === 'number' ? raw.size : Number(textOf(raw.size) ?? 'NaN');
      const size = Number.isFinite(sizeRaw) && sizeRaw >= 0 ? Math.floor(sizeRaw) : 0;
      list.push({
        id: truncate(id, 64),
        filename: truncate(filename, 256),
        mime: truncate(textOf(raw.mimeType)?.trim() || 'application/octet-stream', 128),
        size,
        url: truncate(url.href, 2_048),
      });
      if (list.length >= 100) break;
    }
    rememberCapped(attachmentCache, cacheKey, { attachments: list, expiresAt: Date.now() + ATTACHMENT_META_TTL_MS });
    return { identifier: key, attachments: list };
  };

  const attachment = async (input: unknown): Promise<EditAttachmentDownload> => {
    const { server } = parseTarget(input);
    const rawId = isRecord(input) ? input.attachmentId ?? input.id : null;
    const id = typeof rawId === 'string' || typeof rawId === 'number' ? String(rawId).trim() : '';
    if (!/^\d+$/.test(id)) throw new EditingError('A valid attachment id is required.', 400, 'INVALID');
    const token = await readToken(server);
    const listed = await loadAttachments(input);
    const found = listed.attachments.find((entry) => entry.id === id);
    if (!found) throw new EditingError('That attachment is not on this issue.', 404, 'NOT_FOUND');
    if (found.size > MAX_ATTACHMENT_BYTES) {
      throw new EditingError('The attachment is too large to preview. Open it in Jira instead.', 413, 'ATTACHMENT_TOO_LARGE');
    }
    const downloaded = await binaryRequest(found.url, {
      accept: found.mime,
      authorization: `Bearer ${token}`,
    });
    if (downloaded.status === 401 || downloaded.status === 403) {
      throw new EditingError(
        'Jira refused the editing token while loading the attachment. Check the Personal access token for editing.',
        downloaded.status,
        'EDIT_AUTH_FAILED',
      );
    }
    if (downloaded.status === 404) throw new EditingError('The attachment is no longer available in Jira.', 404, 'NOT_FOUND');
    if (downloaded.status < 200 || downloaded.status >= 300) {
      throw new EditingError(`Jira answered ${downloaded.status} while loading the attachment.`, downloaded.status, 'JIRA_REJECTED');
    }
    if (downloaded.body.length > MAX_ATTACHMENT_BYTES) {
      throw new EditingError('The attachment is too large to preview. Open it in Jira instead.', 413, 'ATTACHMENT_TOO_LARGE');
    }
    return {
      id,
      mime: found.mime,
      size: found.size || downloaded.body.length,
      base64: downloaded.body.toString('base64'),
    };
  };


  const upload = async (input: unknown): Promise<EditUploadData> => {
    if (!isRecord(input)) throw new EditingError('Invalid attachment upload request.', 400, 'BAD_REQUEST');
    const { key, server } = parseTarget(input);
    const token = await readToken(server);
    const rawName = typeof input.filename === 'string' ? input.filename.trim() : '';
    const filename = truncate(rawName.replace(/^.*[\\/]/, '').replace(/[\u0000-\u001f\u007f]/g, '').trim(), 255);
    if (filename === '') throw new EditingError('Choose a file to upload.', 400, 'INVALID');
    const rawMime = typeof input.mime === 'string' ? input.mime.trim() : '';
    const mime = /^[\w.+-]+\/[\w.+-]+$/.test(rawMime) ? truncate(rawMime, 128) : 'application/octet-stream';
    const rawBase64 = typeof input.base64 === 'string' ? input.base64.trim() : '';
    const maxBase64 = Math.ceil((MAX_ATTACHMENT_UPLOAD_BYTES * 4) / 3) + 8;
    if (rawBase64 === '') throw new EditingError('The file is empty.', 400, 'INVALID');
    if (rawBase64.length > maxBase64) {
      throw new EditingError('The file is too large to upload (maximum 4 MB).', 413, 'ATTACHMENT_TOO_LARGE');
    }
    if (rawBase64.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(rawBase64)) {
      throw new EditingError('The file data is not valid base64.', 400, 'INVALID');
    }
    const bytes = Buffer.from(rawBase64, 'base64');
    if (bytes.length === 0) throw new EditingError('The file is empty.', 400, 'INVALID');
    if (bytes.length > MAX_ATTACHMENT_UPLOAD_BYTES) {
      throw new EditingError('The file is too large to upload (maximum 4 MB).', 413, 'ATTACHMENT_TOO_LARGE');
    }
    const boundary = `----OpenChamber${Date.now().toString(16)}${Math.random().toString(16).slice(2)}`;
    const safeName = filename.replace(/["\\\r\n]/g, '_');
    const head = `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${safeName}"\r\nContent-Type: ${mime}\r\n\r\n`;
    const tail = `\r\n--${boundary}--\r\n`;
    const body = Buffer.concat([Buffer.from(head, 'utf8'), bytes, Buffer.from(tail, 'utf8')]);
    const base = server.replace(/\/+$/, '');
    const response = await uploadRequest(
      `${base}/rest/api/2/issue/${encodeURIComponent(key)}/attachments`,
      {
        accept: 'application/json',
        authorization: `Bearer ${token}`,
        'content-type': `multipart/form-data; boundary=${boundary}`,
        'x-atlassian-token': 'no-check',
      },
      body,
    );
    if (response.status === 401 || response.status === 403) {
      const failure = parseFailure(response.body);
      const detail = failure.message.trim() === '' ? '' : ` ${failure.message.trim()}`;
      throw new EditingError(
        `Jira refused the editing token while uploading the attachment (${response.status}). Check the Personal access token for editing.${detail}`,
        response.status,
        'EDIT_AUTH_FAILED',
      );
    }
    if (response.status < 200 || response.status >= 300) {
      const failure = parseFailure(response.body);
      const detail = failure.message.trim() === '' ? '' : `: ${failure.message.trim()}`;
      throw new EditingError(`Jira answered ${response.status} while uploading the attachment${detail}`, response.status, 'JIRA_REJECTED');
    }
    const payload = parseJson(response.body);
    const raw = Array.isArray(payload) ? payload.find(isRecord) : null;
    const rawId = raw && (typeof raw.id === 'number' ? String(raw.id) : textOf(raw.id));
    const id = rawId?.trim() ?? '';
    if (!raw || !/^\d+$/.test(id)) {
      throw new EditingError('Jira uploaded the file but answered no attachment id.', 502, 'JIRA_MALFORMED');
    }
    const returnedName = textOf(raw.filename)?.trim() || filename;
    const returnedMime = textOf(raw.mimeType)?.trim() || mime;
    const sizeRaw = typeof raw.size === 'number' ? raw.size : Number(textOf(raw.size) ?? 'NaN');
    const size = Number.isFinite(sizeRaw) && sizeRaw >= 0 ? Math.floor(sizeRaw) : bytes.length;
    const content = textOf(raw.content);
    let url = `${base}/secure/attachment/${encodeURIComponent(id)}/${encodeURIComponent(returnedName)}`;
    if (content) {
      try {
        const resolved = new URL(content, `${base}/`);
        const baseUrl = new URL(`${base}/`);
        if ((resolved.protocol === 'https:' || resolved.protocol === 'http:') && resolved.origin === baseUrl.origin) {
          url = truncate(resolved.href, 2_048);
        }
      } catch {
        // Keep the constructed Jira attachment URL.
      }
    }
    attachmentCache.delete(`${server}\0${key}`);
    return {
      identifier: key,
      attachment: {
        id: truncate(id, 64),
        filename: truncate(returnedName, 256),
        mime: truncate(returnedMime, 128),
        size,
        url,
      },
    };
  };

  return {
    [EDIT_ROUTES.attachments]: loadAttachments,
    [EDIT_ROUTES.attachment]: attachment,
    [EDIT_ROUTES.upload]: upload,
  };
};
