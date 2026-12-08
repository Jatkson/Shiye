/** 阅读器的纯计算逻辑（不依赖 DOM），便于单元测试。 */

export interface CropBox {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export interface Size {
  w: number;
  h: number;
}

/** 裁剪后剩余区域（源图像素）。 */
export function cropRect(src: Size, c: CropBox) {
  const x = Math.round(src.w * c.left);
  const y = Math.round(src.h * c.top);
  const w = Math.max(1, Math.round(src.w * (1 - c.left - c.right)));
  const h = Math.max(1, Math.round(src.h * (1 - c.top - c.bottom)));
  return { x, y, w: Math.min(w, src.w - x), h: Math.min(h, src.h - y) };
}

/** 等比缩放放入容器（contain），返回显示尺寸。 */
export function fitContain(content: Size, box: Size): Size {
  if (content.w <= 0 || content.h <= 0 || box.w <= 0 || box.h <= 0) return { w: 0, h: 0 };
  const s = Math.min(box.w / content.w, box.h / content.h);
  return { w: Math.max(1, Math.floor(content.w * s)), h: Math.max(1, Math.floor(content.h * s)) };
}

export interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface CroppedPageFit {
  /** 相对已裁剪页面的额外源区域 */
  source: CropRect;
  display: Size;
  filled: boolean;
}

/**
 * 页面比例接近阅读区域时铺满，并从中心裁掉极少量溢出；
 * 比例差距较大时完整显示页面。
 */
export function fitCroppedPage(content: Size, box: Size, tolerance = 0.003): CroppedPageFit {
  const display = fitContain(content, box);
  if (display.w <= 0 || display.h <= 0) {
    return { source: { x: 0, y: 0, w: Math.max(0, content.w), h: Math.max(0, content.h) }, display, filled: false };
  }
  const contentAspect = content.w / content.h;
  const boxAspect = box.w / box.h;
  if (Math.abs(contentAspect - boxAspect) / boxAspect > tolerance) {
    return { source: { x: 0, y: 0, w: content.w, h: content.h }, display, filled: false };
  }

  if (contentAspect > boxAspect) {
    const w = Math.min(content.w, Math.max(1, Math.round(content.h * boxAspect)));
    return {
      source: { x: Math.floor((content.w - w) / 2), y: 0, w, h: content.h },
      display: { ...box },
      filled: true,
    };
  }
  const h = Math.min(content.h, Math.max(1, Math.round(content.w / boxAspect)));
  return {
    source: { x: 0, y: Math.floor((content.h - h) / 2), w: content.w, h },
    display: { ...box },
    filled: true,
  };
}

/** 是否使用双页：auto 时横屏且足够宽才用双页。 */
export function useDouble(mode: "auto" | "single" | "double", viewport: Size): boolean {
  if (mode === "single") return false;
  if (mode === "double") return viewport.w >= 320;
  return viewport.w > viewport.h * 1.05 && viewport.w >= 700;
}

export interface Loc {
  chapter: number;
  page: number;
}

/** 一个“视图”：双页时左右两页（可能有一侧为空），单页时只有 left。 */
export interface Spread {
  left: Loc | null;
  right: Loc | null;
}

/**
 * 计算包含某页的视图。
 * coverAlone：双页时第 0 页单独放在右侧（像实体书封面），之后 (1,2)(3,4)… 成对。
 */
export function spreadFor(loc: Loc, pages: number, double: boolean, coverAlone: boolean): Spread {
  const p = Math.max(0, Math.min(loc.page, pages - 1));
  const at = (page: number): Loc | null => (page >= 0 && page < pages ? { chapter: loc.chapter, page } : null);
  if (!double) return { left: at(p), right: null };
  if (coverAlone) {
    if (p === 0) return { left: null, right: at(0) };
    const start = p - ((p - 1) % 2);
    return { left: at(start), right: at(start + 1) };
  }
  const start = p - (p % 2);
  return { left: at(start), right: at(start + 1) };
}

export function spreadPages(s: Spread): Loc[] {
  return [s.left, s.right].filter((x): x is Loc => !!x);
}

export function sameSpread(a: Spread | null, b: Spread | null): boolean {
  const k = (s: Spread | null) => (s ? spreadPages(s).map((l) => `${l.chapter}:${l.page}`).join(",") : "");
  return k(a) === k(b);
}

/** 下一视图的起始位置；返回 null 表示已到书末。 */
export function nextLoc(s: Spread, pagesIn: (chapter: number) => number, chapters: number): Loc | null {
  const ps = spreadPages(s);
  const last = ps[ps.length - 1];
  if (!last) return null;
  if (last.page + 1 < pagesIn(last.chapter)) return { chapter: last.chapter, page: last.page + 1 };
  if (last.chapter + 1 < chapters) return { chapter: last.chapter + 1, page: 0 };
  return null;
}

/** 上一视图中的某一页；page = -1 表示“上一章最后一页”（调用方需先知道该章页数）。 */
export function prevLoc(s: Spread): Loc | null {
  const first = spreadPages(s)[0];
  if (!first) return null;
  if (first.page > 0) return { chapter: first.chapter, page: first.page - 1 };
  if (first.chapter > 0) return { chapter: first.chapter - 1, page: -1 };
  return null;
}

/** 全书进度：固定版式按页；EPUB 按章节加章节内比例估算。 */
export function percentOf(loc: Loc, pagesInChapter: number, chapters: number, fixed: boolean): number {
  if (fixed) return pagesInChapter <= 1 ? 1 : Math.min(1, (loc.page + 1) / pagesInChapter);
  if (chapters <= 0) return 0;
  const inner = pagesInChapter <= 1 ? 1 : (loc.page + 1) / pagesInChapter;
  return Math.min(1, (loc.chapter + inner) / chapters);
}

export function clampCrop(c: CropBox): CropBox {
  const f = (v: number) => (Number.isFinite(v) ? Math.min(0.45, Math.max(0, v)) : 0);
  return { top: f(c.top), bottom: f(c.bottom), left: f(c.left), right: f(c.right) };
}

/**
 * 自动去白边：根据页面像素（RGBA）找出与页边底色明显不同的内容区域，
 * 返回四边裁剪比例（留 1.5% 余量）。没有找到内容时返回全 0。
 */
export function detectMargins(data: Uint8ClampedArray, w: number, h: number, threshold = 38): CropBox {
  const px = (x: number, y: number) => {
    const i = (y * w + x) * 4;
    return [data[i], data[i + 1], data[i + 2]];
  };
  // 以四个角的平均色作为底色
  const corners = [px(0, 0), px(w - 1, 0), px(0, h - 1), px(w - 1, h - 1)];
  const base = [0, 1, 2].map((k) => corners.reduce((s, c) => s + c[k], 0) / 4);
  const isInk = (x: number, y: number) => {
    const c = px(x, y);
    return Math.abs(c[0] - base[0]) + Math.abs(c[1] - base[1]) + Math.abs(c[2] - base[2]) > threshold;
  };
  // 一行/一列中至少有 0.4% 的像素是内容才算（忽略零星噪点）
  const rowHas = (y: number) => {
    let n = 0;
    for (let x = 0; x < w; x++) if (isInk(x, y)) n++;
    return n > Math.max(1, w * 0.004);
  };
  const colHas = (x: number, y0: number, y1: number) => {
    let n = 0;
    for (let y = y0; y <= y1; y++) if (isInk(x, y)) n++;
    return n > Math.max(1, (y1 - y0) * 0.004);
  };
  let top = 0;
  while (top < h && !rowHas(top)) top++;
  if (top >= h) return { top: 0, bottom: 0, left: 0, right: 0 };
  let bottom = h - 1;
  while (bottom > top && !rowHas(bottom)) bottom--;
  let left = 0;
  while (left < w && !colHas(left, top, bottom)) left++;
  let right = w - 1;
  while (right > left && !colHas(right, top, bottom)) right--;
  const pad = 0.015;
  return clampCrop({
    top: top / h - pad,
    bottom: (h - 1 - bottom) / h - pad,
    left: left / w - pad,
    right: (w - 1 - right) / w - pad,
  });
}

/** 翻页动画进度 → 角度（度）。 */
export function easeOutCubic(t: number): number {
  const x = Math.min(1, Math.max(0, t));
  return 1 - (1 - x) ** 3;
}
