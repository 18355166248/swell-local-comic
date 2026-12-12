import { useState, useEffect, useCallback, useRef, useMemo } from "react";
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { useComicViewer } from "../hooks/useComicViewer";
import { useNativeFullscreen } from "../hooks/useNativeFullscreen";
import { useKeyboardShortcuts } from "../hooks/useKeyboardShortcuts";
import Toolbar from "./Toolbar";
import ImageViewer from "./ImageViewer";
import type { ImageViewerHandle } from "./ImageViewer";
import WindowControls from "./WindowControls";
import Navigation from "./Navigation";
import PageImageTools from "./PageImageTools";
import PageOverview from "./PageOverview";
import { useReaderDisplay } from "../hooks/useReaderDisplay";
import type { ChapterSequenceItem, ReadingHistory } from "../types";
import { normalizeLibraryPathId } from "../utils/libraryUtils";
import { findInteractiveControl, isKeyOwningWidget } from "../utils/keyboardTarget";

export default function ComicViewer() {
  const navigate = useNavigate();
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const { state, actions, noNextChapter } = useComicViewer(scrollContainerRef);
  const [searchParams, setSearchParams] = useSearchParams();
  const [restoreHistory, setRestoreHistory] = useState<ReadingHistory | null>(
    null,
  );
  const { isFullscreen, fullscreenError, toggleFullscreen } = useNativeFullscreen();
  const [showPageOverview, setShowPageOverview] = useState(false);
  const [activeReaderEdge, setActiveReaderEdge] = useState<"left" | "right" | "top" | null>(null);
  const hideTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(hideTimer.current), []);
  const [isImmersive, setIsImmersive] = useState(() => localStorage.getItem("comic_reader_immersive") !== "false");
  const [settingsOpen, setSettingsOpen] = useState(() => !isImmersive && localStorage.getItem("comic_reader_settings_open") === "true");
  const { display, updateDisplay } = useReaderDisplay(state.folderPath, state.imageWidth !== 600);
  const pageImageFit = display.pageFit;
  const hasProcessedOpenFolder = useRef(false);
  const hasProcessedContinueReading = useRef(false);
  const imageViewerRef = useRef<ImageViewerHandle>(null);
  const persistCurrentReading = useCallback(() => {
    actions.persistHistory(imageViewerRef.current?.flushScrollPosition() ?? undefined);
  }, [actions]);
  /** 把键盘焦点收回到阅读画面：方向键随后一定属于翻页，而不是在按钮之间“选中”。 */
  const focusReadingSurface = useCallback(() => {
    imageViewerRef.current?.focusSurface();
  }, []);
  /**
   * 用鼠标点过工具按钮后，WebView 会把焦点留在那个按钮上。下一次按方向键时
   * 按钮会进入 :focus-visible（出现蓝色描边，看起来像被选中），快捷键也会被
   * 旧的「焦点在按钮上就忽略」逻辑吞掉。这里在点击动作完成后把焦点还给画面。
   * 键盘触发的 click（detail === 0）保持原焦点，不干扰 Tab 导航。
   */
  const handleReaderClickCapture = useCallback((event: ReactMouseEvent<HTMLDivElement>) => {
    if (event.detail === 0) return;
    if (document.querySelector("dialog[open]")) return;
    if (isKeyOwningWidget(event.target)) return;
    if (!findInteractiveControl(event.target)) return;
    window.requestAnimationFrame(() => imageViewerRef.current?.focusSurface());
  }, []);
  /** 关闭页览后把焦点交还画面：dialog.close() 会把焦点还给「图片页览」按钮。 */
  const closePageOverview = useCallback(() => {
    setShowPageOverview(false);
    window.requestAnimationFrame(() => imageViewerRef.current?.focusSurface());
  }, []);
  const backToLibrary = useCallback(() => {
    persistCurrentReading();
    navigate("/");
  }, [navigate, persistCurrentReading]);
  useEffect(() => {
    const hidden = () => { if (document.visibilityState === "hidden") persistCurrentReading(); };
    window.addEventListener("pagehide", persistCurrentReading);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("pagehide", persistCurrentReading);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, [persistCurrentReading]);
  const toggleSettings = () => setSettingsOpen((open) => {
    localStorage.setItem("comic_reader_settings_open", String(!open));
    return !open;
  });
  const toggleImmersive = () => {
    const next = !isImmersive;
    setIsImmersive(next);
    localStorage.setItem("comic_reader_immersive", String(next));
    if (next) {
      setSettingsOpen(false);
      localStorage.setItem("comic_reader_settings_open", "false");
    }
  };
  const handleReaderPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!isImmersive || event.buttons) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const edgeWidth = Math.min(140, Math.max(76, bounds.width * 0.09));
    const x = event.clientX - bounds.left;
    const next = event.clientY - bounds.top < 55 ? "top"
      : x < edgeWidth ? "left" : x > bounds.width - edgeWidth ? "right" : null;
    setActiveReaderEdge(next);
    window.clearTimeout(hideTimer.current);
    if (next) hideTimer.current = window.setTimeout(() => setActiveReaderEdge(null), 2200);
  };

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && isFullscreen && !document.querySelector("dialog[open]")) {
        toggleFullscreen();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isFullscreen, toggleFullscreen]);

  // 全局键盘快捷键（←/A/D/空格/F/Home/End/+/-/0/M/PageUp/PageDown）
  const { goToPage } = actions;
  const loadNextFolder = useCallback(() => {
    persistCurrentReading();
    actions.loadNextFolder();
  }, [actions, persistCurrentReading]);
  const nextPage = useCallback(() => { persistCurrentReading(); actions.nextPage(); }, [actions, persistCurrentReading]);
  const prevPage = useCallback(() => { persistCurrentReading(); actions.prevPage(); }, [actions, persistCurrentReading]);
  const toggleViewMode = useCallback(() => {
    void actions.toggleViewMode(imageViewerRef.current?.flushScrollPosition() ?? null);
  }, [actions]);
  const { scrollRatio } = state;
  const goToFirst = useCallback(() => {
    if (state.files.length > 0) goToPage(0);
  }, [state.files.length, goToPage]);
  const goToLast = useCallback(() => {
    if (state.files.length > 0) goToPage(state.files.length - 1);
  }, [state.files.length, goToPage]);

  const scrollByPage = useCallback((direction: -1 | 1) => {
    imageViewerRef.current?.cancelRestoration();
    actions.finishScrollRestoration();
    const container = scrollContainerRef.current;
    if (!container) return;
    if (direction === 1 && container.scrollHeight - container.scrollTop - container.clientHeight <= 5) {
      loadNextFolder();
      return;
    }
    container.scrollBy({ top: direction * container.clientHeight * scrollRatio, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
  }, [loadNextFolder, scrollRatio, actions]);

  const scrollToEdge = useCallback((edge: "start" | "end") => {
    imageViewerRef.current?.cancelRestoration();
    actions.finishScrollRestoration();
    const container = scrollContainerRef.current;
    if (!container) return;
    container.scrollTo({ top: edge === "start" ? 0 : container.scrollHeight, behavior: "auto" });
  }, [actions]);

  useKeyboardShortcuts({
    viewMode: state.viewMode,
    disableZoom: false,
    onNextPage: nextPage,
    onPrevPage: prevPage,
    onZoomIn: actions.zoomIn,
    onZoomOut: actions.zoomOut,
    onResetZoom: actions.resetZoom,
    onToggleFullscreen: toggleFullscreen,
    onToggleViewMode: toggleViewMode,
    onGoToFirst: goToFirst,
    onGoToLast: goToLast,
    onScrollUp: () => scrollByPage(-1),
    onScrollDown: () => scrollByPage(1),
    onScrollStart: () => scrollToEdge("start"),
    onScrollEnd: () => scrollToEdge("end"),
    onEngageReader: focusReadingSurface,
  });

  // 进入阅读区（打开/切换章节、切换阅读模式）后把键盘焦点放进画面，
  // 保证刚进阅读区就能直接用方向键翻页。
  useEffect(() => {
    if (state.files.length === 0) return;
    const frame = requestAnimationFrame(() => imageViewerRef.current?.focusSurface());
    return () => cancelAnimationFrame(frame);
  }, [state.folderPath, state.viewMode, state.files.length, state.isImageLoading]);

  const chapterSequence = useMemo(() => {
    if (!state.folderPath) return [];
    const rawSequence = sessionStorage.getItem("comicChapterSequence");
    if (!rawSequence) {
      return [];
    }

    try {
      return JSON.parse(rawSequence) as ChapterSequenceItem[];
    } catch (error) {
      console.error("解析章节序列失败:", error);
      return [];
    }
  }, [state.folderPath]);

  const currentChapterIndex = useMemo(() => {
    if (!state.folderPath) return -1;
    const currentPathId = normalizeLibraryPathId(state.folderPath);
    return chapterSequence.findIndex(
      (item) => normalizeLibraryPathId(item.path) === currentPathId,
    );
  }, [chapterSequence, state.folderPath]);

  const prevChapter = currentChapterIndex > 0 ? chapterSequence[currentChapterIndex - 1] : null;
  const nextChapter =
    currentChapterIndex >= 0 && currentChapterIndex < chapterSequence.length - 1
      ? chapterSequence[currentChapterIndex + 1]
      : null;

  const lastChapter = noNextChapter || (currentChapterIndex >= 0 && !nextChapter);
  const firstChapter = currentChapterIndex === 0;

  const openChapterBySequence = useCallback(
    async (chapter: ChapterSequenceItem | null) => {
      if (!chapter) return;
      persistCurrentReading();
      try {
        sessionStorage.removeItem("continueReading");
        setRestoreHistory(null);
        sessionStorage.setItem("openComicFolder", JSON.stringify(chapter));
        await actions.handleFolderSelect();
      } catch (error) {
        console.error("切换章节失败:", error);
      }
    },
    [actions, persistCurrentReading],
  );

  useEffect(() => {
    const continueReading = sessionStorage.getItem("continueReading");
    if (!continueReading) return;

    try {
      const history: ReadingHistory = JSON.parse(continueReading);
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setRestoreHistory(history);
      if (history.files && history.files.length > 0) {
        sessionStorage.setItem("directRestore", JSON.stringify(history));
      }
    } catch (error) {
      console.error("解析历史记录失败:", error);
      sessionStorage.removeItem("continueReading");
    }
  }, []);

  const handleFolderSelect = useCallback(async () => {
    try {
      if (restoreHistory) {
        sessionStorage.setItem("restoreState", JSON.stringify(restoreHistory));
        sessionStorage.removeItem("continueReading");
        setRestoreHistory(null);
      }

      await actions.handleFolderSelect();
    } catch (error) {
      console.error("选择文件夹失败:", error);
    }
  }, [restoreHistory, actions]);

  useEffect(() => {
    const fromContinueReading = searchParams.get("fromContinueReading");
    const openFolder = searchParams.get("openFolder");

    if (openFolder !== "true") {
      hasProcessedOpenFolder.current = false;
    }

    if (openFolder === "true" && !hasProcessedOpenFolder.current) {
      hasProcessedOpenFolder.current = true;
      const executeOpenFolder = async () => {
        await actions.handleFolderSelect();
        setSearchParams({});
      };
      executeOpenFolder();
      return;
    }

    if (fromContinueReading !== "true") {
      hasProcessedContinueReading.current = false;
      return;
    }

    if (
      fromContinueReading === "true" &&
      !hasProcessedContinueReading.current
    ) {
      hasProcessedContinueReading.current = true;

      const executeContinueReading = async () => {
        const continueReading = sessionStorage.getItem("continueReading");
        if (continueReading) {
          try {
            const history: ReadingHistory = JSON.parse(continueReading);
            if (history.files && history.files.length > 0) {
              sessionStorage.setItem("directRestore", JSON.stringify(history));
              sessionStorage.removeItem("continueReading");
              setRestoreHistory(null);
              await actions.handleFolderSelect();
              setSearchParams({});
              return;
            }
          } catch (error) {
            console.error("解析历史记录失败:", error);
          }
        }

        await handleFolderSelect();
        setSearchParams({});
      };

      executeContinueReading();
    }
  }, [searchParams, setSearchParams, handleFolderSelect, actions]);

  const progressValue = state.loadingProgress || 0;
  const progressCount = state.scrollImageStates.filter((status) => status === "ready" || status === "error").length;
  const totalCount = state.files.length;
  const scrolling = state.viewMode === "scroll";
  const atEnd = totalCount > 0 && !state.isLoading && !state.isImageLoading && (scrolling
    ? state.scrollHeight !== undefined && (state.scrollPosition ?? 0) >= state.scrollHeight - 2
    : state.currentIndex === totalCount - 1);
  const overlay = isImmersive && totalCount > 0;
  const rail = (side: "left" | "right") => `reader-rail-reveal reader-rail-reveal-${side} ${!overlay || activeReaderEdge === side ? "reader-rail-active" : ""}`;
  const progress = scrolling && state.scrollHeight
    ? (state.scrollPosition ?? 0) / state.scrollHeight : (state.currentIndex + 1) / Math.max(1, totalCount);
  return (
    <div className="reader-layout" onPointerMove={handleReaderPointerMove}
      onPointerLeave={() => setActiveReaderEdge(null)} onClickCapture={handleReaderClickCapture}>
      <header className={`reader-header ${overlay ? "reader-header-floating" : ""} ${activeReaderEdge === "top" || settingsOpen ? "reader-header-visible" : ""}`}>
        <button type="button" onClick={backToLibrary} aria-label="返回书库" className="ui-button">‹ 书库</button>
        <div data-tauri-drag-region className="flex h-full min-w-0 flex-1 items-center gap-3">
          <span className="truncate font-medium" title={state.folderName}>{state.folderName || "Swell Comic"}</span>
          {totalCount > 0 && <span className="reader-page-count text-xs tabular-nums text-slate-300"><span>第 </span>{state.currentIndex + 1} / {totalCount}<span> 页</span></span>}
          {state.isBackgroundLoading && <span role="status" className="hidden shrink-0 text-xs text-slate-400 md:inline">后台加载 {progressCount}/{totalCount}</span>}
        </div>
        <button type="button" aria-label="阅读设置" className="ui-button" aria-expanded={settingsOpen} aria-controls="reader-settings" onClick={toggleSettings}>设置</button>
        {totalCount > 0 && <button type="button" onClick={toggleImmersive} aria-pressed={isImmersive} className="ui-button">{isImmersive ? "退出沉浸" : "进入沉浸"}</button>}
        {isFullscreen
          ? <button type="button" className="ui-button" onClick={toggleFullscreen}>退出全屏</button>
          : <WindowControls onBeforeClose={persistCurrentReading} />}
      </header>
      {overlay && display.progress && <div className="reader-progress" aria-hidden="true"><div style={{ transform: `scaleX(${progress})` }} /></div>}
      <div className="relative flex min-h-0 flex-1">
      {fullscreenError && <div role="alert" className="selectable absolute right-4 top-4 z-[60] max-w-lg rounded-lg border border-amber-400/40 bg-[#1b1b18] px-4 py-3 text-sm text-amber-100 shadow-xl">{fullscreenError}</div>}
      {settingsOpen && (
        <div id="reader-settings" className={`reader-settings ${overlay ? "reader-settings-overlay" : ""}`}>
          <Toolbar
            display={display}
            onDisplayChange={updateDisplay}
            onBeforeLeave={persistCurrentReading}
            onClose={toggleSettings}
            onFolderSelect={handleFolderSelect}
            onPrevChapter={() => void openChapterBySequence(prevChapter)}
            onNextChapter={() => void openChapterBySequence(nextChapter)}
            hasPrevChapter={Boolean(prevChapter)}
            hasNextChapter={Boolean(nextChapter)}
            currentChapterNumber={
              currentChapterIndex >= 0 ? currentChapterIndex + 1 : undefined
            }
            totalChapters={currentChapterIndex >= 0 ? chapterSequence.length : undefined}
            prevChapterName={prevChapter?.name}
            nextChapterName={nextChapter?.name}
            folderName={state.folderName}
            folderPath={state.folderPath}
            currentFileName={state.files[state.currentIndex]?.name}
            currentIndex={state.currentIndex}
            totalFiles={state.files.length}
            zoom={state.zoom}
            onZoomIn={actions.zoomIn}
            onZoomOut={actions.zoomOut}
            onResetZoom={actions.resetZoom}
            viewMode={state.viewMode}
            onToggleViewMode={toggleViewMode}
            imageWidth={state.imageWidth}
            onImageWidthChange={actions.setImageWidth}
            scrollRatio={state.scrollRatio}
            onScrollRatioChange={actions.setScrollRatio}
            imagesPerGroup={state.imagesPerGroup}
            onImagesPerGroupChange={actions.setImagesPerGroup}
            onToggleFullscreen={toggleFullscreen}
          />
        </div>
      )}

      <div
        className="relative flex min-w-0 flex-1 flex-col overflow-hidden"
      >
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <div className="relative flex-1 overflow-hidden">
            {restoreHistory && (
              <div className="absolute left-0 right-0 top-0 z-50 bg-blue-600 px-4 py-2 text-center text-sm text-white">
                从历史记录恢复: {restoreHistory.folderName} - 第{" "}
                {restoreHistory.currentIndex + 1} 页
                <button
                  onClick={() => {
                    setRestoreHistory(null);
                    sessionStorage.removeItem("continueReading");
                  }}
                  className="ml-4 text-blue-200 hover:text-white"
                >
                  ×
                </button>
              </div>
            )}

            <ImageViewer
              display={display}
              anchor={state.scrollAnchor}
              readerRef={imageViewerRef}
              scrollContainerRef={scrollContainerRef}
              imageUrl={state.imageUrl}
              currentFileName={state.files[state.currentIndex]?.name}
              zoom={state.zoom}
              onWheel={actions.handleWheel}
              viewMode={state.viewMode}
              imageWidth={state.imageWidth}
              scrollRatio={state.scrollRatio}
              imageUrls={state.imageUrls}
              scrollImageStates={state.scrollImageStates}
              scrollImageSizes={state.scrollImageSizes}
              isLayoutReady={state.isScrollLayoutReady}
              onRestorationEnd={actions.finishScrollRestoration}
              files={state.files}
              scrollRequest={state.scrollRequest}
              onScrollPositionChange={actions.onScrollPositionChange}
              onLoadNextFolder={
                state.viewMode === "scroll" ? loadNextFolder : undefined
              }
              onRetryImage={actions.retryImage}
              isLoading={state.isLoading}
              isImageLoading={state.isImageLoading}
              imagesPerGroup={state.imagesPerGroup}
              currentIndex={state.currentIndex}
              pageImageFit={pageImageFit}
            />
            {atEnd && lastChapter && !state.error && (
              <div role="status" className="pointer-events-none absolute inset-x-0 bottom-2 z-10 flex justify-center">
                <span className="rounded-lg border border-white/15 bg-[#0c131c]/95 px-3 py-1.5 text-xs text-slate-200">已读至全书末尾</span>
              </div>
            )}
            {totalCount > 0 && <>
              <div className={rail("left")}>
                <Navigation
                  files={state.files}
                  currentIndex={state.currentIndex}
                  onPrevPage={scrolling ? () => scrollByPage(-1) : prevPage}
                  onNextPage={scrolling ? () => scrollByPage(1) : nextPage}
                  onGoToPage={actions.goToPage}
                  onLoadNextFolder={loadNextFolder}
                  onPageOverview={() => setShowPageOverview(true)}
                  scrolling={scrolling}
                  disableNext={lastChapter}
                  atEnd={atEnd}
                  disablePrevious={firstChapter && !scrolling && state.currentIndex === 0}
                  loading={Boolean(state.isLoading)}
                />
              </div>
              <div className={rail("right")}>
                <PageImageTools
                  mode={state.viewMode}
                  fullscreen={isFullscreen}
                  display={display}
                  onDisplayChange={updateDisplay}
                  zoom={state.zoom}
                  onZoomIn={actions.zoomIn}
                  onZoomOut={actions.zoomOut}
                  onResetZoom={actions.resetZoom}
                  onToggleFullscreen={toggleFullscreen}
                />
              </div>
            </>}
          </div>

        </div>
        {state.isLoading && (
          <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/70">
            <div className="rounded-xl border border-white/10 bg-gray-800 px-6 py-5 text-center shadow-2xl">
              <div className="mb-4 text-lg text-white">正在加载图片...</div>
              <div className="mb-2 h-2 w-72 rounded-full bg-gray-700">
                <div
                  className="h-2 rounded-full bg-blue-600 transition-all duration-300"
                  style={{ width: `${progressValue}%` }}
                />
              </div>
              <div className="text-sm text-gray-300">
                {progressValue}% ({progressCount} / {totalCount})
              </div>
            </div>
          </div>
        )}
        {state.error && !state.isLoading && (
          <div role="alert" className="selectable absolute bottom-4 left-1/2 z-50 max-w-[80%] -translate-x-1/2 rounded-lg border border-red-400/30 bg-gray-950/95 px-4 py-2 text-center text-sm text-red-100 shadow-xl">
            {state.error}
          </div>
        )}
        {showPageOverview && state.files.length > 0 && <PageOverview key={state.folderPath} files={state.files} imageUrls={state.imageUrls} currentIndex={state.currentIndex} onGoToPage={actions.goToPage} onClose={closePageOverview} />}
      </div>
      </div>
    </div>
  );
}
