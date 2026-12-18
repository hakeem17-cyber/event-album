// Lays mixed portrait and landscape items into rows of equal height.
// Each item's width is proportional to its aspect ratio, so a row fills the width.

export type Row<T> = { items: T[]; filler: number };

const clamp = (ratio: number) => Math.min(2, Math.max(0.5, ratio || 1));

/** Splits items into pages of `rowsPerPage` rows; `target` is the row's width divided by its height. */
export function buildPages<T extends { ratio: number }>(items: T[], rowsPerPage: number, target: number): Row<T>[][] {
  const rows: Row<T>[] = [];
  let current: T[] = [];
  let sum = 0;
  for (const item of items) {
    const ratio = clamp(item.ratio);
    // Close the row when adding this item would overshoot badly, or would leave the
    // row further from the target width than it already is.
    const overshoot = sum + ratio - target;
    if (current.length > 0 && (overshoot > 0.7 || (overshoot > 0 && target - sum <= overshoot))) {
      rows.push({ items: current, filler: Math.max(0, target - sum) });
      current = [];
      sum = 0;
    }
    current.push(item);
    sum += ratio;
  }
  if (current.length > 0) rows.push({ items: current, filler: Math.max(0, target - sum) });

  const pages: Row<T>[][] = [];
  for (let i = 0; i < rows.length; i += rowsPerPage) pages.push(rows.slice(i, i + rowsPerPage));
  return pages;
}

export const tileRatio = clamp;
