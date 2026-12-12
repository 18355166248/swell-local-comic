import { useCallback, useMemo, useState } from "react";
import { getLibraryItems } from "../utils/libraryStorage";
import { isPathInsideRoot, normalizeLibraryPathId } from "../utils/libraryUtils";
import type { PageImageFit } from "../utils/pageImageLayout";
import type { ScrollFit } from "../utils/scrollLayout";

export interface ReaderDisplay {
  pageFit: PageImageFit;
  scrollFit: ScrollFit;
  direction: "ltr" | "rtl";
  gap: number;
  singleWidth: boolean;
  separateWide: boolean;
  progress: boolean;
}

function displayKey(folder: string) {
  const library = getLibraryItems().filter(item => isPathInsideRoot(folder, item.rootPath))
    .sort((a, b) => b.rootPath.length - a.rootPath.length)[0];
  return "comic_reader_display:" + normalizeLibraryPathId(library?.rootPath ?? folder);
}

function readDisplay(key: string, legacyWidth: boolean): ReaderDisplay {
  let saved: Partial<ReaderDisplay> = {};
  try {
    saved = JSON.parse(localStorage.getItem(key) ?? "{}") ?? {};
  } catch (error) {
    console.warn("读取显示偏好失败", error);
  }
  return {
    pageFit: saved.pageFit && ["auto", "height", "contain", "width", "original"].includes(saved.pageFit) ? saved.pageFit : "auto",
    scrollFit: saved.scrollFit && ["auto", "width", "custom", "original"].includes(saved.scrollFit) ? saved.scrollFit : legacyWidth ? "custom" : "auto",
    direction: saved.direction === "rtl" ? "rtl" : "ltr",
    gap: typeof saved.gap === "number" ? Math.max(0, Math.min(40, Math.round(saved.gap))) : 0,
    singleWidth: saved.singleWidth === true,
    separateWide: saved.separateWide !== false,
    progress: saved.progress !== false,
  };
}

export function useReaderDisplay(folder: string, legacyWidth: boolean) {
  const key = useMemo(() => displayKey(folder), [folder]);
  const saved = useMemo(() => readDisplay(key, legacyWidth), [key, legacyWidth]);
  const [selection, setSelection] = useState<{ key: string; value: ReaderDisplay }>();
  const display = selection?.key === key ? selection.value : saved;
  const updateDisplay = useCallback((patch: Partial<ReaderDisplay>) => {
    const value = { ...display, ...patch };
    setSelection({ key, value });
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (error) {
      console.warn("保存显示偏好失败", error);
    }
  }, [display, key]);
  return { display, updateDisplay };
}
