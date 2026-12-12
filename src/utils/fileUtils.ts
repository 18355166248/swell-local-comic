import { invoke } from "@tauri-apps/api/core";
import type {
  ComicFile,
  ComicLibraryScanResult,
  FolderInfo,
} from "../types";

/** 键盘滚动步长的默认值（占视口高度的比例） */
export const DEFAULT_SCROLL_RATIO = 0.94;

export const selectFolder = async (): Promise<FolderInfo | null> => {
  try {
    const result = await invoke<FolderInfo | null>("select_folder");
    return result;
  } catch (error) {
    console.error("选择文件夹失败:", error);
    throw error;
  }
};

/**
 * 获取当前文件夹同级的下一个文件夹（按名称排序）
 * 用于滚动到底部时实现文件夹级连续阅读
 */
export const getNextSiblingFolder = async (
  folderPath: string
): Promise<FolderInfo | null> => {
  try {
    const result = await invoke<FolderInfo | null>("get_next_sibling_folder", {
      folderPath,
    });
    return result;
  } catch (error) {
    console.error("获取下一同级文件夹失败:", error);
    return null;
  }
};

/**
 * 获取当前文件夹同级的上一个文件夹（按名称排序）
 * 用于分页模式在章节第一页时翻到上一章的最后一张
 */
export const getPreviousSiblingFolder = async (
  folderPath: string
): Promise<FolderInfo | null> => {
  try {
    const result = await invoke<FolderInfo | null>("get_previous_sibling_folder", {
      folderPath,
    });
    return result;
  } catch (error) {
    console.error("获取上一同级文件夹失败:", error);
    return null;
  }
};

/**
 * 自然排序比较函数，处理文件名中的数字
 * 例如：6-1 会排在 10-1 前面
 */
export const naturalSort = (a: string, b: string): number => {
  // 移除文件扩展名进行比较
  const getBaseName = (filename: string) => {
    const lastDotIndex = filename.lastIndexOf(".");
    return lastDotIndex > 0 ? filename.substring(0, lastDotIndex) : filename;
  };

  const nameA = getBaseName(a);
  const nameB = getBaseName(b);

  // 将文件名分割成数字和非数字部分
  const splitName = (name: string): Array<string | number> => {
    const parts: Array<string | number> = [];
    let currentPart = "";
    let isNumber = false;

    for (let i = 0; i < name.length; i++) {
      const char = name[i];
      const charIsNumber = /^\d$/.test(char);

      if (i === 0) {
        isNumber = charIsNumber;
        currentPart = char;
      } else if (charIsNumber === isNumber) {
        currentPart += char;
      } else {
        // 类型改变，保存当前部分
        parts.push(isNumber ? parseInt(currentPart, 10) : currentPart);
        currentPart = char;
        isNumber = charIsNumber;
      }
    }

    // 保存最后一部分
    if (currentPart) {
      parts.push(isNumber ? parseInt(currentPart, 10) : currentPart);
    }

    return parts;
  };

  const partsA = splitName(nameA);
  const partsB = splitName(nameB);

  // 比较每个部分
  const maxLength = Math.max(partsA.length, partsB.length);
  for (let i = 0; i < maxLength; i++) {
    const partA = partsA[i];
    const partB = partsB[i];

    // 如果某个部分不存在，较短的排在前面
    if (partA === undefined) return -1;
    if (partB === undefined) return 1;

    // 如果类型不同，字符串排在数字前面
    if (typeof partA !== typeof partB) {
      return typeof partA === "string" ? -1 : 1;
    }

    // 相同类型比较
    if (typeof partA === "number" && typeof partB === "number") {
      if (partA !== partB) {
        return partA - partB;
      }
    } else if (typeof partA === "string" && typeof partB === "string") {
      const comparison = partA.localeCompare(partB);
      if (comparison !== 0) {
        return comparison;
      }
    }
  }

  // 如果所有部分都相同，比较完整文件名（包括扩展名）
  return a.localeCompare(b);
};

