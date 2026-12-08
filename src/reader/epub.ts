import { api } from "../api";
import type { EpubInfo } from "../types";
import type { Loc } from "./layout";
import { Lru, type LayoutOptions, type PageSource, type TocEntry } from "./source";

const DROP = "script,style,link,iframe,object,embed,form,input,button,textarea,select,meta,base,frame,frameset,noscript,canvas,video,audio,source,track,template";

function dirOf(p: string) {
  const i = p.lastIndexOf("/");
  return i < 0 ? "" : p.slice(0, i);
}

/** 解析 EPUB 内的相对路径（与 Rust 端 resolve 一致） */
export function resolvePath(baseDir: string, href: string): string {
  const clean = decodeURIComponentSafe(href.split("#")[0]);
  const parts = clean.startsWith("/") ? [] : baseDir.split("/").filter(Boolean);
  for (const seg of clean.split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") parts.pop();
    else parts.push(seg);
  }
  return parts.join("/");
}

function decodeURIComponentSafe(s: string) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

interface Chapter {
  flow: HTMLElement;
  pages: number;
}

/** EPUB：章节 XHTML 经过清理后用 CSS 多栏分页显示 */
export class EpubSource implements PageSource {
  readonly fixed = false;
  chapters = 0;
  info!: EpubInfo;
  onLink?: (loc: Loc) => void;
  private opts: LayoutOptions | null = null;
  private gen = 0;
  private html = new Lru<string>(12);
  private laid = new Lru<Chapter>(6, (c) => c.flow.remove());
  private pending = new Map<string, Promise<Chapter>>();
  private urls = new Map<string, Promise<string>>();
  private host: HTMLElement;

  constructor(private bookId: string) {
    this.host = document.createElement("div");
    this.host.className = "epub-measure";
    this.host.setAttribute("aria-hidden", "true");
    document.body.append(this.host);
  }

  async open(): Promise<number> {
    this.info = await api.epubInfo(this.bookId);
    this.chapters = this.info.spine.length;
    return this.chapters;
  }

  get gap() {
    return 48;
  }

  private inner() {
    const o = this.opts!;
    const padX = Math.max(18, Math.min(56, o.slot.w * 0.07));
    const padY = Math.max(24, Math.min(56, o.slot.h * 0.05));
    return { w: Math.max(120, Math.floor(o.slot.w - padX * 2)), h: Math.max(160, Math.floor(o.slot.h - padY * 2)), padX, padY };
  }

  setLayout(o: LayoutOptions): boolean {
    const prev = this.opts;
    const changed =
      !prev ||
      Math.round(prev.slot.w) !== Math.round(o.slot.w) ||
      Math.round(prev.slot.h) !== Math.round(o.slot.h) ||
      prev.fontSize !== o.fontSize ||
      prev.lineHeight !== o.lineHeight;
    this.opts = o;
    if (changed) {
      this.gen++;
      this.laid.clear();
      this.pending.clear();
      const { w, h } = this.inner();
      this.host.style.setProperty("--epub-w", `${w}px`);
      this.host.style.setProperty("--epub-h", `${h}px`);
      this.host.style.setProperty("--epub-gap", `${this.gap}px`);
      this.host.style.setProperty("--epub-font", `${o.fontSize}px`);
      this.host.style.setProperty("--epub-lh", `${o.lineHeight / 100}`);
    }
    return changed;
  }

  pagesIn(chapter: number): number {
    return this.laid.get(String(chapter))?.pages ?? 0;
  }

  async ensureChapter(chapter: number): Promise<number> {
    return (await this.layoutChapter(chapter)).pages;
  }

  private resourceUrl(path: string): Promise<string> {
    let p = this.urls.get(path);
    if (!p) {
      p = api.epubResource(this.bookId, path).then((buf) => URL.createObjectURL(new Blob([buf], { type: mimeOf(path) })));
      p.catch(() => this.urls.delete(path));
      this.urls.set(path, p);
    }
    return p;
  }

  private async chapterHtml(chapter: number): Promise<string> {
    const key = String(chapter);
    const hit = this.html.get(key);
    if (hit !== undefined) return hit;
    const path = this.info.spine[chapter];
    const buf = await api.epubResource(this.bookId, path);
    const text = new TextDecoder("utf-8").decode(buf);
    const article = await this.sanitize(text, dirOf(path));
    const html = article.innerHTML;
    this.html.set(key, html);
    return html;
  }

