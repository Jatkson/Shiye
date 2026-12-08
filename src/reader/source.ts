import type { CropBox, Loc, Size } from "./layout";

export type Side = "left" | "right" | "single";

export interface TocEntry {
  label: string;
  loc: Loc;
  level: number;
}

export interface LayoutOptions {
  /** 单页区域大小（CSS 像素） */
  slot: Size;
  crop: CropBox;
  fontSize: number;
  lineHeight: number;
  ink: string;
}

/** 阅读器的页面来源：PDF、图片书、EPUB 各自实现。 */
export interface PageSource {
  /** 固定版式（PDF/图片）为 true；EPUB 为 false */
  readonly fixed: boolean;
  readonly chapters: number;
  /** 某章已知页数（未分页的章返回 0） */
  pagesIn(chapter: number): number;
  /** 确保某章已分页，返回页数 */
  ensureChapter(chapter: number): Promise<number>;
  /** 设置版面；返回 true 表示缓存已失效 */
  setLayout(opts: LayoutOptions): boolean;
  /** 固定版式书可以请求更高分辨率，用于临时放大查看 */
  setRenderScale?(scale: number): boolean;
  /** 把一页画进元素（会清空元素原有内容） */
  paint(loc: Loc, el: HTMLElement): Promise<void>;
  prefetch(loc: Loc): void;
  /** 低分辨率整页图像（用于自动去白边）；EPUB 返回 null */
  thumbnail(loc: Loc, maxSide: number): Promise<HTMLCanvasElement | null>;
  toc(): Promise<TocEntry[]>;
  /** 页面内链接跳转（EPUB） */
  onLink?: (loc: Loc) => void;
  destroy(): void;
}

/** 简单 LRU 缓存 */
export class Lru<V> {
  private map = new Map<string, V>();
  constructor(
    private limit: number,
    private onEvict?: (v: V) => void,
  ) {}
  get(k: string): V | undefined {
    const v = this.map.get(k);
    if (v !== undefined) {
      this.map.delete(k);
      this.map.set(k, v);
    }
    return v;
  }
  set(k: string, v: V) {
    this.map.delete(k);
    this.map.set(k, v);
    while (this.map.size > this.limit) {
      const first = this.map.keys().next().value as string;
      const ev = this.map.get(first);
      this.map.delete(first);
      if (ev !== undefined) this.onEvict?.(ev);
    }
  }
  clear() {
    if (this.onEvict) for (const v of this.map.values()) this.onEvict(v);
    this.map.clear();
  }
}
