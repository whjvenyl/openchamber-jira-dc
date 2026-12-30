// Issue preview renderer: header, metadata, description, attachments section,
// sub-issues, comments and footer. State stays in the controllers; this module
// composes the DOM from the current selected issue.

import type { GuestTrackerItem } from '@openchamber/sdk';
import { mountButton } from '@openchamber/sdk/ui';

import { branchHintFor } from '../../background/helpers.ts';
import type { AttachmentController } from './attachments.ts';
import type { CommentsController } from './comments.ts';
import { decorateMentionLinks, type MentionPerson } from '../ui/mention-chip.ts';
import type { EditingController, EditableField } from './editing.ts';
import {
  fieldPencilButton,
  inlineFieldForRow,
  inlineFieldLabel,
  isPopoverField,
} from './editing.ts';
import {
  el,
  svgNode,
  statePill,
  personNode,
  relatedButton,
  iconButton,
  COPY_ICON,
  EXTERNAL_ICON,
  REFRESH_ICON,
  PENCIL_ICON,
  CHEVRON_DOWN_ICON,
} from '../ui/dom.ts';
import { renderMarkdown } from '../ui/markdown.ts';
import { childrenProgress, customFieldValueText, detailMetaRows, stateLook } from '../model/index.ts';
import type { TransitionsController } from './transitions.ts';
import type { LinksController } from './links.ts';

export type DetailControllerOptions = {
  selected: GuestTrackerItem | null;
  connected: boolean;
  editing: EditingController;
  comments: CommentsController;
  transitions: TransitionsController;
  attachments: AttachmentController;
  links: LinksController;
  detailPane: HTMLElement;
  listPane: HTMLElement;
  detailScroll: HTMLElement;
  detailFooter: HTMLElement;
  resolveMentionPerson: (username: string) => MentionPerson;
  openUrl: (url: string) => void;
  onBack: () => void;
  onSelect: (identifier: string) => void;
  onRefresh: (item: GuestTrackerItem) => void;
  onCopyIssueLink: () => void;
  onCopyBranch: () => void;
  onStartWork: () => void;
  onLinkChat: () => void;
  onSummarize: () => void;
};

