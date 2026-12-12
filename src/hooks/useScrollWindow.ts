import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { scrollWindow, type ImageWindow, type ScrollLayout } from "../utils/scrollLayout";

export function useScrollWindow(
  container: RefObject<HTMLDivElement | null>,
  layout: ScrollLayout,
  enabled: boolean,
  load: (window: ImageWindow) => void,
) {
  const [range, setRange] = useState({ start: 0, end: 0 });
  const direction = useRef(true);
  const fastUntil = useRef(0);
  useLayoutEffect(() => {
    const node = container.current;
    if (!node || !enabled || !layout.rows.length) return;
    let previous = node.scrollTop;
    let time = performance.now();
    const measure = () => {
      const top = node.scrollTop;
      const now = performance.now();
      const delta = top - previous;
      if (delta) direction.current = delta > 0;
      if (Math.abs(delta) * 240 > Math.max(1, now - time) * node.clientHeight) fastUntil.current = now + 250;
      const fast = now < fastUntil.current;
      previous = top;
      time = now;
      const { renderStart, renderEnd, images } = scrollWindow(layout, top, node.clientHeight, direction.current, fast);
      setRange(old => old.start === renderStart && old.end === renderEnd
        ? old : { start: renderStart, end: renderEnd });
      load(images);
    };
    measure();
    node.addEventListener("scroll", measure, { passive: true });
    return () => node.removeEventListener("scroll", measure);
  }, [container, layout, enabled, load]);
  return range;
}
