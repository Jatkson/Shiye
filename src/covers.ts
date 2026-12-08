import { api, errorText } from "./api";
import { openPdf, renderPdfPage } from "./reader/pdf";
import { store } from "./store";
import { toast } from "./ui";
import type { Book } from "./types";

const COVER_W = 360;
const COVER_MAX_H = 1200;
const urls = new Map<string, Promise<string>>();

/** 封面文件 → blob 地址（缓存） */
export function coverUrl(name: string): Promise<string> {
  let p = urls.get(name);
  if (!p) {
    p = api.readCover(name).then((buf) => URL.createObjectURL(new Blob([buf], { type: "image/jpeg" })));
    p.catch(() => urls.delete(name));
    urls.set(name, p);
  }
  return p;
}

function toJpeg(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => {
        if (!b) return reject(new Error("封面编码失败"));
        b.arrayBuffer().then((ab) => resolve(new Uint8Array(ab)), reject);
      },
      "image/jpeg",
      0.84,
    );
  });
}

function scaled(src: CanvasImageSource, w: number, h: number): HTMLCanvasElement {
  const s = COVER_W / w;
  const c = document.createElement("canvas");
  c.width = COVER_W;
  c.height = Math.min(COVER_MAX_H, Math.max(1, Math.round(h * s)));
  const ctx = c.getContext("2d");
  if (ctx) {
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.imageSmoothingQuality = "high";
    // 超高的图片取上部
    const srcH = Math.min(h, c.height / s);
    ctx.drawImage(src, 0, 0, w, srcH, 0, 0, c.width, c.height);
  }
  return c;
}

const PALETTE = ["#2F5D7C", "#4A3A2E", "#3E5246", "#5B4A6B", "#6B3E3E", "#2E4A5A", "#55606B"];

/** 没有封面图时生成的文字封面 */
export function typographicCover(title: string, author: string): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = COVER_W;
  c.height = 500;
  const ctx = c.getContext("2d")!;
  let hash = 0;
  for (const ch of title) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  ctx.fillStyle = PALETTE[hash % PALETTE.length];
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.fillStyle = "rgba(255,255,255,0.08)";
  ctx.fillRect(0, 0, 22, c.height);
  ctx.fillStyle = "rgba(240,236,226,0.92)";
  ctx.fillRect(48, 110, c.width - 96, 2);
  ctx.font = '600 34px "Noto Serif SC","Noto Serif CJK SC","Source Han Serif SC","Songti SC",serif';
  ctx.textBaseline = "top";
  const chars = Array.from(title);
  const lines: string[] = [];
  let line = "";
  for (const ch of chars) {
    if (ctx.measureText(line + ch).width > c.width - 96) {
      lines.push(line);
      line = ch;
    } else line += ch;
    if (lines.length >= 5) break;
  }
  if (line && lines.length < 5) lines.push(line);
  lines.forEach((l, i) => ctx.fillText(l, 48, 136 + i * 48));
  if (author) {
    ctx.font = '400 20px "PingFang SC","HarmonyOS Sans SC","Microsoft YaHei",system-ui,sans-serif';
    ctx.fillStyle = "rgba(240,236,226,0.7)";
    ctx.fillText(author.slice(0, 18), 48, c.height - 70);
  }
  return c;
}

async function makeCover(book: Book): Promise<HTMLCanvasElement> {
  if (book.kind === "pdf") {
    const doc = await openPdf(await api.readBookFile(book.id));
    try {
      const page = await doc.getPage(1);
      const vp = page.getViewport({ scale: 1 });
      const canvas = await renderPdfPage(doc, 0, (COVER_W / vp.width) * 1.5);
      if (book.pages !== doc.numPages) {
        store.patchBook(book.id, { pages: doc.numPages });
        api.setBookPages(book.id, doc.numPages).catch(() => undefined);
      }
      return scaled(canvas, canvas.width, canvas.height);
    } finally {
      doc.destroy().catch(() => undefined);
    }
  }
  try {
    const buf = await api.coverSource(book.id);
    const bmp = await createImageBitmap(new Blob([buf]));
    const c = scaled(bmp, bmp.width, bmp.height);
    bmp.close();
    return c;
  } catch {
    return typographicCover(book.title, book.author);
  }
}

let queue: Promise<void> = Promise.resolve();
const queued = new Set<string>();
let failureShown = false;

/** 为没有封面的书依次生成封面并保存到应用目录（重启后不丢失） */
export function ensureCovers(books: Book[]) {
  for (const b of books) {
    if (b.cover || queued.has(b.id)) continue;
    queued.add(b.id);
    queue = queue.then(async () => {
      try {
        const current = store.book(b.id);
        if (!current || current.cover) return;
        let canvas: HTMLCanvasElement;
        try {
          canvas = await makeCover(current);
        } catch {
          canvas = typographicCover(current.title, current.author);
        }
        const name = await api.saveCover(current.id, await toJpeg(canvas));
        store.patchBook(current.id, { cover: name });
      } catch (e) {
        if (!failureShown) {
          failureShown = true;
          toast(`封面生成或保存失败：${errorText(e)}`, "error", 6000);
        }
      } finally {
        queued.delete(b.id);
      }
    });
  }
}

/** 重新生成某本书的封面 */
export function regenerateCover(book: Book) {
  store.patchBook(book.id, { cover: null });
  ensureCovers([{ ...book, cover: null }]);
}
