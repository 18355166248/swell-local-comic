import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

// Load the actual TypeScript helper and its local imports without a separate test build.
const moduleUrls = new Map();
async function getModuleUrl(sourceUrl) {
  if (moduleUrls.has(sourceUrl.href)) return moduleUrls.get(sourceUrl.href);
  const source = await readFile(sourceUrl, "utf8");
  let output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 } }).outputText;
  const specifiers = [...output.matchAll(/from "([^"]+)"/g)].map((match) => match[1]);
  for (const specifier of new Set(specifiers)) {
    const target = specifier.startsWith(".")
      ? await getModuleUrl(new URL(`${specifier}.ts`, sourceUrl))
      : import.meta.resolve(specifier);
    output = output.replaceAll(`from "${specifier}"`, `from "${target}"`);
  }
  const moduleUrl = `data:text/javascript;base64,${Buffer.from(output).toString("base64")}`;
  moduleUrls.set(sourceUrl.href, moduleUrl);
  return moduleUrl;
}

const { buildReadingHistoryInput } = await import(await getModuleUrl(new URL("../src/hooks/useReadingHistoryPersistence.ts", import.meta.url)));
const state = {
  folderName: "Chapter 1", folderPath: "F:/Comics/Chapter 1",
  files: [{ name: "01.png", path: "F:/Comics/Chapter 1/01.png" }, { name: "02.png", path: "F:/Comics/Chapter 1/02.png" }],
  currentIndex: 1, zoom: 1.2, viewMode: "scroll", imageWidth: 600, imagesPerGroup: 2,
  scrollRatio: 0.94, scrollPosition: 100, scrollHeight: 1200, isLoading: false,
};

test("an immediate scroll snapshot overrides uncommitted reader state", () => {
  const history = buildReadingHistoryInput(state, { position: 735, height: 1800 });
  assert.equal(history.scrollPosition, 735);
  assert.equal(history.scrollHeight, 1800);
  assert.equal(history.currentIndex, 1);
  assert.equal(history.currentFileName, "02.png");
  assert.equal(history.totalFiles, 2);
  assert.equal(state.scrollPosition, 100);
  assert.equal(state.scrollHeight, 1200);
});

test("normal buffered saves retain reader preferences while page mode ignores scroll snapshots", () => {
  const history = buildReadingHistoryInput(state);
  assert.equal(history.scrollPosition, 100);
  assert.equal(history.scrollHeight, 1200);
  assert.equal(history.zoom, 1.2);
  assert.equal(history.imageWidth, 600);
  assert.equal(history.imagesPerGroup, 2);
  assert.equal(history.scrollRatio, 0.94);
  assert.equal(history.files, state.files);
  const pageHistory = buildReadingHistoryInput({ ...state, viewMode: "page" }, { position: 735, height: 1800 });
  assert.equal(pageHistory.scrollPosition, undefined);
  assert.equal(pageHistory.scrollHeight, undefined);
  assert.equal(pageHistory.imagesPerGroup, 2);
});

test("immediate and buffered saves retain the grouping that produced the saved scroll offset", () => {
  for (const imagesPerGroup of [1, 2, 5, 20]) {
    const reader = { ...state, imagesPerGroup };
    const buffered = buildReadingHistoryInput(reader);
    const immediate = buildReadingHistoryInput(reader, { position: 735, height: 1800 });
    assert.equal(buffered.imagesPerGroup, imagesPerGroup);
    assert.equal(buffered.scrollPosition, 100);
    assert.equal(immediate.imagesPerGroup, imagesPerGroup);
    assert.equal(immediate.scrollPosition, 735);
  }
});

test("incomplete or loading chapters do not produce history entries", () => {
  assert.equal(buildReadingHistoryInput({ ...state, isLoading: true }), null);
  assert.equal(buildReadingHistoryInput({ ...state, folderName: "" }), null);
  assert.equal(buildReadingHistoryInput({ ...state, folderPath: "" }), null);
  assert.equal(buildReadingHistoryInput({ ...state, files: [] }), null);
});

test("leaving before progressive restoration finishes preserves the original saved location", () => {
  const restoring = { ...state, currentIndex: 1, scrollPosition: 735, scrollHeight: 1800, isRestoringScrollPosition: true };
  const history = buildReadingHistoryInput(restoring, { position: 0, height: 450 });
  assert.equal(history.currentIndex, 1);
  assert.equal(history.currentFileName, "02.png");
  assert.equal(history.scrollPosition, 735);
  assert.equal(history.scrollHeight, 1800);
  assert.equal(buildReadingHistoryInput(restoring).scrollPosition, 735);
  const afterUserIntent = buildReadingHistoryInput({ ...restoring, isRestoringScrollPosition: false }, { position: 0, height: 450 });
  assert.equal(afterUserIntent.scrollPosition, 0);
  assert.equal(afterUserIntent.scrollHeight, 450);
});

test("a pending page-anchor restore does not replace an absent pixel position with placeholder coordinates", () => {
  const history = buildReadingHistoryInput({ ...state, scrollPosition: undefined, scrollHeight: undefined, isRestoringScrollPosition: true }, { position: 0, height: 450 });
  assert.equal(history.currentIndex, 1);
  assert.equal(history.currentFileName, "02.png");
  assert.equal(history.scrollPosition, undefined);
  assert.equal(history.scrollHeight, undefined);
});

