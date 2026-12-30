// Issue preview renderer: header, metadata, description, attachments section,
// sub-issues, comments and footer. State stays in the controllers; this module
// composes the DOM from the current selected issue.

import type { GuestTrackerItem } from '@openchamber/sdk';
import { mountButton, mountMenu, type MenuHandle } from '@openchamber/sdk/ui';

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
  disclosureButton,
} from '../ui/dom.ts';
import { renderMarkdown } from '../ui/markdown.ts';
import {
  childrenProgress,
  customFieldValueText,
  detailMetaRows,
  isCoreMetaRow,
  isLongText,
  LONG_CUSTOM_VALUE_CHARS,
  LONG_CUSTOM_VALUE_LINES,
  LONG_DESCRIPTION_CHARS,
  LONG_DESCRIPTION_LINES,
  stateLook,
  VISIBLE_CUSTOM_FIELDS,
} from '../model/index.ts';
import type { TransitionsController } from './transitions.ts';
import type { LinksController } from './links.ts';

export type DetailDisclosureState = {
  showAllFields: boolean;
  expandedValues: Set<string>;
  descriptionExpanded: boolean;
  linksExpanded: boolean;
  attachmentsExpanded: boolean;
  expandedComments: Set<string>;
};

export type DetailDisclosureController = {
  forItem: (item: GuestTrackerItem) => DetailDisclosureState;
  reset: () => void;
};

export const createDetailDisclosureController = (): DetailDisclosureController => {
  let key: string | null = null;
  const fresh = (): DetailDisclosureState => ({
    showAllFields: false,
    expandedValues: new Set<string>(),
    descriptionExpanded: false,
    linksExpanded: false,
    attachmentsExpanded: false,
    expandedComments: new Set<string>(),
  });
  let state = fresh();
  return {
    forItem: (item) => {
      if (key !== item.identifier) {
        key = item.identifier;
        state = fresh();
      }
      return state;
    },
    reset: () => {
      key = null;
      state = fresh();
    },
  };
};

export type DetailControllerOptions = {
  selected: GuestTrackerItem | null;
  connected: boolean;
  editing: EditingController;
  comments: CommentsController;
  transitions: TransitionsController;
  attachments: AttachmentController;
  links: LinksController;
  disclosure: DetailDisclosureController;
  detailPane: HTMLElement;
  listPane: HTMLElement;
  detailScroll: HTMLElement;
  detailFooter: HTMLElement;
  resolveMentionPerson: (username: string) => MentionPerson;
  openUrl: (url: string) => void;
  onBack: () => void;
  onSelect: (identifier: string) => void;
  onRefresh: (item: GuestTrackerItem) => void;
  onRepaint: () => void;
  onCopyIssueLink: () => void;
  onCopyBranch: () => void;
  onStartWork: () => void;
  onLinkChat: () => void;
  onSummarize: () => void;
};

let footerMenu: MenuHandle | null = null;