  /** 清理章节内容：去掉脚本、表单、外部样式与事件属性，图片换成本地 blob 地址 */
  private async sanitize(text: string, base: string): Promise<HTMLElement> {
    let doc = new DOMParser().parseFromString(text, "application/xhtml+xml");
    if (doc.getElementsByTagName("parsererror").length) doc = new DOMParser().parseFromString(text, "text/html");
    const body = doc.body ?? doc.getElementsByTagName("body")[0] ?? doc.documentElement;
    const article = document.createElement("article");
    for (const n of Array.from(body.childNodes)) article.append(document.importNode(n, true));
    article.querySelectorAll(DROP).forEach((e) => e.remove());
    const jobs: Promise<void>[] = [];
    for (const el of Array.from(article.querySelectorAll("*"))) {
      for (const a of Array.from(el.attributes)) {
        const n = a.name.toLowerCase();
        if (n.startsWith("on") || n === "style" || n === "srcset" || n === "formaction") el.removeAttribute(a.name);
      }
      const tag = el.tagName.toLowerCase();
      if (tag === "img") {
        const src = el.getAttribute("src");
        el.removeAttribute("src");
        el.setAttribute("loading", "eager");
        el.setAttribute("alt", el.getAttribute("alt") ?? "");
        if (src && !/^[a-z]+:/i.test(src)) {
          jobs.push(this.resourceUrl(resolvePath(base, src)).then((u) => el.setAttribute("src", u)).catch(() => el.remove()));
        }
      } else if (tag === "image") {
        const href = el.getAttribute("href") ?? el.getAttributeNS("http://www.w3.org/1999/xlink", "href");
        el.removeAttribute("href");
        el.removeAttributeNS("http://www.w3.org/1999/xlink", "href");
        if (href && !/^[a-z]+:/i.test(href)) {
          jobs.push(this.resourceUrl(resolvePath(base, href)).then((u) => el.setAttribute("href", u)).catch(() => el.remove()));
        }
      } else if (tag === "a") {
        const href = el.getAttribute("href") ?? "";
        el.removeAttribute("href");
        el.removeAttribute("target");
        if (href && !/^[a-z]+:/i.test(href) && !href.startsWith("#")) {
          el.setAttribute("data-epub-link", resolvePath(base, href));
          el.setAttribute("role", "link");
        } else if (/^https?:/i.test(href)) {
          el.setAttribute("data-external", href);
        }
      }
    }
    await Promise.all(jobs);
    return article;
  }

  private layoutChapter(chapter: number): Promise<Chapter> {
    const key = String(chapter);
    const hit = this.laid.get(key);
    if (hit) return Promise.resolve(hit);
    const pend = this.pending.get(key);
    if (pend) return pend;
    const gen = this.gen;
    const p = (async () => {
      const html = await this.chapterHtml(chapter);
      const flow = document.createElement("div");
      flow.className = "epub-flow";
      flow.innerHTML = html;
      this.host.append(flow);
      await Promise.all(
        Array.from(flow.querySelectorAll("img")).map((img) =>
          img.complete ? undefined : Promise.race([img.decode().catch(() => undefined), new Promise((r) => setTimeout(r, 1500))]),
        ),
      );
      const { w } = this.inner();
      const pages = Math.max(1, Math.round((flow.scrollWidth + this.gap) / (w + this.gap)));
      const ch = { flow, pages };
      if (gen === this.gen) this.laid.set(key, ch);
      else flow.remove();
      return ch;
    })();
    this.pending.set(key, p);
    p.finally(() => {
      if (this.pending.get(key) === p) this.pending.delete(key);
    }).catch(() => undefined);
    return p;
  }

  async paint(loc: Loc, el: HTMLElement): Promise<void> {
    const ch = await this.layoutChapter(loc.chapter);
    const { w, h, padX, padY } = this.inner();
    const page = Math.max(0, Math.min(loc.page, ch.pages - 1));
    const viewport = document.createElement("div");
    viewport.className = "epub-viewport";
    viewport.style.cssText = `width:${w}px;height:${h}px;margin:${padY}px ${padX}px;--epub-w:${w}px;--epub-h:${h}px;--epub-gap:${this.gap}px;--epub-font:${this.opts!.fontSize}px;--epub-lh:${this.opts!.lineHeight / 100}`;
    const flow = ch.flow.cloneNode(true) as HTMLElement;
    flow.style.transform = `translateX(${-page * (w + this.gap)}px)`;
    viewport.append(flow);
    const pageEl = document.createElement("div");
    pageEl.className = "epub-page";
    pageEl.style.width = `${this.opts!.slot.w}px`;
    pageEl.style.height = `${this.opts!.slot.h}px`;
    pageEl.append(viewport);
    pageEl.addEventListener("click", (e) => {
      const a = (e.target as HTMLElement).closest("[data-epub-link]");
      if (!a) return;
      const target = a.getAttribute("data-epub-link") ?? "";
      const idx = this.info.spine.indexOf(target);
      if (idx >= 0) {
        e.stopPropagation();
        this.onLink?.({ chapter: idx, page: 0 });
      }
    });
    el.replaceChildren(pageEl);
  }

  prefetch(loc: Loc): void {
    if (loc.chapter >= 0 && loc.chapter < this.chapters) this.layoutChapter(loc.chapter).catch(() => undefined);
  }

  async thumbnail(): Promise<HTMLCanvasElement | null> {
    return null;
  }

  async toc(): Promise<TocEntry[]> {
    const out: TocEntry[] = [];
    for (const t of this.info.toc) {
      const idx = this.info.spine.indexOf(t.path);
      if (idx >= 0) out.push({ label: t.label, loc: { chapter: idx, page: 0 }, level: t.level });
    }
    if (out.length === 0) {
      this.info.spine.forEach((_, i) => out.push({ label: `第 ${i + 1} 部分`, loc: { chapter: i, page: 0 }, level: 1 }));
    }
    return out;
  }

  /** 章节标题（目录中最后一个不晚于该章的条目） */
  chapterTitle(chapter: number): string {
    let label = "";
    for (const t of this.info.toc) {
      const idx = this.info.spine.indexOf(t.path);
      if (idx >= 0 && idx <= chapter) label = t.label;
    }
    return label;
  }

  destroy(): void {
    this.gen++;
    this.laid.clear();
    this.host.remove();
    for (const p of this.urls.values()) p.then((u) => URL.revokeObjectURL(u)).catch(() => undefined);
    this.urls.clear();
  }
}

function mimeOf(path: string): string {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  return (
    { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml", bmp: "image/bmp" } as Record<string, string>
  )[ext] ?? "application/octet-stream";
}
