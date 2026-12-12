import type { ComicFile } from "../types";
import type { ReaderImageSize } from "./readerImageResources";
import type { ScrollPositionSnapshot, ScrollRequest } from "./readerPosition";

export type ScrollFit = "auto" | "width" | "custom" | "original";
export interface ScrollOptions {
  width: number;
  viewport: number;
  zoom: number;
  gap: number;
  fit: ScrollFit;
  separateWide: boolean;
  singleWidth: boolean;
}

export interface ScrollRow {
  cells: ReaderImageSize[];
  start: number;
  end: number;
  top: number;
  height: number;
  width: number;
}

export interface ScrollLayout {
  width: number;
  rows: ScrollRow[];
  height: number;
  byIndex: ScrollRow[];
}

export function buildScrollLayout(sizes: (ReaderImageSize | null)[], columns: number, options: ScrollOptions): ScrollLayout {
  const { gap, viewport, fit, singleWidth, zoom, separateWide } = options;
  const rows: ScrollRow[] = [];
  const byIndex: ScrollRow[] = [];
  // 条漫常把同一幅画切成若干等宽短图，不能按单张宽高比反复改变列宽。
  const reference = sizes.find(size => size && size.height >= size.width) ?? sizes.find(size => size);
  const referenceWidth = reference?.width ?? 720;
  const estimatedRatio = reference ? Math.min(2, Math.max(0.6, reference.height / reference.width)) : 1.5;
  const wide = (i: number) => {
    const size = sizes[i];
    return separateWide && size && size.width > size.height && size.width > referenceWidth * 1.25;
  };
  let top = 16;
  let maxWidth = 0;
  for (let start = 0; start < sizes.length;) {
    let end = start + 1;
    if (!wide(start)) {
      while (end < sizes.length && end - start < columns && !wide(end)) end++;
    }
    const count = end - start;
    const space = gap * (count - 1);
    const fill = columns > 1 || wide(start);
    const custom = singleWidth ? options.width * count + space : options.width;
    const base = fit === "custom" ? Math.min(custom, viewport)
      : fit === "auto" && !fill ? Math.min(960, referenceWidth, viewport) : viewport;
    const cellWidth = Math.max(1, (base - space) / count * zoom);
    const cells = sizes.slice(start, end).map(size => {
      const width = fit === "original" ? (size?.width ?? referenceWidth) * zoom : cellWidth;
      return { width, height: Math.max(1, Math.round(width * (size ? size.height / size.width : estimatedRatio))) };
    });
    const height = Math.max(...cells.map(cell => cell.height));
    const width = cells.reduce((total, cell) => total + cell.width, space);
    const row = { start, end, top, height, width, cells };
    rows.push(row);
    for (let i = start; i < end; i++) byIndex.push(row);
    maxWidth = Math.max(maxWidth, width);
    top += height + gap;
    start = end;
  }
  return { rows, width: maxWidth, height: top + 16 - (rows.length ? gap : 0), byIndex };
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

export interface ImageWindow {
  start: number;
  end: number;
  first: number;
  after: number;
  forward: boolean;
}

export function scrollWindow(layout: ScrollLayout, top: number, height: number, forward: boolean, fast: boolean) {
  const { rows } = layout;
  const from = (y: number) => rows[findRow(rows, y)].start;
  const through = (y: number) => rows[findRow(rows, y)].end;
  const first = from(top);
  const after = through(top + height);
  const ahead = fast ? 6 : 3;
  const start = Math.max(0, first - (forward ? 24 : 64), from(top - height * (forward ? 1.5 : ahead)));
  const end = Math.min(rows.at(-1)!.end, after + (forward ? 64 : 24), through(top + height * (forward ? 1 + ahead : 2.5)));
  const renderStart = findRow(rows, top - height);
  const renderEnd = findRow(rows, top + 2 * height) + 1;
  return { renderStart, renderEnd, images: { start, end, first, after, forward } };
}

export function imagePriority(window: ImageWindow): number[] {
  const { start, end, first, after, forward } = window;
  const visible = Array.from({ length: after - first }, (_, i) => first + i);
  const before = Array.from({ length: first - start }, (_, i) => first - 1 - i);
  const next = Array.from({ length: end - after }, (_, i) => after + i);
  return forward ? visible.concat(next, before) : visible.concat(before, next);
}

export function readLocation(
  files: ComicFile[], layout: ScrollLayout, position: number, viewportHeight: number, preferred: number,
): ScrollPositionSnapshot {
  const height = Math.max(0, Math.round(layout.height) - viewportHeight);
  const edge = position <= 1 ? "start" : position >= height - 1 ? "end" : undefined;
  const y = position + viewportHeight / 4;
  const rows = layout.rows;
  const row = rows[edge === "start" ? 0 : edge === "end" ? rows.length - 1 : findRow(rows, y)];
  const preferredHeight = row.cells[preferred - row.start]?.height;
  const visible = row.cells.findIndex(cell => row.top + cell.height > y);
  const index = edge === "end" ? row.end - 1 : preferredHeight && row.top + preferredHeight > y
    ? preferred : row.start + Math.max(0, visible);
  const imageHeight = row.cells[index - row.start].height;
  const offset = Math.min(imageHeight, Math.max(0, y - row.top));
  return {
    position, height, index,
    anchor: {
      fileName: files[index].name, fraction: offset / imageHeight,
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
    return Math.max(0, Math.min(max, row.top + row.cells[target.index - row.start].height * anchor.fraction - viewportHeight * anchor.viewport));
  }
  // 旧记录缺少页内比例，只有排版一致时才沿用绝对距离。
  if (legacy && Math.abs(legacy.height - max) <= 2 && Number.isFinite(legacy.position)) {
    return Math.max(0, Math.min(max, legacy.position));
  }
  if (target.index === 0) return 0;
  const lead = row.height < viewportHeight / 4 ? viewportHeight / 4 - row.height / 2 : 0;
  return Math.max(0, Math.min(row.top - lead, max));
}
