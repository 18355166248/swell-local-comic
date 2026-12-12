import { useCallback, useLayoutEffect, useRef, type RefObject } from "react";
import type { ComicFile } from "../types";
import type { ScrollPositionSnapshot, ScrollRequest } from "../utils/readerPosition";
import { locateReadingPoint, readLocation, type ScrollLayout } from "../utils/scrollLayout";

interface ScrollOptions {
  containerRef: RefObject<HTMLDivElement | null>;
  files: ComicFile[];
  layout: ScrollLayout;
  request: ScrollRequest | null;
  enabled: boolean;
  ready: boolean;
  onChange: (snapshot: ScrollPositionSnapshot) => void;
  onRestored: () => void;
}

interface LiveLocation {
  files: ComicFile[];
  request: ScrollRequest | null;
  point: ScrollRequest;
  position: number;
}

export function useScrollPosition({ containerRef, files, layout, request, enabled, ready, onChange, onRestored }: ScrollOptions) {
  const live = useRef<LiveLocation | null>(null);
  const snapshot = useRef<ScrollPositionSnapshot | null>(null);
  const flushScrollPosition = useCallback(() => {
    const c = containerRef.current;
    const entry = live.current;
    if (!c || !entry || !c.clientHeight || c.scrollTop === entry.position) return snapshot.current;
    return readLocation(files, layout, c.scrollTop, c.clientHeight, entry.point.index);
  }, [containerRef, files, layout]);

  useLayoutEffect(() => {
    const c = containerRef.current;
    if (!enabled || !c || !c.clientHeight || !layout.rows.length) {
      snapshot.current = null;
      live.current = null;
      return;
    }

    const previous = live.current;
    const continuing = previous?.files === files && previous.request === request;
    const point = continuing ? previous.point : request ?? { index: 0 };
    const target = ready ? point : { index: point.index, anchor: point.anchor };
    const position = locateReadingPoint(layout, c.clientHeight, target, files);
    // 预载下方图片时，浏览器的平滑滚动可能已领先于 scroll 事件。
    const reflow = !continuing || Math.abs(previous.position - position) > 0.5;
    if (reflow && Math.abs(c.scrollTop - position) > 0.5) c.scrollTop = position;
    const entry: LiveLocation = { files, request, point, position: c.scrollTop };
    live.current = entry;

    const capture = () => readLocation(files, layout, c.scrollTop, c.clientHeight, entry.point.index);
    const initial = capture();
    if (!point.legacy || ready) {
      onRestored();
      if (continuing && !reflow && previous.position !== entry.position) {
        entry.point = { index: initial.index!, anchor: initial.anchor };
      } else if (ready && !point.anchor && initial.index === point.index) {
        entry.point = { index: point.index, anchor: initial.anchor };
      }
    }
    snapshot.current = initial;
    onChange(initial);

    let timer: number | undefined;
    const scroll = () => {
      if (c.scrollTop === entry.position) return;
      entry.position = c.scrollTop;
      const next = capture();
      entry.point = { index: next.index!, anchor: next.anchor };
      onRestored();
      const changedPage = next.index !== snapshot.current?.index;
      snapshot.current = next;
      window.clearTimeout(timer);
      if (changedPage) onChange(next);
      else timer = window.setTimeout(() => onChange(next), 140);
    };
    c.addEventListener("scroll", scroll, { passive: true });
    return () => {
      c.removeEventListener("scroll", scroll);
      window.clearTimeout(timer);
    };
  }, [containerRef, files, layout, request, enabled, ready, onChange, onRestored]);

  const cancelScrollRestoration = useCallback(() => {
    const entry = live.current;
    const last = snapshot.current;
    if (!entry || last?.index === undefined) return;
    entry.point = { index: last.index, anchor: last.anchor };
    onRestored();
  }, [onRestored]);

  return { flushScrollPosition, cancelScrollRestoration };
}
