// Attachment strip and lightbox for the issue preview. Metadata and decoded
// image blobs are cached per issue/attachment so repainting the detail (inline
// edit, comment state, transition) does not re-download thumbnails.

import type { GuestTrackerItem } from '@openchamber/sdk';

import type { EditAttachment } from '../../src/shared/edit-contract.ts';
import type { PanelClient } from '../client/api.ts';
import { el } from '../ui/dom.ts';
import { formatBytes, isImageMime } from '../model/index.ts';

type AttachmentViewHost = { openUrl: (url: string) => Promise<void> };

type CachedMeta = { attachments: EditAttachment[]; expiresAt: number };

const META_TTL_MS = 60_000;
const MAX_BLOB_URLS = 40;
const MAX_PREVIEW_BYTES = 4_000_000;
const MAX_PREVIEW_IMAGES = 12;

const decodeBase64 = (value: string): Uint8Array<ArrayBuffer> => {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
};

export const createAttachmentController = (api: PanelClient, host: AttachmentViewHost) => {
  const metaCache = new Map<string, CachedMeta>();
  const objectUrls = new Map<string, string>();
  let lightboxCleanup: (() => void) | null = null;
  let generation = 0;

  const blobKey = (item: GuestTrackerItem, attachment: EditAttachment): string =>
    `${item.identifier}\0${attachment.id}\0${attachment.size}\0${attachment.url}`;

  const closeLightbox = (): void => {
    if (!lightboxCleanup) return;
    const cleanup = lightboxCleanup;
    lightboxCleanup = null;
    cleanup();
  };

  const openLightbox = (src: string, attachment: EditAttachment): void => {
    closeLightbox();
    const overlay = el('div', 'oc-lightbox');
    overlay.tabIndex = -1;
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', `Attachment preview: ${attachment.filename}`);
    const image = document.createElement('img');
    image.src = src;
    image.alt = attachment.filename;
    const bar = el('div', 'oc-lightbox-bar');
    bar.append(el('span', 'oc-lightbox-name', attachment.filename));
    const open = el('button', 'oc-lightbox-action', 'Open in Jira') as HTMLButtonElement;
    open.type = 'button';
    open.addEventListener('click', () => {
      void host.openUrl(attachment.url);
    });
    const close = el('button', 'oc-lightbox-action', 'Close') as HTMLButtonElement;
    close.type = 'button';
    close.addEventListener('click', () => closeLightbox());
    bar.append(open, close);
    overlay.append(image, bar);
    overlay.addEventListener('click', (event) => {
      if (event.target === overlay) closeLightbox();
    });
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      closeLightbox();
    };
    document.addEventListener('keydown', onKey, true);
    lightboxCleanup = () => {
      document.removeEventListener('keydown', onKey, true);
      overlay.remove();
    };
    document.body.append(overlay);
    overlay.focus();
  };

  const rememberBlob = (key: string, objectUrl: string): void => {
    if (objectUrls.size >= MAX_BLOB_URLS) {
      const oldest = objectUrls.entries().next().value as [string, string] | undefined;
      if (oldest) {
        objectUrls.delete(oldest[0]);
        try {
          URL.revokeObjectURL(oldest[1]);
        } catch {
          // The browser may already have released it.
        }
      }
    }
    objectUrls.set(key, objectUrl);
  };

  const loadBlob = async (item: GuestTrackerItem, attachment: EditAttachment): Promise<string> => {
    const key = blobKey(item, attachment);
    const cached = objectUrls.get(key);
    if (cached) return cached;
    const payload = await api.attachment(item, attachment.id);
    if (payload.size > MAX_PREVIEW_BYTES) throw new Error('Attachment preview is too large.');
    const bytes = decodeBase64(payload.base64);
    const objectUrl = URL.createObjectURL(new Blob([bytes], { type: payload.mime || attachment.mime }));
    rememberBlob(key, objectUrl);
    return objectUrl;
  };

  const paintRows = (attachments: EditAttachment[], body: HTMLElement, item: GuestTrackerItem, seq: number): void => {
    let imageBudget = MAX_PREVIEW_IMAGES;
    for (const attachment of attachments) {
      const row = el('div', 'oc-attachment-row');
      const thumbWrap = el('div', 'oc-attachment-thumb-wrap');
      const info = el('div', 'oc-attachment-info');
      info.append(el('div', 'oc-attachment-name', attachment.filename));
      const details = [attachment.mime, formatBytes(attachment.size)].filter((part) => part !== '').join(' · ');
      info.append(el('div', 'oc-attachment-meta', details));
      const open = el('button', 'oc-link-btn oc-attachment-open', 'Open in Jira') as HTMLButtonElement;
      open.type = 'button';
      open.addEventListener('click', () => void host.openUrl(attachment.url));
      row.append(thumbWrap, info, open);
      body.append(row);

      const canPreview = isImageMime(attachment.mime) && attachment.size <= MAX_PREVIEW_BYTES && imageBudget > 0;
      const fallback = (): void => {
        if (!thumbWrap.isConnected) return;
        const ext = /\.([a-z0-9]{1,5})$/i.exec(attachment.filename)?.[1] ?? 'FILE';
        thumbWrap.replaceChildren(el('span', 'oc-attachment-file-tag', ext.toUpperCase()));
        thumbWrap.classList.remove('oc-clickable');
      };
      if (!canPreview) {
        fallback();
        continue;
      }
      imageBudget -= 1;
      const img = document.createElement('img');
      img.className = 'oc-attachment-thumb';
      img.alt = attachment.filename;
      img.loading = 'lazy';
      img.addEventListener('error', fallback);
      void loadBlob(item, attachment).then((objectUrl) => {
        if (seq !== generation || !thumbWrap.isConnected) return;
        img.src = objectUrl;
        thumbWrap.replaceChildren(img);
        thumbWrap.classList.add('oc-clickable');
        thumbWrap.title = `Preview ${attachment.filename}`;
        thumbWrap.addEventListener('click', () => openLightbox(objectUrl, attachment));
      }).catch(fallback);
    }
  };

  const load = async (
    item: GuestTrackerItem,
    section: HTMLElement,
    title: HTMLElement,
    body: HTMLElement,
    seq: number,
  ): Promise<void> => {
    if (!item.url) return;
    try {
      const cacheKey = item.identifier;
      const cached = metaCache.get(cacheKey);
      let attachments: EditAttachment[];
      if (cached && cached.expiresAt > Date.now()) {
        attachments = cached.attachments;
      } else {
        const answer = await api.attachments(item);
        attachments = answer.attachments;
        metaCache.set(cacheKey, { attachments, expiresAt: Date.now() + META_TTL_MS });
      }
      if (seq !== generation || !section.isConnected) return;
      if (attachments.length === 0) return;
      section.classList.remove('oc-hidden');
      title.append(el('span', 'oc-section-count', String(attachments.length)));
      paintRows(attachments, body, item, seq);
    } catch {
      // Attachments need the editing token; leave the Markdown attachment links usable.
    }
  };

  const begin = (): number => {
    closeLightbox();
    generation += 1;
    return generation;
  };

  const invalidate = (identifier?: string): void => {
    if (identifier) metaCache.delete(identifier);
    else metaCache.clear();
  };

  const dispose = (): void => {
    closeLightbox();
    generation += 1;
    metaCache.clear();
    for (const url of objectUrls.values()) {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Ignore URLs already released by the page.
      }
    }
    objectUrls.clear();
  };

  return {
    begin,
    load,
    closeLightbox,
    invalidate,
    dispose,
    isLightboxOpen: () => lightboxCleanup !== null,
  };
};

export type AttachmentController = ReturnType<typeof createAttachmentController>;
