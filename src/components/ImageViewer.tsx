import type { ReaderDisplay } from "../hooks/useReaderDisplay";
import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Ref, PointerEvent as ReactPointerEvent } from "react";
import { DEFAULT_SCROLL_RATIO } from "../utils/fileUtils";
import type { ViewMode } from "../types";
import { useScrollWindow } from "../hooks/useScrollWindow";
import { buildScrollLayout, type ImageWindow } from "../utils/scrollLayout";
import { useScrollKeyboard } from "../hooks/useScrollKeyboard";
import { useScrollPosition } from "../hooks/useScrollPosition";
import type { ReadingAnchor, ScrollPositionSnapshot, ScrollRequest } from "../utils/readerPosition";
import type { ReaderImageSize, ReaderImageState } from "../utils/readerImageResources";
import { getPageImageLayout } from "../utils/pageImageLayout";
import type { PageImageFit } from "../utils/pageImageLayout";
import { isKeyOwningWidget } from "../utils/keyboardTarget";

export interface ImageViewerHandle {
  flushScrollPosition: () => ScrollPositionSnapshot | null;
  cancelRestoration: () => void;
  /** 把键盘焦点交回当前阅读画面（分页/滚动各自的可聚焦容器）。 */
  focusSurface: () => void;
}

interface ImageViewerProps {
  display: ReaderDisplay;
  anchor?: ReadingAnchor;
  readerRef?: Ref<ImageViewerHandle>;
  scrollContainerRef: React.RefObject<HTMLDivElement | null>;
  imageUrl: string;
  currentFileName?: string;
  zoom: number;
  onWheel: (e: WheelEvent) => void;
  viewMode: ViewMode;
  imageWidth: number;
  imageUrls: string[];
  scrollImageStates?: ReaderImageState[];
  scrollImageSizes?: (ReaderImageSize | null)[];
  onLoadWindow: (range: ImageWindow) => void;
  onRestorationEnd: () => void;
  files: Array<{ name: string; path: string }>;
  scrollRatio?: number;
  scrollRequest: ScrollRequest | null;
  onScrollPositionChange: (snapshot: ScrollPositionSnapshot) => void;
  onLoadNextFolder?: () => void; // 滚动到末尾后可通过按钮或快捷键打开下一文件夹
  onRetryImage?: (index: number) => void;
  isLoading?: boolean; // 是否正在加载
  isImageLoading?: boolean;
  imagesPerGroup?: number; // 每组图片数量，默认1（每张图片单独显示），可以配置成5（每5张合成一张）
  currentIndex?: number;
  pageImageFit: PageImageFit;
}