export const renderIssueDetail = (options: DetailControllerOptions): void => {
  const { editing, comments, transitions, attachments, links, detailPane, listPane, detailScroll, detailFooter, resolveMentionPerson, openUrl } = options;
  const selected = options.selected;
  const connected = options.connected;
  comments.closeMentionMenu();
  const detailSeq = attachments.begin();
  editing.beginPencils();
  detailScroll.replaceChildren();
  detailFooter.replaceChildren();
  detailFooter.classList.add('oc-hidden');
  if (!selected) {
    detailPane.classList.add('oc-hidden');
    if (connected) listPane.classList.remove('oc-hidden');
    return;
  }
  detailPane.classList.remove('oc-hidden');
  listPane.classList.add('oc-hidden');

  const item = selected;
  const inlineEdit = editing.inlineEdit;
  const top = el('div', 'oc-detail-top');
  mountButton(top, {
    label: 'Back',
    variant: 'ghost',
    size: 'xs',
    onClick: () => options.onBack(),
  });
  const keyWrap = el('div', 'oc-detail-key');
  if (item.state?.name) {
    const stateButton = el('button', 'oc-state-pill-button') as HTMLButtonElement;
    stateButton.type = 'button';
    stateButton.title = 'Change state';
    stateButton.setAttribute('aria-label', `Change state (currently ${item.state.name})`);
    stateButton.style.setProperty('--oc-state-color', stateLook(item.state.category).color);
    stateButton.append(statePill(item.state.category, item.state.name), svgNode(CHEVRON_DOWN_ICON, 'oc-state-pill-chevron'));
    stateButton.addEventListener('click', () => void transitions.open(item, stateButton));
    keyWrap.append(stateButton);
  }
  keyWrap.append(el('span', 'oc-detail-key-code', item.identifier));
  top.append(keyWrap);
  const registerPencil = (field: EditableField, button: HTMLButtonElement): HTMLButtonElement =>
    editing.registerPencil(field, button);
  const headActions = el('div', 'oc-detail-head-actions');
  registerPencil('summary', iconButton(headActions, 'Edit title', PENCIL_ICON, () => void editing.openInlineEdit(item, 'summary')));
  iconButton(headActions, 'Refresh issue', REFRESH_ICON, () => options.onRefresh(item));
  iconButton(headActions, 'Copy issue link', COPY_ICON, () => options.onCopyIssueLink());
  if (item.url) {
    const provider = el('button', 'oc-provider-link') as HTMLButtonElement;
    provider.type = 'button';
    provider.title = 'Open in Jira Data Center';
    provider.append(el('span', 'oc-provider-label', 'Jira Data Center'), svgNode(EXTERNAL_ICON));
    provider.addEventListener('click', () => {
      if (item.url) openUrl(item.url);
    });
    headActions.append(provider);
  }
  top.append(headActions);
  detailScroll.append(top);
  if (inlineEdit?.field === 'summary') {
    detailScroll.append(editing.renderInlineFieldEditor('summary', inlineEdit));
  } else {
    detailScroll.append(el('h2', 'oc-detail-title', item.title));
  }

  const currentMeta = editing.inlineMetaKey === item.identifier ? editing.inlineMeta : null;
  const editButtonFor = (field: EditableField): HTMLButtonElement => registerPencil(field, fieldPencilButton(
    `Edit ${inlineFieldLabel(field, currentMeta).toLowerCase()}`,
    (anchor) => {
      if (isPopoverField(field)) void editing.openPopoverField(item, field, anchor);
      else void editing.openInlineEdit(item, field);
    },
  ));
  const rows = el('dl', 'oc-detail-rows');
  const baseRows = detailMetaRows(item);
  const existingFieldIds = new Set(baseRows.flatMap((row) => (row.kind === 'text' && row.fieldId ? [row.fieldId] : [])));
  for (const row of baseRows) {
    const dt = el('dt', undefined, row.label);
    const dd = el('dd');
    const editableField = inlineFieldForRow(row);
    if (editableField && !isPopoverField(editableField) && inlineEdit?.field === editableField) {
      dd.append(editing.renderInlineFieldEditor(editableField, inlineEdit));
      rows.append(dt, dd);
      continue;
    }
    if (row.kind === 'parent') {
      dd.append(relatedButton(row.item, (id) => options.onSelect(id)));
    } else if (row.kind === 'assignee') {
      const valueWrap = el('span', 'oc-meta-value');
      if (row.name) valueWrap.append(personNode(row.name, row.avatarUrl));
      else valueWrap.append(el('span', 'oc-muted', 'Unassigned'));
      if (editableField) valueWrap.append(editButtonFor(editableField));
      dd.append(valueWrap);
    } else if (row.kind === 'labels') {
      const valueWrap = el('span', 'oc-meta-value');
      if (row.labels.length > 0) {
        const wrap = el('span', 'oc-labels');
        for (const label of row.labels) {
          const chip = el('span', 'oc-label');
          chip.append(el('span', 'oc-label-dot'), el('span', undefined, label));
          wrap.append(chip);
        }
        valueWrap.append(wrap);
      } else {
        valueWrap.append(el('span', 'oc-muted', 'None'));
      }
      if (editableField) valueWrap.append(editButtonFor(editableField));
      dd.append(valueWrap);
    } else {
      const valueWrap = el('span', 'oc-meta-value');
      valueWrap.append(el('span', row.value === 'None' ? 'oc-muted' : undefined, row.value));
      if (editableField) valueWrap.append(editButtonFor(editableField));
      dd.append(valueWrap);
    }
    rows.append(dt, dd);
  }
  if (currentMeta) {
    for (const custom of currentMeta.customFields) {
      if (existingFieldIds.has(custom.id)) continue;
      const dt = el('dt', undefined, custom.name);
      const dd = el('dd');
      const valueWrap = el('span', 'oc-meta-value');
      const display = customFieldValueText(custom);
      valueWrap.append(el('span', display === 'None' ? 'oc-muted' : undefined, display));
      if (custom.editable) valueWrap.append(editButtonFor(`custom:${custom.id}`));
      dd.append(valueWrap);
      rows.append(dt, dd);
    }
  }
  const branchHint = branchHintFor(item);
  rows.append(el('dt', undefined, 'Branch'));
  const branchDd = el('dd');
  const branchWrap = el('span', 'oc-branch');
  branchWrap.append(el('code', undefined, branchHint));
  mountButton(branchWrap, {
    label: 'Copy',
    variant: 'ghost',
    size: 'xs',
    onClick: () => options.onCopyBranch(),
  });
  branchDd.append(branchWrap);
  rows.append(branchDd);
  detailScroll.append(rows);

  const descriptionWrap = el('div', 'oc-description-wrap');
  if (inlineEdit?.field === 'description') {
    descriptionWrap.append(editing.renderInlineFieldEditor('description', inlineEdit));
  } else {
    const description = (item.description ?? '').trim();
    if (description !== '') {
      const body = el('div', 'oc-description oc-md');
      body.append(renderMarkdown(document, description));
      decorateMentionLinks(body, resolveMentionPerson);
      descriptionWrap.append(body);
    } else {
      descriptionWrap.append(el('p', 'oc-muted', 'No description.'));
    }
    descriptionWrap.append(registerPencil('description', fieldPencilButton('Edit description', () => void editing.openInlineEdit(item, 'description'))));
  }
  detailScroll.append(descriptionWrap);

  const attachmentsSection = el('section', 'oc-detail-section oc-hidden');
  const attachmentsTitle = el('h3', 'oc-detail-section-title', 'Attachments');
  const attachmentsBody = el('div', 'oc-attachments');
  attachmentsSection.append(attachmentsTitle, attachmentsBody);
  detailScroll.append(attachmentsSection);

  const linksSection = el('section', 'oc-detail-section oc-hidden');
  const linksTitle = el('h3', 'oc-detail-section-title', 'Issue links');
  const linksBody = el('div', 'oc-links');
  linksSection.append(linksTitle, linksBody);
  detailScroll.append(linksSection);

  const children = item.children ?? [];
  if (children.length > 0) {
    const section = el('section', 'oc-detail-section');
    const title = el('h3', 'oc-detail-section-title', 'Sub-issues');
    const progress = childrenProgress(item);
    if (progress) {
      title.append(el('span', 'oc-section-count', progress.more ? `${progress.total}+` : `${progress.done}/${progress.total}`));
    }
    section.append(title);
    const childList = el('ul', 'oc-children');
    for (const child of children) {
      const row = el('li');
      row.append(relatedButton(child, (id) => options.onSelect(id)));
      childList.append(row);
    }
    section.append(childList);
    if (item.childrenMore && item.url) {
      const openAll = el('button', 'oc-link-btn', 'Open all sub-issues in Jira') as HTMLButtonElement;
      openAll.type = 'button';
      openAll.addEventListener('click', () => {
        if (item.url) openUrl(item.url);
      });
      section.append(openAll);
    }
    detailScroll.append(section);
  }

  detailScroll.append(comments.renderSection(item, connected));

  detailFooter.replaceChildren();
  detailFooter.classList.remove('oc-hidden');
  mountButton(detailFooter, {
    label: 'Start work',
    variant: 'default',
    size: 'xs',
    disabled: !connected,
    onClick: () => options.onStartWork(),
  });
  mountButton(detailFooter, {
    label: 'Link to chat',
    variant: 'outline',
    size: 'xs',
    disabled: !connected,
    onClick: () => options.onLinkChat(),
  });
  mountButton(detailFooter, {
    label: 'Summarize',
    variant: 'ghost',
    size: 'xs',
    disabled: !selected,
    onClick: () => options.onSummarize(),
  });
  editing.syncPencilVisibility();
  void editing.ensureEditMeta(item);
  void attachments.load(item, attachmentsSection, attachmentsTitle, attachmentsBody, detailSeq);
  void links.load(item, linksSection, linksTitle, linksBody);
};