const { buildScrollLayout, readLocation, locateReadingPoint, scrollWindow, imagePriority } = await import(
  await getModuleUrl(new URL("../src/utils/scrollLayout.ts", import.meta.url))
);

const layoutOptions = width => ({
  width, viewport: 1200, gap: 0, zoom: 1, fit: "custom", singleWidth: false, separateWide: true,
});

test("a live page and its reading line survive history serialization, zoom and regrouping", () => {
  const files = Array.from({ length: 25 }, (_, index) => ({ name: index + ".png", path: "/test/" + index + ".png" }));
  const sizes = files.map((_, index) => ({ width: 1200, height: index === 8 ? 4200 : 1800 }));
  const initial = buildScrollLayout(sizes, 1, layoutOptions(510));
  const position = initial.byIndex[8].top + 1000;
  const location = readLocation(files, initial, position, 620, 0);
  const saved = JSON.parse(JSON.stringify(buildReadingHistoryInput({ ...state, files }, location)));
  assert.equal(saved.currentIndex, 8);
  assert.equal(saved.currentFileName, "8.png");
  for (const [columns, width] of [[1, 600], [1, 720], [2, 600]]) {
    const layout = buildScrollLayout(sizes, columns, layoutOptions(width));
    const top = locateReadingPoint(layout, 700, { index: saved.currentIndex, anchor: saved.scrollAnchor }, files);
    const restored = readLocation(files, layout, top, 700, saved.currentIndex);
    assert.equal(restored.index, 8);
    assert.ok(Math.abs(restored.anchor.fraction - location.anchor.fraction) < 0.001);
  }
});

test("old pixel offsets apply only to a matching chapter layout", () => {
  const layout = buildScrollLayout([null, null], 1, layoutOptions(600));
  const legacy = { position: 960, height: layout.height - 700 };
  assert.equal(locateReadingPoint(layout, 700, { index: 1, legacy }, state.files), 960);
  assert.equal(locateReadingPoint(layout, 500, { index: 1, legacy }, state.files), layout.rows[1].top);
});

test("a spread breaks a row, preserves file order and keeps gaps outside image dimensions", () => {
  const portrait = { width: 1200, height: 1800 };
  const spread = { width: 2400, height: 1000 };
  const sizes = [portrait, spread, portrait, portrait, portrait];
  const layout = buildScrollLayout(sizes, 2, { ...layoutOptions(600), gap: 8, zoom: 3 });
  assert.deepEqual(layout.rows.map(row => [row.start, row.end]), [[0, 1], [1, 2], [2, 4], [4, 5]]);
  assert.equal(layout.rows[1].width, 1800);
  assert.equal(layout.byIndex[3].cells[1].width, 888);
  assert.equal(layout.rows[2].top - layout.rows[1].top, 758);
  const original = buildScrollLayout(sizes, 1, { ...layoutOptions(600), fit: "original" });
  assert.deepEqual(original.rows[1].cells[0], spread);
});

test("equal-width comic strips retain a continuous column through short slices", () => {
  const sizes = [800, 608, 104, 800].map(height => ({ width: 720, height }));
  const layout = buildScrollLayout(sizes, 1, { ...layoutOptions(600), fit: "auto" });
  assert.ok(layout.rows.every(row => row.width === 720));
  assert.equal(layout.rows[3].top, 16 + 800 + 608 + 104);
  const grouped = buildScrollLayout(sizes, 2, layoutOptions(600));
  assert.equal(grouped.rows.length, 2);
});

test("long chapters keep the visible rows ahead of directional prefetch after fast jumps", () => {
  const sizes = Array.from({ length: 1109 }, (_, i) => ({ width: 720, height: i % 4 === 0 ? 608 : 800 }));
  const layout = buildScrollLayout(sizes, 1, { ...layoutOptions(600), fit: "auto" });
  for (const top of [0, layout.byIndex[552].top + 37, layout.height - 800]) {
    for (const forward of [true, false]) {
      const normal = scrollWindow(layout, top, 800, forward, false);
      const fast = scrollWindow(layout, top, 800, forward, true);
      const { start, first, after, end } = fast.images;
      assert.ok(first >= start && after <= end && end <= sizes.length);
      assert.ok(fast.renderEnd - fast.renderStart <= 6);
      assert.ok(fast.renderStart <= first && fast.renderEnd >= after);
      const queue = imagePriority(fast.images);
      assert.equal(new Set(queue).size, end - start);
      assert.ok(queue.length < 16);
      assert.equal(queue[0], first);
      if (first > 0 && after < sizes.length) {
        assert.equal(queue[after - first], forward ? after : first - 1);
        assert.ok(queue.length > imagePriority(normal.images).length);
      }
    }
  }
});

test("a short strip can be jumped to even when it ends above the usual reading line", () => {
  const pages = [800, 104, 800, 800].map(height => ({ width: 720, height }));
  const files = pages.map((_, i) => ({ name: i + ".jpg" }));
  const layout = buildScrollLayout(pages, 1, { ...layoutOptions(600), fit: "auto" });
  const top = locateReadingPoint(layout, 800, { index: 1 }, files);
  assert.equal(readLocation(files, layout, top, 800, 1).index, 1);
});