export const renderIssueDetail = (options: DetailControllerOptions): void => {
  const { editing, comments, transitions, attachments, links, detailPane, listPane, detailScroll, detailFooter, resolveMentionPerson, openUrl } = options;
  const selected = options.selected;
  const connected = options.connected;
  footerMenu?.dispose();
  footerMenu = null;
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
  const disclosure = options.disclosure.forItem(item);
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
  const coreRows = baseRows.filter(isCoreMetaRow);
  const extraRows = baseRows.filter((row) => !isCoreMetaRow(row));
  const existingFieldIds = new Set(baseRows.flatMap((row) => (row.kind === 'text' && row.fieldId ? [row.fieldId] : [])));
  const customRows = currentMeta
    ? currentMeta.customFields
      .filter((custom) => !existingFieldIds.has(custom.id))
      .map((custom) => ({ custom, display: customFieldValueText(custom) }))
    : [];
  const editingCustomId = inlineEdit?.field.startsWith('custom:')
    ? inlineEdit.field.slice('custom:'.length)
    : null;
  const richCustomRows = customRows.filter((entry) => entry.custom.kind === 'textarea');
  const metaCustomRows = customRows.filter((entry) => !richCustomRows.includes(entry));
  const visibleCustomRows = (() => {
    if (disclosure.showAllFields) return metaCustomRows;
    const candidates = metaCustomRows.filter((entry) => entry.display !== 'None' || entry.custom.id === editingCustomId);
    const limited = candidates.slice(0, VISIBLE_CUSTOM_FIELDS);
    if (editingCustomId && !limited.some((entry) => entry.custom.id === editingCustomId)) {
      const editingRow = metaCustomRows.find((entry) => entry.custom.id === editingCustomId);
      if (editingRow) {
        if (limited.length >= VISIBLE_CUSTOM_FIELDS) {
          limited[Math.max(0, VISIBLE_CUSTOM_FIELDS - 1)] = editingRow;
        } else {
          limited.push(editingRow);
        }
      }
    }
    return limited;
  })();
  const hiddenFieldCount = disclosure.showAllFields
    ? 0
    : extraRows.length + (metaCustomRows.length - visibleCustomRows.length);

  const appendBaseRow = (row: typeof baseRows[number]): void => {
    const dt = el('dt', undefined, row.label);
    const dd = el('dd');
    const editableField = inlineFieldForRow(row);
    if (editableField && !isPopoverField(editableField) && inlineEdit?.field === editableField) {
      dd.append(editing.renderInlineFieldEditor(editableField, inlineEdit));
      rows.append(dt, dd);
      return;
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
  };

  for (const row of coreRows) appendBaseRow(row);
  if (disclosure.showAllFields) {
    for (const row of extraRows) appendBaseRow(row);
  }

  const appendCustomRow = (entry: typeof customRows[number]): void => {
    const { custom, display } = entry;
    const dt = el('dt', undefined, custom.name);
    const dd = el('dd');
    const editableField = `custom:${custom.id}` as EditableField;
    if (inlineEdit?.field === editableField) {
      dd.append(editing.renderInlineFieldEditor(editableField, inlineEdit));
      rows.append(dt, dd);
      return;
    }
    const valueWrap = el('span', 'oc-meta-value');
    const longValue = isLongText(display, LONG_CUSTOM_VALUE_CHARS, LONG_CUSTOM_VALUE_LINES);
    const expandedValue = disclosure.expandedValues.has(custom.id);
    if (longValue) {
      valueWrap.classList.add('oc-meta-value-long');
      const textLine = el('span', 'oc-meta-value-line');
      const text = el('span', expandedValue ? 'oc-meta-value-text' : 'oc-meta-value-text oc-clamped', display);
      textLine.append(text);
      if (custom.editable) textLine.append(editButtonFor(editableField));
      const actions = el('span', 'oc-meta-long-actions');
      const toggle = disclosureButton(expandedValue ? 'Collapse' : 'Expand', expandedValue, () => {
        if (expandedValue) disclosure.expandedValues.delete(custom.id);
        else disclosure.expandedValues.add(custom.id);
        options.onRepaint();
      }, 'oc-value-toggle');
      actions.append(toggle);
      valueWrap.append(textLine, actions);
    } else {
      valueWrap.append(el('span', display === 'None' ? 'oc-muted' : undefined, display));
      if (custom.editable) valueWrap.append(editButtonFor(editableField));
    }
    dd.append(valueWrap);
    rows.append(dt, dd);
  };
  for (const entry of visibleCustomRows) appendCustomRow(entry);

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
  const metaSection = el('div', 'oc-detail-meta');
  metaSection.append(rows);

  const hasExtraFields = extraRows.length > 0 || customRows.length > 0;
  const showFieldToggle = disclosure.showAllFields ? hasExtraFields : hiddenFieldCount > 0;
  if (showFieldToggle) {
    const moreWrap = el('div', 'oc-detail-more');
    const toggle = disclosureButton(
      disclosure.showAllFields
        ? 'Show fewer fields'
        : `Show ${hiddenFieldCount} more field${hiddenFieldCount === 1 ? '' : 's'}`,
      disclosure.showAllFields,
      () => {
        disclosure.showAllFields = !disclosure.showAllFields;
        options.onRepaint();
      },
      'oc-detail-toggle',
    );
    moreWrap.append(toggle);
    metaSection.append(moreWrap);
  }
  detailScroll.append(metaSection);

  const descriptionSection = el('section', 'oc-detail-description-section');
  const descriptionHead = el('div', 'oc-detail-section-head');
  descriptionHead.append(el('h3', 'oc-detail-section-title', 'Description'));
  descriptionHead.append(registerPencil('description', fieldPencilButton('Edit description', () => void editing.openInlineEdit(item, 'description'))));
  descriptionSection.append(descriptionHead);
  const descriptionWrap = el('div', 'oc-description-wrap');
  if (inlineEdit?.field === 'description') {
    descriptionWrap.append(editing.renderInlineFieldEditor('description', inlineEdit));
  } else {
    const description = (item.description ?? '').trim();
    const descriptionLong = description !== '' && isLongText(description, LONG_DESCRIPTION_CHARS, LONG_DESCRIPTION_LINES);
    const descriptionCollapsed = descriptionLong && !disclosure.descriptionExpanded;
    if (descriptionCollapsed) descriptionWrap.classList.add('oc-description-collapsed');
    if (description !== '') {
      const body = el('div', `oc-description oc-md${descriptionCollapsed ? ' oc-clamped' : ''}`);
      body.append(renderMarkdown(document, description));
      decorateMentionLinks(body, resolveMentionPerson);
      descriptionWrap.append(body);
    } else {
      descriptionWrap.append(el('p', 'oc-muted', 'None'));
    }
    if (descriptionLong) {
      const toggle = disclosureButton(disclosure.descriptionExpanded ? 'Collapse' : 'Expand', disclosure.descriptionExpanded, () => {
        disclosure.descriptionExpanded = !disclosure.descriptionExpanded;
        options.onRepaint();
      }, 'oc-description-toggle');
      descriptionWrap.append(toggle);
    }
  }
  descriptionSection.append(descriptionWrap);
  detailScroll.append(descriptionSection);

  for (const entry of richCustomRows) {
    const { custom, display } = entry;
    const editableField = `custom:${custom.id}` as EditableField;
    const section = el('section', 'oc-detail-section oc-detail-rich-field');
    const heading = el('div', 'oc-detail-section-head');
    heading.append(el('h3', 'oc-detail-section-title', custom.name));
    if (custom.editable) heading.append(editButtonFor(editableField));
    section.append(heading);
    if (inlineEdit?.field === editableField) {
      section.append(editing.renderInlineFieldEditor(editableField, inlineEdit));
    } else {
      const longField = isLongText(display, LONG_DESCRIPTION_CHARS, LONG_DESCRIPTION_LINES);
      const expandedField = disclosure.expandedValues.has(custom.id);
      const collapsedField = longField && !expandedField;
      if (display === 'None') {
        section.append(el('p', 'oc-muted', 'None'));
      } else {
        const body = el('div', `oc-description oc-md${collapsedField ? ' oc-clamped' : ''}`);
        body.append(renderMarkdown(document, display));
        decorateMentionLinks(body, resolveMentionPerson);
        section.append(body);
      }
      if (longField) {
        section.append(disclosureButton(expandedField ? 'Collapse' : 'Expand', expandedField, () => {
          if (expandedField) disclosure.expandedValues.delete(custom.id);
          else disclosure.expandedValues.add(custom.id);
          options.onRepaint();
        }, 'oc-field-toggle'));
      }
    }
    detailScroll.append(section);
  }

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
      const openAll = el('button', 'oc-link-btn', `Showing first ${children.length} sub-issues — open all in Jira`) as HTMLButtonElement;
      openAll.type = 'button';
      openAll.addEventListener('click', () => {
        if (item.url) openUrl(item.url);
      });
      section.append(openAll);
    }
    detailScroll.append(section);
  }

  detailScroll.append(comments.renderSection(item, connected, disclosure));

  detailFooter.replaceChildren();
  detailFooter.classList.remove('oc-hidden');
  mountButton(detailFooter, {
    label: 'Start agent…',
    variant: 'default',
    size: 'xs',
    disabled: !connected,
    onClick: () => options.onStartWork(),
  });
  const chatMenu = el('div', 'oc-detail-chat-menu');
  detailFooter.append(chatMenu);
  footerMenu = mountMenu(chatMenu, {
    label: 'Add to chat',
    variant: 'outline',
    size: 'xs',
    items: [
      { id: 'link', label: 'Link issue to chat', disabled: !connected },
      { id: 'summary', label: 'Add summary to chat' },
    ],
    onSelect: (id) => {
      if (id === 'link') options.onLinkChat();
      else if (id === 'summary') options.onSummarize();
    },
  });
  const chatTrigger = chatMenu.querySelector<HTMLButtonElement>('.oc-sdk-menu > button');
  if (chatTrigger) {
    chatTrigger.setAttribute('aria-expanded', 'false');
    chatTrigger.append(svgNode(CHEVRON_DOWN_ICON, 'oc-detail-menu-chevron'));
  }
  editing.syncPencilVisibility();
  void editing.ensureEditMeta(item);
  void attachments.load(item, attachmentsSection, attachmentsTitle, attachmentsBody, detailSeq, disclosure);
  void links.load(item, linksSection, linksTitle, linksBody, disclosure);
};