/**
 * 对文件列表进行自然排序
 */
export const sortFiles = (files: ComicFile[]): ComicFile[] => {
  return [...files].sort((a, b) => naturalSort(a.name, b.name));
};

export const scanImageFiles = async (
  folderPath: string
): Promise<ComicFile[]> => {
  try {
    const files: ComicFile[] = await invoke("read_image_files", {
      folderPath,
    });

    // 使用自然排序对文件进行排序
    files.sort((a, b) => naturalSort(a.name, b.name));

    return files;
  } catch (error) {
    console.error("扫描图片文件失败:", error);
    throw error;
  }
};

export const scanComicLibrary = async (
  rootPath: string
): Promise<ComicLibraryScanResult> => {
  try {
    return await invoke<ComicLibraryScanResult>("scan_comic_library", {
      rootPath,
    });
  } catch (error) {
    console.error("扫描漫画书库失败:", error);
    throw error;
  }
};

export const loadImageFile = async (file: ComicFile): Promise<string> => {
  try {
    const data = await invoke<ArrayBuffer | number[]>("read_image_file", {
      filePath: file.path,
    });

    // Older desktop builds return JSON bytes instead of a binary IPC response.
    const blob = new Blob([Array.isArray(data) ? new Uint8Array(data) : data], { type: "image/*" });
    return URL.createObjectURL(blob);
  } catch (error) {
    console.error("加载图片文件失败:", error);
    throw error;
  }
};

/** A small preview owns its URL; original image bytes are released after resizing. */
export async function loadImageThumbnail(file: ComicFile): Promise<string> {
  const sourceUrl = await loadImageFile(file);
  try {
    const image = new Image();
    image.src = sourceUrl;
    await image.decode();
    const scale = Math.min(160 / image.naturalWidth, 210 / image.naturalHeight, 1);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("无法生成缩略图");
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((value) => value ? resolve(value) : reject(new Error("缩略图生成失败")), "image/webp", 0.75);
    });
    return URL.createObjectURL(blob);
  } finally {
    URL.revokeObjectURL(sourceUrl);
  }
}

/** 批量加载图片 URL，每批 10 张，通过 onProgress 回调报告进度 */
export async function loadImagesInBatches(
  files: ComicFile[],
  onProgress: (urls: string[], progress: number) => void,
  isCancelled: () => boolean = () => false,
): Promise<string[]> {
  const batchSize = 10;
  const urls: string[] = [];
  for (let i = 0; i < files.length; i += batchSize) {
    if (isCancelled()) {
      return [];
    }
    const batch = files.slice(i, i + batchSize);
    const batchResults = await Promise.allSettled(
      batch.map((file) => loadImageFile(file)),
    );
    const batchUrls = batchResults.map((result) =>
      result.status === "fulfilled" ? result.value : "",
    );
    if (isCancelled()) {
      revokeImageUrls(batchUrls);
      return [];
    }
    urls.push(...batchUrls);
    const progress = Math.round(((i + batchSize) / files.length) * 100);
    onProgress([...urls], Math.min(progress, 100));
    if (i + batchSize >= files.length) break;
    // 让出主线程以便浏览器渲染进度
    await new Promise((resolve) => {
      if (typeof requestIdleCallback !== "undefined") {
        requestIdleCallback(() => resolve(undefined), { timeout: 100 });
      } else {
        setTimeout(() => resolve(undefined), 0);
      }
    });
  }
  return urls;
}

/**
 * Revoke 不再需要的 blob URL，释放内存。
 * 在切换文件夹或视图模式时调用，传入旧的 URL 数组。
 */
export function revokeImageUrls(urls: string[]): void {
  for (const url of urls) {
    if (url.startsWith("blob:")) {
      URL.revokeObjectURL(url);
    }
  }
}
