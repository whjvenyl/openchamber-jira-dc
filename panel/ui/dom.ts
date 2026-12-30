import type { GuestTrackerItemSummary } from '@openchamber/sdk';

import { stateLook } from '../model/index.ts';

export const el = (tag: string, className?: string, text?: string): HTMLElement => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};


export const SVG_NS = 'http://www.w3.org/2000/svg';
export type SvgShape = { tag: string; attrs: Record<string, string> };

export const svgNode = (shapes: SvgShape[], className?: string): SVGSVGElement => {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.7');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  if (className) svg.setAttribute('class', className);
  for (const shape of shapes) {
    const node = document.createElementNS(SVG_NS, shape.tag);
    for (const [name, value] of Object.entries(shape.attrs)) node.setAttribute(name, value);
    svg.append(node);
  }
  return svg;
};

export const stateGlyphSvg = (category: string | null | undefined, className?: string): SVGSVGElement => {
  const look = stateLook(category);
  const shapes: SvgShape[] = [];
  if (look.icon === 'circle') {
    shapes.push({ tag: 'circle', attrs: { cx: '12', cy: '12', r: '9' } });
  } else if (look.icon === 'progress') {
    shapes.push(
      { tag: 'circle', attrs: { cx: '12', cy: '12', r: '9' } },
      { tag: 'path', attrs: { d: 'M12 3a9 9 0 0 1 0 18z', fill: 'currentColor', stroke: 'none' } },
    );
  } else if (look.icon === 'check') {
    shapes.push(
      { tag: 'circle', attrs: { cx: '12', cy: '12', r: '9' } },
      { tag: 'polyline', attrs: { points: '8 12.5 11 15.5 16 9' } },
    );
  } else {
    shapes.push(
      { tag: 'circle', attrs: { cx: '12', cy: '12', r: '9' } },
      { tag: 'line', attrs: { x1: '9', y1: '9', x2: '15', y2: '15' } },
      { tag: 'line', attrs: { x1: '15', y1: '9', x2: '9', y2: '15' } },
    );
  }
  const svg = svgNode(shapes, className);
  svg.style.color = look.color;
  return svg;
};

export const statePill = (category: string | null | undefined, name: string): HTMLElement => {
  const look = stateLook(category);
  const pill = el('span', 'oc-state-pill');
  pill.style.setProperty('--oc-state-color', look.color);
  pill.append(stateGlyphSvg(category), el('span', 'oc-state-pill-label', name));
  return pill;
};

export const avatarFallback = (name: string, className?: string): HTMLElement => el(
  'span',
  className ? `oc-avatar-fallback ${className}` : 'oc-avatar-fallback',
  name.trim().slice(0, 1).toUpperCase() || '?',
);

export const avatarNode = (name: string, avatarUrl: string | null, className?: string): HTMLElement => {
  if (!avatarUrl) return avatarFallback(name, className);
  const image = document.createElement('img');
  image.className = className ? `oc-avatar ${className}` : 'oc-avatar';
  image.src = avatarUrl;
  image.alt = '';
  image.loading = 'lazy';
  image.addEventListener('error', () => image.replaceWith(avatarFallback(name, className)), { once: true });
  return image;
};

export const personNode = (name: string, avatarUrl: string | null): HTMLElement => {
  const wrap = el('span', 'oc-person');
  wrap.append(avatarNode(name, avatarUrl), el('span', 'oc-person-name', name));
  return wrap;
};

export const relatedButton = (issue: GuestTrackerItemSummary, onOpen: (identifier: string) => void): HTMLButtonElement => {
  const button = el('button', 'oc-related-btn') as HTMLButtonElement;
  button.type = 'button';
  button.title = issue.title;
  button.append(
    stateGlyphSvg(issue.state?.category),
    el('span', 'oc-related-key', issue.identifier),
    el('span', 'oc-related-title', issue.title),
  );
  if (issue.assignee?.name) button.append(el('span', 'oc-related-assignee', issue.assignee.name));
  button.addEventListener('click', () => onOpen(issue.identifier));
  return button;
};

export const iconButton = (
  root: HTMLElement,
  label: string,
  shapes: SvgShape[],
  onClick: () => void,
): HTMLButtonElement => {
  const button = el('button', 'oc-icon-btn') as HTMLButtonElement;
  button.type = 'button';
  button.title = label;
  button.setAttribute('aria-label', label);
  button.append(svgNode(shapes));
  button.addEventListener('click', onClick);
  root.append(button);
  return button;
};

export const COPY_ICON: SvgShape[] = [
  { tag: 'rect', attrs: { x: '9', y: '9', width: '11', height: '11', rx: '2' } },
  { tag: 'path', attrs: { d: 'M5 15V5a1 1 0 0 1 1-1h10' } },
];

export const EXTERNAL_ICON: SvgShape[] = [
  { tag: 'path', attrs: { d: 'M14 4h6v6' } },
  { tag: 'path', attrs: { d: 'M20 4l-9 9' } },
  { tag: 'path', attrs: { d: 'M18 13v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h6' } },
];

export const REFRESH_ICON: SvgShape[] = [
  { tag: 'path', attrs: { d: 'M20 11a8 8 0 0 0-14.6-3' } },
  { tag: 'path', attrs: { d: 'M4 5v4h4' } },
  { tag: 'path', attrs: { d: 'M4 13a8 8 0 0 0 14.6 3' } },
  { tag: 'path', attrs: { d: 'M20 19v-4h-4' } },
];

export const PENCIL_ICON: SvgShape[] = [
  { tag: 'path', attrs: { d: 'M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4z' } },
  { tag: 'path', attrs: { d: 'M14 5l5 5' } },
];

export const CHEVRON_DOWN_ICON: SvgShape[] = [
  { tag: 'path', attrs: { d: 'M6 9l6 6 6-6' } },
];

const ARROW_DOWN_S = 'M11.9999 13.1714L16.9497 8.22168L18.3639 9.63589L11.9999 15.9999L5.63599 9.63589L7.0502 8.22168L11.9999 13.1714Z';
const ARROW_UP_S = 'M11.9999 10.8284L7.0502 15.7782L5.63599 14.364L11.9999 8L18.3639 14.364L16.9497 15.7782L11.9999 10.8284Z';

/** Native OpenChamber disclosure action: arrow-down-s/arrow-up-s + label. */
export const disclosureButton = (
  label: string,
  expanded: boolean,
  onClick: () => void,
  className?: string,
): HTMLButtonElement => {
  const button = el('button', className ? `oc-disclosure ${className}` : 'oc-disclosure') as HTMLButtonElement;
  button.type = 'button';
  button.setAttribute('aria-expanded', expanded ? 'true' : 'false');
  const icon = document.createElementNS(SVG_NS, 'svg');
  icon.setAttribute('viewBox', '0 0 24 24');
  icon.setAttribute('aria-hidden', 'true');
  icon.setAttribute('class', 'oc-disclosure-icon');
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', expanded ? ARROW_UP_S : ARROW_DOWN_S);
  path.setAttribute('fill', 'currentColor');
  icon.append(path);
  button.append(icon, el('span', undefined, label));
  button.addEventListener('click', onClick);
  return button;
};

