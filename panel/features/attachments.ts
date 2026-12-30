// Attachment strip and lightbox for the issue preview. Metadata and decoded
// image blobs are cached per issue/attachment so repainting the detail (inline
// edit, comment state, transition) does not re-download thumbnails.

import type { GuestTrackerItem } from '@openchamber/sdk';

import type { EditAttachment, EditUploadData } from '../../src/shared/edit-contract.ts';
import type { PanelClient } from '../client/api.ts';
import { disclosureButton, el } from '../ui/dom.ts';
import { ATTACHMENT_ICON, mountIconButton } from '../ui/button.ts';
import { formatBytes, isImageMime, VISIBLE_ATTACHMENTS } from '../model/index.ts';
import { fileToBase64, MAX_ATTACHMENT_UPLOAD_BYTES } from '../ui/file.ts';
import { focusableElements, pushOverlay } from '../ui/keyboard.ts';

type AttachmentViewHost = {
  openUrl: (url: string) => Promise<void>;
  toast?: (options: { kind: 'info' | 'success' | 'error'; message: string }) => Promise<void> | void;
};

type AttachmentControllerOptions = {
  onUploaded?: (item: GuestTrackerItem, result: EditUploadData) => Promise<void> | void;
};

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

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export const createAttachmentController = (
  api: PanelClient,
  host: AttachmentViewHost,
  options: AttachmentControllerOptions = {},
) => {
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
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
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
    let unregisterOverlay = (): void => {};
    lightboxCleanup = () => {
      unregisterOverlay();
      overlay.remove();
      if (opener && opener.isConnected) opener.focus();
    };
    document.body.append(overlay);
    unregisterOverlay = pushOverlay({
      id: 'attachment-lightbox',
      getFocusable: () => focusableElements(overlay),
      onEscape: closeLightbox,
    });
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

  const uploadFile = async (item: GuestTrackerItem, file: File): Promise<EditUploadData> => {
    if (!item.url) throw new Error('Open the issue before uploading an attachment.');
    if (file.size > MAX_ATTACHMENT_UPLOAD_BYTES) throw new Error('The file is too large to upload (maximum 4 MB).');
    const base64 = await fileToBase64(file);
    const result = await api.upload(item, {
      filename: file.name || 'attachment',
      mime: file.type || 'application/octet-stream',
      base64,
    });
    invalidate(item.identifier);
    return result;
  };

  const appendUploader = (item: GuestTrackerItem, body: HTMLElement, seq: number): void => {
    const uploadWrap = el('div', 'oc-attachment-upload');
    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.multiple = true;
    fileInput.className = 'oc-hidden';
    fileInput.setAttribute('data-attachment-input', 'true');
    const addButton = mountIconButton(uploadWrap, {
      label: 'Add attachment',
      variant: 'outline',
      size: 'xs',
      onClick: () => fileInput.click(),
    }, ATTACHMENT_ICON);
    const status = el('span', 'oc-attachment-meta');
    const errorLine = el('p', 'oc-inline-error oc-hidden');
    fileInput.addEventListener('change', () => {
      void (async () => {
        const files: File[] = [];
        if (fileInput.files) {
          for (let index = 0; index < fileInput.files.length; index += 1) {
            const file = fileInput.files.item(index);
            if (file) files.push(file);
          }
        }
        if (files.length === 0) return;
        addButton.update({ disabled: true });
        errorLine.classList.add('oc-hidden');
        let lastResult: EditUploadData | null = null;
        let uploaded = 0;
        for (const file of files) {
          status.textContent = `Uploading ${file.name}…`;
          try {
            lastResult = await uploadFile(item, file);
            uploaded += 1;
          } catch (error) {
            errorLine.textContent = errorText(error);
            errorLine.classList.remove('oc-hidden');
            await Promise.resolve(host.toast?.({ kind: 'error', message: errorText(error) })).catch(() => {});
          }
        }
        addButton.update({ disabled: false });
        fileInput.value = '';
        if (uploaded > 0) {
          status.textContent = '';
          await Promise.resolve(host.toast?.({
            kind: 'success',
            message: uploaded === 1 ? `Uploaded ${files[0]?.name ?? 'attachment'}` : `Uploaded ${uploaded} attachments`,
          })).catch(() => {});
          if (lastResult && seq === generation) await options.onUploaded?.(item, lastResult);
        } else {
          status.textContent = '';
        }
      })();
    });
    uploadWrap.append(fileInput, status, errorLine);
    body.append(uploadWrap);
  };

  const load = async (
    item: GuestTrackerItem,
    section: HTMLElement,
    title: HTMLElement,
    body: HTMLElement,
    seq: number,
    disclosure?: { attachmentsExpanded: boolean },
  ): Promise<void> => {
    if (!item.url) return;
    const expandedState = disclosure ?? { attachmentsExpanded: false };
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
      section.classList.remove('oc-hidden');
      if (attachments.length > 0) {
        title.append(el('span', 'oc-section-count', String(attachments.length)));
        const listBox = el('div', 'oc-attachments-list');
        body.append(listBox);
        const paintList = (): void => {
          listBox.replaceChildren();
          const visible = attachments.length > VISIBLE_ATTACHMENTS && !expandedState.attachmentsExpanded
            ? attachments.slice(0, VISIBLE_ATTACHMENTS)
            : attachments;
          paintRows(visible, listBox, item, seq);
          if (attachments.length > VISIBLE_ATTACHMENTS) {
            const toggle = disclosureButton(
              expandedState.attachmentsExpanded ? 'Show fewer attachments' : `Show all ${attachments.length} attachments`,
              expandedState.attachmentsExpanded,
              () => {
                expandedState.attachmentsExpanded = !expandedState.attachmentsExpanded;
                paintList();
              },
              'oc-section-toggle',
            );
            listBox.append(toggle);
          }
        };
        paintList();
      } else {
        body.append(el('p', 'oc-muted', 'No attachments.'));
      }
      appendUploader(item, body, seq);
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
    uploadFile,
    closeLightbox,
    invalidate,
    dispose,
    isLightboxOpen: () => lightboxCleanup !== null,
  };
};

export type AttachmentController = ReturnType<typeof createAttachmentController>;
