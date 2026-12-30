import { isRecord, textOf, truncate } from '../jira/rules.ts';
import {
  EDIT_ROUTES,
  type EditAttachment,
  type EditAttachmentDownload,
  type EditAttachmentsData,
} from '../../src/shared/edit-contract.ts';
import { rememberCapped } from './cache.ts';
import { ATTACHMENT_META_TTL_MS, MAX_ATTACHMENT_BYTES } from './constants.ts';
import type { EditingContext } from './context.ts';
import { EditingError, type EditHandler } from './types.ts';

export const createAttachmentHandlers = (ctx: EditingContext): Record<string, EditHandler> => {
  const { api, binaryRequest, parseTarget, readToken } = ctx;

  const attachmentCache = new Map<string, { attachments: EditAttachment[]; expiresAt: number }>();
  const loadAttachments = async (input: unknown): Promise<EditAttachmentsData> => {
    const { key, server } = parseTarget(input);
    const cacheKey = `${server}\0${key}`;
    const cached = attachmentCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) return { identifier: key, attachments: cached.attachments };
    const token = await readToken();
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
    parseTarget(input);
    const rawId = isRecord(input) ? input.attachmentId ?? input.id : null;
    const id = typeof rawId === 'string' || typeof rawId === 'number' ? String(rawId).trim() : '';
    if (!/^\d+$/.test(id)) throw new EditingError('A valid attachment id is required.', 400, 'INVALID');
    const token = await readToken();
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

  return {
    [EDIT_ROUTES.attachments]: loadAttachments,
    [EDIT_ROUTES.attachment]: attachment,
  };
};
