// Command palette matching and keyboard focus cycling.

export type PaletteEntry = { label: string; hint?: string; group?: string };

const foldText = (value: string): string =>
  value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

export const filterPaletteItems = <T extends PaletteEntry>(items: readonly T[], query: string): T[] => {
  const tokens = foldText(query.trim()).split(/\s+/).filter((token) => token !== '');
  if (tokens.length === 0) return [...items];
  return items.filter((item) => {
    const words = foldText(`${item.label} ${item.hint ?? ''} ${item.group ?? ''}`).split(/\s+/).filter(Boolean);
    return tokens.every((token) => words.some((word) => word.startsWith(token)));
  });
};

export const nextFocusedIndex = (
  current: number,
  count: number,
  key: 'ArrowDown' | 'ArrowUp' | 'Home' | 'End',
): number => {
  if (count <= 0) return -1;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  if (current < 0 || current >= count) return key === 'ArrowDown' ? 0 : count - 1;
  if (key === 'ArrowDown') return (current + 1) % count;
  return (current - 1 + count) % count;
};

