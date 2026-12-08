import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import type { PDFDocumentProxy } from "pdfjs-dist/types/src/display/api";
import { api } from "../api";
import type { Size } from "./layout";
import { FixedSource, type Raster } from "./fixed";
import type { TocEntry } from "./source";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

/** 单个画布最多约 1600 万像素，避免移动端显存不足 */
const MAX_PIXELS = 16_000_000;

export async function openPdf(data: ArrayBuffer): Promise<PDFDocumentProxy> {
  const base = new URL("./pdfjs/", document.baseURI).href;
  const task = pdfjs.getDocument({
    data: new Uint8Array(data),
    cMapUrl: `${base}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${base}standard_fonts/`,
    isEvalSupported: false,
    useSystemFonts: true,
  });
  try {
    return await task.promise;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/password/i.test(msg)) throw new Error("这份 PDF 有密码保护，暂不支持打开");
    throw new Error(`PDF 无法打开：${msg}`);
  }
}

/** 渲染 PDF 某页到画布（原版面完整渲染：文字、矢量、图片、注释外观） */
export async function renderPdfPage(doc: PDFDocumentProxy, index: number, scale: number): Promise<HTMLCanvasElement> {
  const page = await doc.getPage(index + 1);
  const base = page.getViewport({ scale: 1 });
  let s = scale;
  if (base.width * base.height * s * s > MAX_PIXELS) s = Math.sqrt(MAX_PIXELS / (base.width * base.height));
  const vp = page.getViewport({ scale: s });
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.floor(vp.width));
  canvas.height = Math.max(1, Math.floor(vp.height));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("无法创建画布");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport: vp, annotationMode: pdfjs.AnnotationMode.ENABLE }).promise;
  page.cleanup();
  return canvas;
}

export class PdfSource extends FixedSource {
  private doc: PDFDocumentProxy | null = null;
  private sizes = new Map<number, Size>();

  constructor(private bookId: string) {
    super();
  }

  async open(): Promise<number> {
    const data = await api.readBookFile(this.bookId);
    this.doc = await openPdf(data);
    this.count = this.doc.numPages;
    return this.count;
  }

  protected async pageSize(index: number): Promise<Size> {
    const known = this.sizes.get(index);
    if (known) return known;
    if (!this.doc) throw new Error("PDF 尚未打开");
    const page = await this.doc.getPage(index + 1);
    const vp = page.getViewport({ scale: 1 });
    const s = { w: vp.width, h: vp.height };
    this.sizes.set(index, s);
    return s;
  }

  protected async raster(index: number, target: Size): Promise<Raster> {
    if (!this.doc) throw new Error("PDF 尚未打开");
    const size = await this.pageSize(index);
    const canvas = await renderPdfPage(this.doc, index, target.w / size.w);
    return {
      image: canvas,
      w: canvas.width,
      h: canvas.height,
      release: () => {
        canvas.width = 0;
        canvas.height = 0;
      },
    };
  }

  async toc(): Promise<TocEntry[]> {
    const doc = this.doc;
    if (!doc) return [];
    const outline = await doc.getOutline().catch(() => null);
    if (!outline) return [];
    const out: TocEntry[] = [];
    type Node = { title: string; dest: unknown; items: Node[] };
    const walk = async (items: Node[], level: number) => {
      for (const it of items) {
        if (out.length > 2000) return;
        try {
          let dest = it.dest;
          if (typeof dest === "string") dest = await doc.getDestination(dest);
          if (Array.isArray(dest) && dest[0]) {
            const ref = dest[0];
            const index = typeof ref === "number" ? ref : await doc.getPageIndex(ref);
            out.push({ label: it.title, loc: { chapter: 0, page: index }, level });
          }
        } catch {
          // 目标无效的目录项直接跳过
        }
        if (it.items?.length) await walk(it.items, level + 1);
      }
    };
    await walk(outline as unknown as Node[], 1);
    return out;
  }

  destroy(): void {
    super.destroy();
    this.doc?.destroy().catch(() => undefined);
    this.doc = null;
  }
}
