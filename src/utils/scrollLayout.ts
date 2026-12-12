import type { ComicFile } from "../types";
import type { ReaderImageSize } from "./readerImageResources";
import type { ScrollPositionSnapshot, ScrollRequest } from "./readerPosition";

export interface ScrollRow {
  start: number;
  end: number;
  top: number;
  height: number;
  width: number;
}

export interface ScrollLayout {
  rows: ScrollRow[];
  height: number;
  byIndex: ScrollRow[];
}

export function buildScrollLayout(sizes: (ReaderImageSize | null)[], columns: number, width: number): ScrollLayout {
  const rows: ScrollRow[] = [];
  const byIndex: ScrollRow[] = [];
  let top = 16;
  for (let start = 0; start < sizes.length; start += columns) {
    const end = Math.min(start + columns, sizes.length);
    const cell = width / (end - start);
    let height = 1;
    for (let i = start; i < end; i++) {
      const size = sizes[i];
      height = Math.max(height, cell * (size ? size.height / size.width : 1.5));
    }
    const row = { start, end, top, height, width };
    rows.push(row);
    for (let i = start; i < end; i++) byIndex.push(row);
    top += height;
  }
  return { rows, height: top + 16, byIndex };
}

export function findRow(rows: ScrollRow[], y: number): number {
  let lo = 0;
  let hi = rows.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (rows[mid].top + rows[mid].height <= y) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export function readLocation(
  files: ComicFile[], layout: ScrollLayout, position: number, viewportHeight: number, preferred: number,
): ScrollPositionSnapshot {
  const height = Math.max(0, Math.round(layout.height) - viewportHeight);
  const edge = position <= 1 ? "start" : position >= height - 1 ? "end" : undefined;
  const y = position + viewportHeight / 4;
  const rows = layout.rows;
  const row = rows[edge === "start" ? 0 : edge === "end" ? rows.length - 1 : findRow(rows, y)];
  const index = edge === "end" ? row.end - 1 : preferred >= row.start && preferred < row.end ? preferred : row.start;
  const offset = Math.min(row.height, Math.max(0, y - row.top));
  return {
    position, height, index,
    anchor: {
      fileName: files[index].name, fraction: offset / row.height,
      viewport: (row.top + offset - position) / viewportHeight, edge,
    },
  };
}

export function locateReadingPoint(
  layout: ScrollLayout, viewportHeight: number, target: ScrollRequest, files: ComicFile[],
): number {
  const row = layout.byIndex[target.index];
  if (!row) return 0;
  const { anchor, legacy } = target;
  const max = Math.max(0, Math.round(layout.height) - viewportHeight);
  if (anchor?.fileName === files[target.index].name && Number.isFinite(anchor.fraction) && Number.isFinite(anchor.viewport)) {
    if (anchor.edge === "start" && row.start === 0) return 0;
    if (anchor.edge === "end" && row.end === files.length) return max;
    return Math.max(0, Math.min(max, row.top + row.height * anchor.fraction - viewportHeight * anchor.viewport));
  }
  // 旧记录缺少页内比例，只有排版一致时才沿用绝对距离。
  if (legacy && Math.abs(legacy.height - max) <= 2 && Number.isFinite(legacy.position)) {
    return Math.max(0, Math.min(max, legacy.position));
  }
  return target.index === 0 ? 0 : Math.min(row.top, max);
}
