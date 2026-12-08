import { cropRect, fitCroppedPage, type CropBox, type Loc, type Size } from "./layout";
import { Lru, type LayoutOptions, type PageSource, type TocEntry } from "./source";

/** 一页完整图像（未裁剪） */
export interface Raster {
  image: CanvasImageSource;
  w: number;
  h: number;
  release?: () => void;
}

const dpr = () => Math.min(3, Math.max(1, window.devicePixelRatio || 1));
const MAX_CANVAS_PIXELS = 16_000_000;

/** 固定版式书（PDF / 图片）的公共部分：按当前版面和裁剪生成显示画布，并做缓存和预取。 */
export abstract class FixedSource implements PageSource {
  readonly fixed = true;
  readonly chapters = 1;
  protected count = 0;
  protected slot: Size = { w: 0, h: 0 };
  protected crop: CropBox = { top: 0, bottom: 0, left: 0, right: 0 };
  private renderScale = 1;
  private gen = 0;
  private cache = new Lru<HTMLCanvasElement>(8, (c) => {
    c.width = 0;
    c.height = 0;
  });
  private pending = new Map<string, Promise<HTMLCanvasElement>>();

  pagesIn(): number {
    return this.count;
  }
  async ensureChapter(): Promise<number> {
    return this.count;
  }

  setLayout(o: LayoutOptions): boolean {
    const changed =
      Math.round(o.slot.w) !== Math.round(this.slot.w) ||
      Math.round(o.slot.h) !== Math.round(this.slot.h) ||
      JSON.stringify(o.crop) !== JSON.stringify(this.crop);
    if (changed) {
      this.slot = { w: Math.round(o.slot.w), h: Math.round(o.slot.h) };
      this.crop = { ...o.crop };
      this.gen++;
      this.cache.clear();
      this.pending.clear();
    }
    return changed;
  }

  setRenderScale(scale: number): boolean {
    const next = Math.min(2, Math.max(1, Number.isFinite(scale) ? scale : 1));
    if (Math.abs(next - this.renderScale) < 0.01) return false;
    this.renderScale = next;
    this.gen++;
    this.cache.clear();
    this.pending.clear();
    return true;
  }

  /** 页面原始尺寸 */
  protected abstract pageSize(index: number): Promise<Size>;
  /** 生成整页图像；target 为希望的整页像素尺寸（用于决定渲染精度） */
  protected abstract raster(index: number, target: Size): Promise<Raster>;

  private async display(index: number): Promise<HTMLCanvasElement> {
    const key = `${index}`;
    const hit = this.cache.get(key);
    if (hit) return hit;
    const pend = this.pending.get(key);
    if (pend) return pend;
    const gen = this.gen;
    const p = (async () => {
      const size = await this.pageSize(index);
      const cropped = cropRect(size, this.crop);
      const fitted = fitCroppedPage(cropped, this.slot);
      const fit = fitted.display;
      const r = dpr();
      const wantedW = Math.max(1, fit.w * r * this.renderScale);
      const wantedH = Math.max(1, fit.h * r * this.renderScale);
      const pixelCap = Math.min(1, Math.sqrt(MAX_CANVAS_PIXELS / (wantedW * wantedH)));
      const outW = Math.max(1, Math.round(wantedW * pixelCap));
      const outH = Math.max(1, Math.round(wantedH * pixelCap));
      const scale = outW / fitted.source.w;
      const raster = await this.raster(index, { w: size.w * scale, h: size.h * scale });
      const canvas = document.createElement("canvas");
      canvas.width = outW;
      canvas.height = outH;
      canvas.dataset.cssW = String(fit.w);
      canvas.dataset.cssH = String(fit.h);
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.imageSmoothingQuality = "high";
        const base = cropRect({ w: raster.w, h: raster.h }, this.crop);
        const source = {
          x: base.x + (fitted.source.x * base.w) / cropped.w,
          y: base.y + (fitted.source.y * base.h) / cropped.h,
          w: (fitted.source.w * base.w) / cropped.w,
          h: (fitted.source.h * base.h) / cropped.h,
        };
        ctx.drawImage(raster.image, source.x, source.y, source.w, source.h, 0, 0, canvas.width, canvas.height);
      }
      raster.release?.();
      if (gen === this.gen) this.cache.set(key, canvas);
      return canvas;
    })();
    this.pending.set(key, p);
    try {
      return await p;
    } finally {
      if (this.pending.get(key) === p) this.pending.delete(key);
    }
  }

  async paint(loc: Loc, el: HTMLElement): Promise<void> {
    const src = await this.display(loc.page);
    const c = document.createElement("canvas");
    c.width = src.width;
    c.height = src.height;
    c.className = "page-canvas";
    c.style.width = `${src.dataset.cssW}px`;
    c.style.height = `${src.dataset.cssH}px`;
    c.getContext("2d")?.drawImage(src, 0, 0);
    el.replaceChildren(c);
  }

  prefetch(loc: Loc): void {
    if (loc.page >= 0 && loc.page < this.count) this.display(loc.page).catch(() => undefined);
  }

  async thumbnail(loc: Loc, maxSide: number): Promise<HTMLCanvasElement | null> {
    const size = await this.pageSize(loc.page);
    const s = maxSide / Math.max(size.w, size.h);
    const raster = await this.raster(loc.page, { w: size.w * s, h: size.h * s });
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(size.w * s));
    c.height = Math.max(1, Math.round(size.h * s));
    c.getContext("2d")?.drawImage(raster.image, 0, 0, c.width, c.height);
    raster.release?.();
    return c;
  }

  async toc(): Promise<TocEntry[]> {
    return [];
  }

  destroy(): void {
    this.gen++;
    this.cache.clear();
    this.pending.clear();
  }
}
