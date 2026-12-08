import { api } from "../api";
import type { Size } from "./layout";
import { FixedSource, type Raster } from "./fixed";
import { Lru } from "./source";

/** 漫画包 / 图片文件夹（扫描书、画册） */
export class ImageSource extends FixedSource {
  private sizes = new Map<number, Size>();
  private blobs = new Lru<Blob>(6);

  constructor(private bookId: string) {
    super();
  }

  async open(): Promise<number> {
    this.count = await api.imagePageCount(this.bookId);
    return this.count;
  }

  private async blob(index: number): Promise<Blob> {
    const key = String(index);
    const hit = this.blobs.get(key);
    if (hit) return hit;
    const buf = await api.imagePage(this.bookId, index);
    const b = new Blob([buf]);
    this.blobs.set(key, b);
    return b;
  }

  private async bitmap(index: number): Promise<ImageBitmap> {
    const b = await this.blob(index);
    try {
      return await createImageBitmap(b);
    } catch {
      throw new Error(`第 ${index + 1} 页图片无法解码`);
    }
  }

  protected async pageSize(index: number): Promise<Size> {
    const known = this.sizes.get(index);
    if (known) return known;
    const bmp = await this.bitmap(index);
    const s = { w: bmp.width, h: bmp.height };
    bmp.close();
    this.sizes.set(index, s);
    return s;
  }

  protected async raster(index: number): Promise<Raster> {
    const bmp = await this.bitmap(index);
    this.sizes.set(index, { w: bmp.width, h: bmp.height });
    return { image: bmp, w: bmp.width, h: bmp.height, release: () => bmp.close() };
  }
}
