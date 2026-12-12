export type PageImageFit = "auto" | "width" | "height" | "contain" | "original";

export interface ImageDimensions {
  width: number;
  height: number;
}

export function getPageImageLayout(
  image: ImageDimensions | null,
  viewport: ImageDimensions,
  fit: PageImageFit,
  zoom: number,
): ImageDimensions {
  if (!image || image.width <= 0 || image.height <= 0 || viewport.width <= 0 || viewport.height <= 0) {
    return { width: 0, height: 0 };
  }

  const mode = fit === "auto" ? (image.height / image.width >= 2.2 ? "width" : "contain") : fit;
  const fitScale = mode === "width" ? viewport.width / image.width : mode === "height"
    ? viewport.height / image.height
    : mode === "contain"
      ? Math.min(viewport.width / image.width, viewport.height / image.height)
      : 1;
  const scale = fitScale * zoom;

  if (mode === "height" || (mode === "contain" && viewport.height / image.height <= viewport.width / image.width)) {
    const height = Math.max(1, Math.floor(image.height * scale));
    return { width: height * image.width / image.height, height };
  }

  const width = Math.max(1, Math.floor(image.width * scale));
  return { width, height: width * image.height / image.width };
}