export default function ImageViewer({
  display,
  anchor,
  readerRef,
  scrollContainerRef,
  imageUrl,
  currentFileName,
  zoom,
  onWheel,
  viewMode,
  imageWidth,
  imageUrls,
  scrollImageStates = [],
  scrollImageSizes = [],
  onLoadWindow,
  onRestorationEnd,
  files,
  scrollRatio = DEFAULT_SCROLL_RATIO,
  scrollRequest,
  onScrollPositionChange,
  onLoadNextFolder,
  onRetryImage,
  isLoading = false,
  isImageLoading = false,
  imagesPerGroup = 1,
  currentIndex = 0,
  pageImageFit,
}: ImageViewerProps) {
  const pageContainerRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const [naturalSize, setNaturalSize] = useState({ url: "", width: 0, height: 0 });
  const [viewportSize, setViewportSize] = useState({ width: 0, height: 0 });
  const [failedUrls, setFailedUrls] = useState<Set<string>>(() => new Set());
  const markImageFailed = useCallback((url: string) => {
    setFailedUrls((current) => new Set(current).add(url));
  }, []);
  /**
   * 把键盘焦点放到当前阅读画面上。
   * 分页/滚动的可视区都是 tabIndex=0 的容器，焦点落在它们身上时方向键才“属于”阅读器；
   * 焦点若留在工具按钮上，方向键既不翻页、又会把按钮画出选中描边。
   */
  const focusSurface = useCallback(() => {
    const element = viewMode === "scroll" ? scrollContainerRef.current : pageContainerRef.current;
    if (!element) return;
    // 弹窗打开时不要抢焦点
    if (document.querySelector("dialog[open]")) return;
    const active = document.activeElement;
    if (active === element) return;
    // 用户正在设置面板里输入/拖动时不要抢焦点
    if (isKeyOwningWidget(active)) return;
    element.focus({ preventScroll: true });
  }, [viewMode, scrollContainerRef]);
  useEffect(() => {
    const container = viewMode === "scroll" ? scrollContainerRef.current : pageContainerRef.current;
    if (!container) return;
    const handleWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      if (!isLoading) onWheel(event);
    };
    container.addEventListener("wheel", handleWheel, { passive: false });
    return () => container.removeEventListener("wheel", handleWheel);
  }, [viewMode, imageUrl, imageUrls.length, onWheel, isLoading, scrollContainerRef]);

  const pageCenter = useRef<{ url: string; x: number; y: number } | null>(null);
  useLayoutEffect(() => {
    const c = pageContainerRef.current;
    if (!c || naturalSize.url !== imageUrl || !viewportSize.width) {
      pageCenter.current = null;
      return;
    }
    const previous = pageCenter.current?.url === imageUrl ? pageCenter.current : null;
    const location = anchor && anchor.fileName === currentFileName ? anchor : null;
    const top = previous ? previous.y * c.scrollHeight - c.clientHeight / 2
      : location && !location.edge ? location.fraction * c.scrollHeight - location.viewport * c.clientHeight
      : location?.edge === "end" ? c.scrollHeight : 0;
    c.scrollTo({ left: (previous?.x ?? 0.5) * c.scrollWidth - c.clientWidth / 2, top });
    dragRef.current = null;
  }, [imageUrl, currentFileName, anchor, viewMode, pageImageFit, zoom, naturalSize, viewportSize]);

  const dragHandlers = (enabled: boolean) => ({
    onPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
      if (viewMode === "scroll") cancelPendingRestore();
      if (!enabled || event.button !== 0 || event.pointerType === "touch" || (event.target as Element).closest("button")) return;
      const c = event.currentTarget;
      dragRef.current = { x: event.clientX, y: event.clientY, left: c.scrollLeft, top: c.scrollTop };
      c.setPointerCapture(event.pointerId);
    },
    onPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
      const start = dragRef.current;
      if (!start || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
      event.currentTarget.scrollLeft = start.left + start.x - event.clientX;
      event.currentTarget.scrollTop = start.top + start.y - event.clientY;
    },
    onLostPointerCapture() { dragRef.current = null; },
  });

  useEffect(() => {
    // 测量不滚动的外层容器：放大后滚动条出现不会反过来压缩基准尺寸，缩放倍率才稳定
    if (viewMode !== "page" || !viewportRef.current) return;
    const container = viewportRef.current;
    const updateSize = () => setViewportSize({ width: container.clientWidth, height: container.clientHeight });
    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(container);
    return () => observer.disconnect();
  }, [viewMode, imageUrl]);

  const [scrollSize, setScrollSize] = useState({ width: 0, height: 0 });
  const hasRows = imageUrls.length > 0;
  useLayoutEffect(() => {
    const node = scrollContainerRef.current;
    if (!node || !hasRows) return;
    const measure = () => {
      const width = node.clientWidth;
      const height = node.clientHeight;
      setScrollSize(old => old.width === width && old.height === height ? old : { width, height });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [scrollContainerRef, hasRows]);

  const layout = useMemo(() => buildScrollLayout(scrollImageSizes, imagesPerGroup, {
    width: imageWidth, zoom, viewport: scrollSize.width,
    fit: display.scrollFit,
    gap: display.gap, separateWide: display.separateWide, singleWidth: display.singleWidth,
  }), [scrollImageSizes, imagesPerGroup, scrollSize, imageWidth, zoom, display]);
  const canPanScroll = layout.width > scrollSize.width;
  const centerX = useRef(0.5);
  useLayoutEffect(() => {
    const c = scrollContainerRef.current;
    if (!c) return;
    if (!canPanScroll) centerX.current = 0.5;
    c.scrollLeft = centerX.current * c.scrollWidth - c.clientWidth / 2;
  }, [scrollContainerRef, layout.width, scrollSize.width, canPanScroll]);

  const active = viewMode === "scroll" && !isLoading && scrollSize.width > 0;
  const targetReady = !scrollRequest || !!scrollImageSizes[scrollRequest.index] || scrollImageStates[scrollRequest.index] === "error";
  const { flushScrollPosition, cancelScrollRestoration: cancelPendingRestore } = useScrollPosition({
    containerRef: scrollContainerRef, files, layout, request: scrollRequest,
    enabled: active,
    ready: targetReady, onChange: onScrollPositionChange, onRestored: onRestorationEnd,
  });
  const range = useScrollWindow(scrollContainerRef, layout, active, onLoadWindow);
  const scrollGroups = useMemo(() => layout.rows.slice(range.start, range.end).map((row, groupIndex) => (
    <div key={row.start} data-image-group={range.start + groupIndex}
      className="absolute left-1/2 flex -translate-x-1/2 items-start" style={{ top: row.top, width: row.width, height: row.height, gap: display.gap, flexDirection: display.direction === "rtl" ? "row-reverse" : "row" }}>
      {imageUrls.slice(row.start, row.end).map((url, column) => {
        const index = row.start + column;
        const file = files[index];
        const failed = scrollImageStates[index] === "error" || failedUrls.has(url);
        const cell = row.cells[column];
        if (failed) return (
          <button key={index} type="button" onClick={() => onRetryImage?.(index)}
            className="bg-gray-800 px-4 text-sm text-gray-200 hover:bg-gray-700" style={cell}>
            {file.name} 加载失败，点击重试
          </button>
        );
        if (!url) return <div key={index} className="flex items-center justify-center bg-[#111a24] text-xs text-slate-400" style={cell}>正在加载第 {index + 1} 页…</div>;
        return <img key={index} src={url} alt={file.name} loading="lazy" decoding="async"
          className="shrink-0 select-none" style={cell}
          onError={() => markImageFailed(url)} draggable={false} />;
      })}
    </div>
  )), [layout, range, display, imageUrls, files, scrollImageStates, failedUrls, onRetryImage, markImageFailed]);

  useScrollKeyboard({
    viewMode, scrollRatio, scrollContainerRef,
    onLoadNextFolderAtBottom: onLoadNextFolder,
    isLoading, onScrollIntent: cancelPendingRestore,
    onEngageReader: focusSurface,
  });
  const captureLocation = useCallback((): ScrollPositionSnapshot | null => {
    if (viewMode === "scroll") return flushScrollPosition();
    const c = pageContainerRef.current;
    if (!c || !currentFileName || c.scrollHeight <= c.clientHeight || naturalSize.url !== imageUrl) return null;
    return {
      position: c.scrollTop, height: c.scrollHeight - c.clientHeight, index: currentIndex,
      anchor: { fileName: currentFileName, fraction: (c.scrollTop + c.clientHeight / 4) / c.scrollHeight, viewport: 0.25 },
    };
  }, [viewMode, flushScrollPosition, currentFileName, currentIndex, naturalSize.url, imageUrl]);
  useImperativeHandle(readerRef, () => ({
    flushScrollPosition: captureLocation, cancelRestoration: cancelPendingRestore, focusSurface,
  }), [captureLocation, cancelPendingRestore, focusSurface]);

  if (viewMode === "page" && isImageLoading && !imageUrl) {
    return <div role="status" className="flex h-full items-center justify-center text-sm text-gray-400">正在加载第 {currentIndex + 1} 页…</div>;
  }

  if ((!imageUrl || failedUrls.has(imageUrl)) && imageUrls.length === 0 && files.length > 0 && !isLoading && !isImageLoading) {
    return (
      <div className="flex h-full items-center justify-center text-gray-200">
        <button type="button" onClick={() => onRetryImage?.(currentIndex)} className="rounded-xl border border-white/10 bg-gray-800 px-6 py-4 hover:bg-gray-700">
          当前图片加载失败，点击重试
        </button>
      </div>
    );
  }

  if (!imageUrl && imageUrls.length === 0) {
    return (
      <div className="h-full flex items-center justify-center text-gray-400">
        <div className="text-center">
          <div className="text-6xl mb-4">📚</div>
          <p>请先选择包含漫画图片的文件夹</p>
          <p className="text-sm mt-2">支持格式：JPG, PNG, GIF, WebP, BMP</p>
        </div>
      </div>
    );
  }

  if (viewMode === "scroll") {
    return (
      <div className="h-full relative">
        <div
          ref={scrollContainerRef}
          role="region"
          aria-label="滚动阅读区域"
          tabIndex={0}
          onWheelCapture={cancelPendingRestore}
          {...dragHandlers(canPanScroll)}
          onScroll={event => {
            const c = event.currentTarget;
            if (canPanScroll) centerX.current = (c.scrollLeft + c.clientWidth / 2) / c.scrollWidth;
          }}
          onKeyDownCapture={(event) => { if (["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " ", "w", "s"].includes(event.key)) cancelPendingRestore(); }}
          className={`h-full overflow-auto scroll-mode-container ${canPanScroll ? "cursor-grab active:cursor-grabbing" : ""}`}
          style={{
            overflowAnchor: "none",
            pointerEvents: isLoading ? "none" : "auto",
            opacity: isLoading ? 0.5 : 1,
          }}
        >
          <div className="relative min-w-full" style={{ width: layout.width, height: layout.height }}>
            {scrollGroups}
          </div>
        </div>
      </div>
    );
  }

  // 分页模式：显示单张图片
  const currentNaturalSize = naturalSize.url === imageUrl ? naturalSize : null;
  const { width: displayWidth, height: displayHeight } = getPageImageLayout(
    currentNaturalSize,
    viewportSize,
    pageImageFit,
    zoom,
  );
  const canPanPage = displayWidth > viewportSize.width || displayHeight > viewportSize.height;

  return (
    <div key="page" ref={viewportRef} className="h-full relative">
      <div
        ref={pageContainerRef}
        role="region"
        aria-label="分页阅读区域"
        tabIndex={0}
        className={`page-image-viewport h-full w-full overflow-auto ${canPanPage ? "cursor-grab active:cursor-grabbing" : ""}`}
        {...dragHandlers(canPanPage)}
        onScroll={event => {
          const c = event.currentTarget;
          if (naturalSize.url !== imageUrl) return;
          pageCenter.current = { url: imageUrl, x: (c.scrollLeft + c.clientWidth / 2) / c.scrollWidth, y: (c.scrollTop + c.clientHeight / 2) / c.scrollHeight };
        }}
      >
        <div className="flex min-h-full min-w-full items-center justify-center" style={{ width: displayWidth || undefined, height: displayHeight || undefined }}>
          <img
            key={imageUrl}
            src={imageUrl}
            alt={currentFileName}
            className="select-none object-contain"
            style={{ width: displayWidth || undefined, height: displayHeight || undefined, maxWidth: currentNaturalSize ? "none" : "100%", maxHeight: currentNaturalSize ? "none" : "100%" }}
            onLoad={(event) => setNaturalSize({ url: imageUrl, width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })}
            onError={() => markImageFailed(imageUrl)}
            draggable={false}
            decoding="async"
          />
        </div>
      </div>
    </div>
  );
}
