import { api, errorText } from "../api";
import { applyBackground, READING_PRESETS, resolveBackground } from "../backgrounds";
import { Turn } from "../reader/flip";
import { EpubSource } from "../reader/epub";
import { ImageSource } from "../reader/images";
import {
  detectMargins,
  nextLoc,
  percentOf,
  prevLoc,
  spreadFor,
  spreadPages,
  useDouble,
  type CropBox,
  type Loc,
  type Spread,
} from "../reader/layout";
import { PdfSource } from "../reader/pdf";
import type { PageSource, TocEntry } from "../reader/source";
import { clampPan, scaleAroundFocal, ZOOM_MIN } from "../reader/zoom";
import { store } from "../store";
import type { Book, Bookmark, Position, ReadingSettings } from "../types";
import { backgroundPicker } from "./bgpicker";
import { confirmDialog, h, icon, iconButton, segmented, sheet, toast, toggle } from "../ui";

type Side = "left" | "right" | "single";

interface ReaderZoom {
  scale: number;
  x: number;
  y: number;
}

export function readerView(root: HTMLElement, bookId: string, goBack: () => void): () => void {
  const found = store.book(bookId);
  if (!found) {
    root.replaceChildren(
      h("div", { class: "reader-error" }, h("p", {}, "书架上找不到这本书。"), h("button", { class: "btn primary", onclick: goBack }, "回到书架")),
    );
    return () => undefined;
  }
  const book: Book = found;
  let rs: ReadingSettings = store.readingFor(book);
  let source: PageSource | null = null;
  let spread: Spread | null = null;
  let double = false;
  let slotW = 0;
  let slotH = 0;
  let disposed = false;
  let active: Turn | null = null;
  let chain: Promise<void> = Promise.resolve();
  let queued = 0;
  let lastTurnAt = 0;
  let tocCache: TocEntry[] | null = null;
  const activePointers = new Map<number, { x: number; y: number }>();

  // ---------- DOM ----------
  const slotLeft = h("div", { class: "slot slot-left" });
  const slotRight = h("div", { class: "slot slot-right" });
  const spine = h("div", { class: "spine-shadow" });
  const bookEl = h("div", { class: "book" }, slotLeft, slotRight, spine);
  const bookZoom = h("div", { class: "book-zoom" }, bookEl);
  const zoomBadge = h("span", { class: "zoom-badge", hidden: true }, "100%");
  const stage = h(
    "div",
    { class: "stage", tabindex: 0, "aria-label": "阅读区域：点左右两侧翻页，点中间显示菜单，双指放大页面" },
    bookZoom,
    zoomBadge,
  );
  const loading = h("div", { class: "reader-loading" }, h("div", { class: "spinner" }), h("span", {}, "正在打开…"));

  const titleEl = h("div", { class: "reader-title" }, book.title);
  const bookmarkBtn = iconButton("bookmark", "添加书签", () => toggleBookmark(), "bm-btn");
  const top = h(
    "header",
    { class: "reader-bar reader-top" },
    iconButton("back", "返回书架", () => goBack()),
    titleEl,
    bookmarkBtn,
    iconButton("list", "目录与书签", () => openToc()),
    iconButton("settings", "阅读设置", () => openSettings()),
  );
  const slider = h("input", { type: "range", class: "page-slider", min: 0, max: 0, value: 0, "aria-label": "跳转页码" }) as HTMLInputElement;
  const pageLabel = h("span", { class: "page-label" });
  const modeBtn = iconButton("double", "切换单页/双页", () => cycleDisplay());
  const cropBtn = iconButton("crop", "裁剪页边", () => openCrop());
  const bottom = h(
    "footer",
    { class: "reader-bar reader-bottom" },
    h("div", { class: "slider-row" }, slider),
    h("div", { class: "bottom-row" }, pageLabel, h("div", { class: "bottom-actions" }, modeBtn, cropBtn)),
  );
  const clockEl = h("span", { class: "hud-time" }, "");
  const batteryText = h("span", {}, "");
  const batteryEl = h("span", { class: "hud-batt" }, icon("battery", 15), batteryText);
  const progressEl = h("span", { class: "hud-progress" }, "0%");
  const hud = h(
    "div",
    { class: "reader-hud", "aria-hidden": "true" },
    progressEl,
    h("span", { class: "hud-meta" }, batteryEl, clockEl),
  );
  const reader = h("div", { class: "reader bars-hidden" }, stage, top, bottom, hud, loading);
  root.replaceChildren(reader);
  api.setImmersive(true).catch(() => undefined);

  const pad2 = (n: number) => String(n).padStart(2, "0");
  const tickHud = () => {
    const now = new Date();
    clockEl.textContent = `${pad2(now.getHours())}:${pad2(now.getMinutes())}`;
    api
      .battery()
      .then((battery) => {
        batteryEl.hidden = battery.percent < 0;
        batteryText.textContent = battery.percent >= 0
          ? `${battery.charging ? "⚡" : ""}${battery.percent}%`
          : "";
      })
      .catch(() => {
        batteryEl.hidden = true;
      });
  };
  tickHud();
  const hudTimer = window.setInterval(tickHud, 30000);

  // ---------- 背景与布局 ----------
  async function applyBg() {
    const r = await resolveBackground(rs.background, READING_PRESETS);
    applyBackground(reader, r, "read");
  }

  function measure(): boolean {
    const W = stage.clientWidth;
    const H = stage.clientHeight;
    double = useDouble(rs.display, { w: W, h: H });
    slotW = double ? Math.floor(W / 2) : W;
    slotH = H;
    bookEl.style.width = `${double ? slotW * 2 : slotW}px`;
    bookEl.style.height = `${slotH}px`;
    bookEl.classList.toggle("double", double);
    bookEl.classList.toggle("center-pages", rs.centerPages);
    slotLeft.style.width = slotRight.style.width = `${slotW}px`;
    slotRight.style.left = `${slotW}px`;
    stage.classList.toggle("rtl", rs.direction === "rtl");
    modeBtn.replaceChildren(icon(double ? "double" : "single"));
    modeBtn.setAttribute("aria-label", double ? "当前双页，点击切换" : "当前单页，点击切换");
    modeBtn.title = modeBtn.getAttribute("aria-label") ?? "";
    cropBtn.hidden = !source?.fixed;
    const crop: CropBox = source?.fixed ? rs.crop : { top: 0, bottom: 0, left: 0, right: 0 };
    return (
      source?.setLayout({
        slot: { w: slotW, h: slotH },
        crop,
        fontSize: rs.fontSize,
        lineHeight: rs.lineHeight,
        ink: "",
      }) ?? false
    );
  }

  // ---------- 渲染 ----------
  async function render(loc: Loc | null, side: Side): Promise<HTMLElement> {
    const el = h("div", { class: `page side-${side}` });
    el.style.width = `${slotW}px`;
    el.style.height = `${slotH}px`;
    if (loc && source) {
      try {
        await source.paint(loc, el);
        if (rs.showPageNumber) {
          el.append(h("span", { class: "page-number", "aria-hidden": "true" }, String(loc.page + 1)));
        }
      } catch (e) {
        el.replaceChildren(h("div", { class: "page-error" }, `这一页无法显示：${errorText(e)}`));
      }
    } else {
      el.classList.add("blank");
    }
    return el;
  }

  async function resolveLoc(loc: Loc): Promise<Loc> {
    if (!source) return loc;
    const n = await source.ensureChapter(loc.chapter);
    return { chapter: loc.chapter, page: loc.page < 0 ? n - 1 : Math.min(loc.page, n - 1) };
  }

  function spreadAt(loc: Loc): Spread {
    const n = source!.pagesIn(loc.chapter);
    return spreadFor(loc, n, double, source!.fixed && rs.coverAlone);
  }

  async function prepare(target: Spread) {
    if (double) {
      const [l, r] = await Promise.all([render(target.left, "left"), render(target.right, "right")]);
      return { left: l, right: r };
    }
    return { left: await render(target.left, "single"), right: null as HTMLElement | null };
  }

  function place(els: { left: HTMLElement; right: HTMLElement | null }) {
    slotLeft.replaceChildren(els.left);
    slotRight.replaceChildren(...(els.right ? [els.right] : []));
    slotRight.hidden = !double;
    spine.hidden = !double;
  }

  async function goTo(loc: Loc) {
    if (!source) return;
    active?.finish(true);
    const l = await resolveLoc(loc);
    const target = spreadAt(l);
    const els = await prepare(target);
    if (disposed) return;
    place(els);
    spread = target;
    afterMove();
  }

  async function neighbor(dir: 1 | -1): Promise<Spread | null> {
    if (!source || !spread) return null;
    if (dir > 0) {
      for (const p of spreadPages(spread)) await source.ensureChapter(p.chapter);
      const n = nextLoc(spread, (c) => source!.pagesIn(c), source.chapters);
      if (!n) return null;
      return spreadAt(await resolveLoc(n));
    }
    const p = prevLoc(spread);
    if (!p) return null;
    return spreadAt(await resolveLoc(p));
  }

  function blankPage(): HTMLElement {
    const el = h("div", { class: "page blank back-paper" });
    el.style.width = `${slotW}px`;
    el.style.height = `${slotH}px`;
    return el;
  }

  /** 搭建翻页层（同步），返回 Turn */
  function startTurn(dir: 1 | -1, target: Spread, els: { left: HTMLElement; right: HTMLElement | null }): Turn {
    const commit = () => {
      spread = target;
      afterMove();
    };
    if (double) {
      const L0 = slotLeft.firstElementChild as HTMLElement | null;
      const R0 = slotRight.firstElementChild as HTMLElement | null;
      if (dir > 0) {
        slotRight.replaceChildren(els.right!);
        return new Turn({
          book: bookEl, left: slotW, width: slotW, height: slotH, origin: "left", from: 0, to: -180,
          front: R0 ?? blankPage(), back: els.left, revealLeft: slotW, revealWidth: slotW,
          onCommit: () => { slotLeft.replaceChildren(els.left); commit(); },
          onCancel: () => { slotRight.replaceChildren(...(R0 ? [R0] : [])); },
        });
      }
      slotLeft.replaceChildren(els.left);
      return new Turn({
        book: bookEl, left: 0, width: slotW, height: slotH, origin: "right", from: 0, to: 180,
        front: L0 ?? blankPage(), back: els.right!, revealLeft: 0, revealWidth: slotW,
        onCommit: () => { slotRight.replaceChildren(els.right!); commit(); },
        onCancel: () => { slotLeft.replaceChildren(...(L0 ? [L0] : [])); },
      });
    }
    const P0 = slotLeft.firstElementChild as HTMLElement | null;
    if (dir > 0) {
      slotLeft.replaceChildren(els.left);
      return new Turn({
        book: bookEl, left: 0, width: slotW, height: slotH, origin: "left", from: 0, to: -180,
        front: P0 ?? blankPage(), back: blankPage(), revealLeft: 0, revealWidth: slotW,
        onCommit: commit,
        onCancel: () => { slotLeft.replaceChildren(...(P0 ? [P0] : [])); },
      });
    }
    return new Turn({
      book: bookEl, left: 0, width: slotW, height: slotH, origin: "left", from: -180, to: 0,
      front: els.left, back: blankPage(), revealLeft: 0, revealWidth: slotW,
      onCommit: () => { slotLeft.replaceChildren(els.left); commit(); },
      onCancel: () => undefined,
    });
  }

  function slideIn(dir: 1 | -1) {
    const logical = rs.direction === "rtl" ? -dir : dir;
    bookEl.animate(
      [
        { transform: `${rs.direction === "rtl" ? "scaleX(-1) " : ""}translateX(${logical * 36}px)`, opacity: 0.35 },
        { transform: `${rs.direction === "rtl" ? "scaleX(-1) " : ""}translateX(0)`, opacity: 1 },
      ],
      { duration: 180, easing: "cubic-bezier(.2,.7,.2,1)" },
    );
  }

  let edgeToastAt = 0;
  function edgeHint(dir: 1 | -1) {
    if (performance.now() - edgeToastAt < 1500) return;
    edgeToastAt = performance.now();
    toast(dir > 0 ? "已经是最后一页" : "已经是第一页");
  }

  async function doTurn(dir: 1 | -1) {
    const target = await neighbor(dir);
    if (disposed) return;
    if (!target) return edgeHint(dir);
    const els = await prepare(target);
    if (disposed) return;
    const fast = queued > 1 || performance.now() - lastTurnAt < 450;
    lastTurnAt = performance.now();
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (rs.flip !== "curl" || reduce) {
      place(els);
      spread = target;
      afterMove();
      if (rs.flip === "slide" && !reduce) slideIn(dir);
      return;
    }
    const t = startTurn(dir, target, els);
    active = t;
    await t.play(1, fast ? 240 : 600);
    if (active === t) active = null;
  }

  function go(dir: 1 | -1) {
    if (!source || !spread || drag) return;
    if (queued >= 3) return;
    queued++;
    active?.finish(true);
    chain = chain
      .then(() => doTurn(dir))
      .catch((e) => toast(errorText(e), "error"))
      .finally(() => {
        queued--;
      });
  }

  // ---------- 进度、标签、预取 ----------
  let saveTimer = 0;
  function currentPosition(): Position | null {
    if (!source || !spread) return null;
    const ps = spreadPages(spread);
    const first = ps[0];
    const last = ps[ps.length - 1];
    const n = source.pagesIn(first.chapter) || 1;
    return {
      page: first.page,
      chapter: first.chapter,
      fraction: n <= 1 ? 0 : first.page / n,
      percent: percentOf(last, source.pagesIn(last.chapter) || 1, source.chapters, source.fixed),
    };
  }

  function saveNow() {
    window.clearTimeout(saveTimer);
    const pos = currentPosition();
    if (!pos) return;
    store.patchBook(book.id, { position: pos, lastReadAt: Date.now() });
    api.savePosition(book.id, pos).catch((e) => toast(`保存进度失败：${errorText(e)}`, "error"));
  }

  function afterMove() {
    if (!source || !spread) return;
    updateLabels();
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(saveNow, 600);
    // 预取前后各两屏
    const ps = spreadPages(spread);
    const last = ps[ps.length - 1];
    const first = ps[0];
    for (let i = 1; i <= (double ? 4 : 2); i++) {
      const n = source.pagesIn(last.chapter);
      if (last.page + i < n) source.prefetch({ chapter: last.chapter, page: last.page + i });
      else if (last.chapter + 1 < source.chapters) source.prefetch({ chapter: last.chapter + 1, page: 0 });
    }
    for (let i = 1; i <= (double ? 2 : 1); i++) {
      if (first.page - i >= 0) source.prefetch({ chapter: first.chapter, page: first.page - i });
      else if (first.chapter > 0) source.prefetch({ chapter: first.chapter - 1, page: 0 });
    }
  }

  function updateLabels() {
    if (!source || !spread) return;
    const ps = spreadPages(spread);
    const first = ps[0];
    const last = ps[ps.length - 1];
    const pos = currentPosition();
    const pct = Math.round((pos?.percent ?? 0) * 100);
    progressEl.textContent = `${pct}%`;
    if (source.fixed) {
      const total = source.pagesIn(0);
      pageLabel.textContent = `第 ${last.page + 1} / ${total} 页`;
      slider.max = String(Math.max(0, total - 1));
      slider.value = String(first.page);
    } else {
      const ep = source as EpubSource;
      const n = source.pagesIn(first.chapter);
      const name = ep.chapterTitle(first.chapter);
      pageLabel.textContent = `${name ? `${name}　` : ""}本章 ${last.page + 1}/${n}　全书 ${pct}%`;
      slider.max = String(Math.max(0, source.chapters - 1));
      slider.value = String(first.chapter);
    }
    const marked = currentBookmark();
    bookmarkBtn.classList.toggle("on", !!marked);
    bookmarkBtn.setAttribute("aria-label", marked ? "删除本页书签" : "添加书签");
    bookmarkBtn.title = bookmarkBtn.getAttribute("aria-label") ?? "";
    bookmarkBtn.setAttribute("aria-pressed", String(!!marked));
  }

  slider.addEventListener("input", () => {
    if (!source) return;
    const v = Number(slider.value);
    if (source.fixed) pageLabel.textContent = `跳到第 ${v + 1} 页`;
    else pageLabel.textContent = `跳到：${(source as EpubSource).chapterTitle(v) || `第 ${v + 1} 部分`}`;
  });
  slider.addEventListener("change", () => {
    if (!source) return;
    const v = Number(slider.value);
    void goTo(source.fixed ? { chapter: 0, page: v } : { chapter: v, page: 0 });
  });

  // ---------- 书签 ----------
  function bookmarkLoc(b: Bookmark): Loc {
    if (!source || source.fixed) return { chapter: 0, page: b.position.page };
    const n = source.pagesIn(b.position.chapter);
    return { chapter: b.position.chapter, page: n ? Math.round(b.position.fraction * n) : 0 };
  }

  function currentBookmark(): Bookmark | undefined {
    if (!spread) return undefined;
    const ps = spreadPages(spread);
    return book.bookmarks.find((b) => ps.some((p) => sameLoc(bookmarkLoc(b), p)));
  }

  function sameLoc(a: Loc, b: Loc): boolean {
    return a.chapter === b.chapter && a.page === b.page;
  }

  function bookmarkOn(loc: Loc): Bookmark | undefined {
    return book.bookmarks.find((bookmark) => sameLoc(bookmarkLoc(bookmark), loc));
  }

  function positionAt(loc: Loc): Position {
    const count = source?.pagesIn(loc.chapter) || 1;
    return {
      page: loc.page,
      chapter: loc.chapter,
      fraction: count <= 1 ? 0 : loc.page / count,
      percent: percentOf(loc, count, source?.chapters || 1, source?.fixed ?? false),
    };
  }

  function bookmarkLabel(loc: Loc): string {
    if (!source) return "书签";
    if (source.fixed) return `第 ${loc.page + 1} 页`;
    return `${(source as EpubSource).chapterTitle(loc.chapter) || `第 ${loc.chapter + 1} 部分`} · ${loc.page + 1}`;
  }

  function sortBookmarks() {
    book.bookmarks.sort(
      (a, b) =>
        a.position.chapter - b.position.chapter ||
        a.position.page - b.position.page ||
        a.position.percent - b.position.percent,
    );
  }

  async function changeGestureBookmark(loc: Loc, add: boolean) {
    const existing = bookmarkOn(loc);
    try {
      if (add) {
        if (existing) {
          toast(`第 ${loc.page + 1} 页已经有书签`);
          return;
        }
        const bookmark = await api.addBookmark(book.id, positionAt(loc), bookmarkLabel(loc));
        book.bookmarks = [...book.bookmarks, bookmark];
        sortBookmarks();
        toast(`已添加第 ${loc.page + 1} 页书签`);
      } else {
        if (!existing) {
          toast(`第 ${loc.page + 1} 页没有书签`);
          return;
        }
        await api.removeBookmark(book.id, existing.id);
        book.bookmarks = book.bookmarks.filter((item) => item.id !== existing.id);
        toast(`已删除第 ${loc.page + 1} 页书签`);
      }
      store.patchBook(book.id, { bookmarks: book.bookmarks });
      updateLabels();
    } catch (e) {
      toast(errorText(e), "error");
    }
  }

  async function toggleBookmark() {
    const pos = currentPosition();
    if (!pos || !source || !spread) return;
    const existing = currentBookmark();
    try {
      if (existing) {
        await api.removeBookmark(book.id, existing.id);
        book.bookmarks = book.bookmarks.filter((b) => b.id !== existing.id);
        toast("已删除书签");
      } else {
        const label = source.fixed
          ? `第 ${pos.page + 1} 页`
          : `${(source as EpubSource).chapterTitle(pos.chapter) || `第 ${pos.chapter + 1} 部分`} · ${Math.round(pos.percent * 100)}%`;
        const bm = await api.addBookmark(book.id, pos, label);
        book.bookmarks = [...book.bookmarks, bm];
        sortBookmarks();
        toast("已添加书签");
      }
      store.patchBook(book.id, { bookmarks: book.bookmarks });
      updateLabels();
    } catch (e) {
      toast(errorText(e), "error");
    }
  }

  // ---------- 目录与书签面板 ----------
  async function openToc() {
    if (!source) return;
    const tabs = h("div", { class: "tabs", role: "tablist" });
    const list = h("div", { class: "toc-list" });
    const panel = h("div", { class: "toc-panel" }, tabs, list);
    const s = sheet("目录与书签", panel, undefined, { nativeScroll: true });
    s.root.classList.add("toc-sheet");
    let tab: "toc" | "marks" = "toc";
    const renderTabs = () => {
      tabs.replaceChildren(
        ...(["toc", "marks"] as const).map((t) =>
          h(
            "button",
            {
              type: "button", role: "tab", class: t === tab ? "on" : "", "aria-selected": String(t === tab),
              onclick: () => { tab = t; renderTabs(); void renderList(); },
            },
            t === "toc" ? "目录" : `书签 ${book.bookmarks.length || ""}`,
          ),
        ),
      );
    };
    const renderList = async () => {
      if (tab === "toc") {
        if (!tocCache) {
          list.replaceChildren(h("p", { class: "muted pad" }, "正在读取目录…"));
          tocCache = await source!.toc().catch(() => []);
        }
        if (!tocCache.length) {
          list.replaceChildren(h("p", { class: "muted pad" }, source!.fixed ? "这本书没有目录。可以用底部滑块跳页，或添加书签。" : "没有目录"));
          return;
        }
        const cur = spread ? spreadPages(spread)[0] : null;
        let currentIdx = -1;
        tocCache.forEach((t, i) => {
          if (cur && (t.loc.chapter < cur.chapter || (t.loc.chapter === cur.chapter && t.loc.page <= cur.page))) currentIdx = i;
        });
        list.replaceChildren(
          ...tocCache.map((t, i) =>
            h(
              "button",
              {
                type: "button", class: `toc-item${i === currentIdx ? " current" : ""}`,
                style: `padding-left:${12 + (Math.min(t.level, 4) - 1) * 16}px`,
                onclick: () => { s.close(); void goTo(t.loc); },
              },
              h("span", {}, t.label),
              source!.fixed ? h("small", {}, String(t.loc.page + 1)) : null,
            ),
          ),
        );
        list.querySelector(".current")?.scrollIntoView({ block: "center" });
      } else {
        if (!book.bookmarks.length) {
          list.replaceChildren(h("p", { class: "muted pad" }, "还没有书签。阅读时点右上角的书签按钮即可添加。"));
          return;
        }
        list.replaceChildren(
          ...book.bookmarks.map((b) =>
            h(
              "div",
              { class: "mark-item" },
              h(
                "button",
                { type: "button", class: "mark-go", onclick: async () => {
                  s.close();
                  if (source && !source.fixed) await source.ensureChapter(b.position.chapter);
                  void goTo(bookmarkLoc(b));
                } },
                h("span", { class: "mark-ribbon" }),
                h("span", { class: "mark-text" }, h("span", {}, b.label), h("small", {}, `${new Date(b.createdAt).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}　${Math.round(b.position.percent * 100)}%`)),
              ),
              iconButton("trash", "删除书签", async () => {
                try {
                  await api.removeBookmark(book.id, b.id);
                  book.bookmarks = book.bookmarks.filter((x) => x.id !== b.id);
                  store.patchBook(book.id, { bookmarks: book.bookmarks });
                  renderTabs();
                  void renderList();
                  updateLabels();
                } catch (e) {
                  toast(errorText(e), "error");
                }
              }),
            ),
          ),
        );
      }
    };
    renderTabs();
    await renderList();
  }

  // ---------- 设置 ----------
  let settingsTimer = 0;
  function persistSettings() {
    window.clearTimeout(settingsTimer);
    settingsTimer = window.setTimeout(() => {
      book.settings = structuredClone(rs);
      store.patchBook(book.id, { settings: book.settings });
      api.saveBookSettings(book.id, rs).catch((e) => toast(`保存设置失败：${errorText(e)}`, "error"));
    }, 250);
  }

  async function relayout(keep = true) {
    if (!source) return;
    active?.finish(true);
    const pos = keep ? currentPosition() : null;
    measure();
    if (!pos) return;
    if (source.fixed) {
      await goTo({ chapter: 0, page: pos.page });
    } else {
      const n = await source.ensureChapter(pos.chapter);
      await goTo({ chapter: pos.chapter, page: Math.min(n - 1, Math.round(pos.fraction * n)) });
    }
  }

  function cycleDisplay() {
    rs.display = double ? "single" : "double";
    persistSettings();
    void relayout();
    toast(rs.display === "double" ? "双页显示" : "单页显示");
  }

  function openSettings() {
    if (!source) return;
    const box = h("div", { class: "form" });
    const render = () => {
      box.replaceChildren(...([
        segmented("显示方式", [
          { value: "auto", label: "自动" },
          { value: "single", label: "单页" },
          { value: "double", label: "双页" },
        ], rs.display, (v) => { rs.display = v; persistSettings(); void relayout(); }),
        segmented("翻页效果", [
          { value: "curl", label: "仿真" },
          { value: "slide", label: "平移" },
          { value: "none", label: "无动画" },
        ], rs.flip, (v) => { rs.flip = v; persistSettings(); }),
        segmented("翻页方向", [
          { value: "ltr", label: "向左翻（常规）" },
          { value: "rtl", label: "向右翻（日漫）" },
        ], rs.direction, (v) => { rs.direction = v; persistSettings(); void relayout(); }),
        source!.fixed
          ? h("div", { class: "field" }, h("span", { class: "field-label" }, "页边裁剪"),
              h("button", { class: "btn plain", type: "button", onclick: () => openCrop() }, icon("crop", 18), "裁剪页边（带预览）"))
          : null,
        source!.fixed
          ? toggle("双页时封面单独显示", rs.coverAlone, (v) => { rs.coverAlone = v; persistSettings(); void relayout(); }, "关掉后第 1、2 页并排，适合页码对不齐的扫描书")
          : null,
        toggle("左右页在各半屏居中", rs.centerPages, (v) => {
          rs.centerPages = v;
          persistSettings();
          measure();
        }, "开启后左页在左半屏中央、右页在右半屏中央；关闭后页面靠向书脊。"),
        toggle("显示页码", rs.showPageNumber, (v) => {
          rs.showPageNumber = v;
          persistSettings();
          void relayout();
        }, "单页显示在页面正下方；双页分别在左、右页面正下方显示各自的页码。"),
        !source!.fixed
          ? rangeField("字号", rs.fontSize, 12, 40, 1, (v) => `${v}`, (v) => { rs.fontSize = v; persistSettings(); void relayout(); })
          : null,
        !source!.fixed
          ? rangeField("行距", rs.lineHeight, 120, 260, 5, (v) => `${(v / 100).toFixed(2)}`, (v) => { rs.lineHeight = v; persistSettings(); void relayout(); })
          : null,
        h("div", { class: "field" }, h("span", { class: "field-label" }, "阅读背景"),
          backgroundPicker("reading", rs.background, READING_PRESETS, (bg) => { rs.background = bg; persistSettings(); void applyBg(); })),
        h("div", { class: "row-actions" },
          h("button", { class: "btn plain", type: "button", onclick: async () => {
            const ok = await confirmDialog("设为默认", "把当前这套阅读设置（显示方式、翻页、背景、字号）设为所有未单独设置的书的默认值？", "设为默认");
            if (!ok) return;
            try {
              const defaults = structuredClone(rs);
              defaults.crop = { top: 0, bottom: 0, left: 0, right: 0 };
              await store.saveSettings({ ...store.settings, reading: defaults });
              toast("已设为默认阅读设置");
            } catch (e) { toast(errorText(e), "error"); }
          } }, "设为默认"),
          h("button", { class: "btn plain", type: "button", onclick: async () => {
            try {
              await api.saveBookSettings(book.id, null);
              book.settings = null;
              store.patchBook(book.id, { settings: null });
              rs = store.readingFor(book);
              await applyBg();
              await relayout();
              render();
              toast("已恢复默认设置");
            } catch (e) { toast(errorText(e), "error"); }
          } }, "恢复默认"),
        ),
      ].filter(Boolean) as Node[]));
    };
    render();
    const s = sheet("阅读设置", box);
    s.root.classList.add("reader-settings-sheet");
  }

  function openCrop() {
    if (!source?.fixed) return;
    let pending = 0;
    const apply = () => {
      cancelAnimationFrame(pending);
      pending = requestAnimationFrame(() => {
        persistSettings();
        void relayout();
      });
    };
    const box = h("div", { class: "form crop-form" });
    const pct = (v: number) => Math.round(v * 100);
    const preview = h("div", { class: "crop-preview" });
    const shades = {
      top: h("i", { class: "crop-shade top" }),
      bottom: h("i", { class: "crop-shade bottom" }),
      left: h("i", { class: "crop-shade left" }),
      right: h("i", { class: "crop-shade right" }),
    };
    const frame = h("div", { class: "crop-frame" });
    const paintShades = () => {
      shades.top.style.height = `${pct(rs.crop.top)}%`;
      shades.bottom.style.height = `${pct(rs.crop.bottom)}%`;
      shades.left.style.width = `${pct(rs.crop.left)}%`;
      shades.right.style.width = `${pct(rs.crop.right)}%`;
      frame.style.inset = `${pct(rs.crop.top)}% ${pct(rs.crop.right)}% ${pct(rs.crop.bottom)}% ${pct(rs.crop.left)}%`;
    };
    let thumbCanvas: HTMLCanvasElement | null = null;
    const loadThumb = async () => {
      if (!spread || !source) return;
      const loc = spreadPages(spread)[0];
      try {
        const t = await source.thumbnail(loc, 640);
        if (!t) return;
        thumbCanvas = t;
        t.className = "crop-thumb";
        preview.replaceChildren(t, shades.top, shades.bottom, shades.left, shades.right, frame);
        preview.style.aspectRatio = `${t.width} / ${t.height}`;
        paintShades();
      } catch (e) {
        preview.replaceChildren(h("div", { class: "muted" }, `无法读取当前页：${errorText(e)}`));
      }
    };
    const sides: [keyof CropBox, string][] = [["top", "上"], ["bottom", "下"], ["left", "左"], ["right", "右"]];
    const inputs = new Map<keyof CropBox, { range: HTMLInputElement; num: HTMLInputElement }>();
    const setSide = (k: keyof CropBox, raw: number) => {
      const v = Math.min(45, Math.max(0, Number.isFinite(raw) ? Math.round(raw) : 0));
      rs.crop = { ...rs.crop, [k]: v / 100 };
      const io = inputs.get(k);
      if (io) {
        io.range.value = String(v);
        io.num.value = String(v);
      }
      paintShades();
      apply();
    };
    const syncInputs = () => {
      for (const [k] of sides) {
        const io = inputs.get(k);
        if (io) io.range.value = io.num.value = String(pct(rs.crop[k]));
      }
      paintShades();
    };
    const rows = sides.map(([k, label]) => {
      const range = h("input", { type: "range", min: 0, max: 45, step: 1, value: pct(rs.crop[k]), "aria-label": `裁剪${label}边` }) as HTMLInputElement;
      const num = h("input", { type: "number", class: "crop-num", inputmode: "numeric", min: 0, max: 45, step: 1, value: pct(rs.crop[k]), "aria-label": `${label}边裁剪百分比` }) as HTMLInputElement;
      range.addEventListener("input", () => setSide(k, Number(range.value)));
      num.addEventListener("change", () => setSide(k, Number(num.value)));
      inputs.set(k, { range, num });
      return h("div", { class: "crop-row" }, h("span", { class: "crop-label" }, `${label}边`), range, num, h("span", { class: "crop-unit" }, "%"));
    });
    box.append(
      h("p", { class: "muted" }, "以当前页为例：拖动滑块或直接输入四边要裁掉的百分比（0–45），阴影部分会被裁掉。对本书所有页生效，原文件不会被修改；裁到合适后页面会自动放大铺满屏幕。"),
      preview,
      ...rows,
      h("div", { class: "row-actions" },
        h("button", { class: "btn plain", type: "button", onclick: async () => {
          if (!thumbCanvas) return;
          try {
            const ctx = thumbCanvas.getContext("2d");
            if (!ctx) return;
            const data = ctx.getImageData(0, 0, thumbCanvas.width, thumbCanvas.height).data;
            rs.crop = detectMargins(data, thumbCanvas.width, thumbCanvas.height);
            syncInputs();
            apply();
            toast("已按当前页去除白边");
          } catch (e) { toast(errorText(e), "error"); }
        } }, icon("wand", 18), "自动去白边"),
        h("button", { class: "btn plain", type: "button", onclick: () => {
          rs.crop = { top: 0, bottom: 0, left: 0, right: 0 };
          syncInputs();
          apply();
        } }, "不裁剪"),
      ),
    );
    void loadThumb();
    const s = sheet("裁剪页边", box);
    s.root.parentElement?.classList.add("sheet-light");
  }

  // ---------- 交互 ----------
  let bars = false;
  let barTimer = 0;
  function setBars(v: boolean) {
    bars = v;
    reader.classList.toggle("bars-hidden", !v);
    window.clearTimeout(barTimer);
  }

  function logicalX(clientX: number) {
    const r = stage.getBoundingClientRect();
    const x = clientX - r.left;
    return rs.direction === "rtl" ? r.width - x : x;
  }

  function pageAtScreenX(clientX: number): Loc | null {
    if (!spread) return null;
    const rect = stage.getBoundingClientRect();
    const physicalLeft = clientX - rect.left < rect.width / 2;
    if (!double) return spread.left ?? spread.right;
    if (rs.direction === "rtl") {
      return physicalLeft ? spread.right ?? spread.left : spread.left ?? spread.right;
    }
    return physicalLeft ? spread.left ?? spread.right : spread.right ?? spread.left;
  }

  let zoom: ReaderZoom | null = null;
  let zoomOpening = false;
  let zoomPan: { id: number; x: number; y: number; startX: number; startY: number; moved: boolean; at: number } | null = null;
  let zoomPinch: { distance: number; transform: { scale: number; x: number; y: number } } | null = null;
  let lastZoomTap = 0;
  let lastZoomTapX = 0;
  let lastZoomTapY = 0;

  function viewportSize() {
    return { w: stage.clientWidth, h: stage.clientHeight };
  }

  function twoPointerData() {
    const points = [...activePointers.values()];
    if (points.length < 2) return null;
    const [a, b] = points;
    const rect = stage.getBoundingClientRect();
    return {
      distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
      focal: {
        x: (a.x + b.x) / 2 - rect.left,
        y: (a.y + b.y) / 2 - rect.top,
      },
    };
  }

  function applyZoom() {
    if (!zoom) return;
    const view = viewportSize();
    const pan = clampPan(zoom.x, zoom.y, zoom.scale, view);
    zoom.x = pan.x;
    zoom.y = pan.y;
    bookZoom.style.transform = `translate3d(${zoom.x}px, ${zoom.y}px, 0) scale(${zoom.scale})`;
    zoomBadge.hidden = false;
    zoomBadge.textContent = `${Math.round(zoom.scale * 100)}%`;
  }

  function startPinchIfPossible() {
    if (!zoom) return;
    const two = twoPointerData();
    if (!two) {
      zoomPinch = null;
      return;
    }
    zoomPinch = {
      distance: two.distance,
      transform: { scale: zoom.scale, x: zoom.x, y: zoom.y },
    };
    zoomPan = null;
  }

  async function openZoom() {
    if (zoom || zoomOpening || !source || !spread) return;
    zoomOpening = true;
    active?.finish(true);
    drag = null;
    setBars(false);
    suppressClick = true;
    zoom = { scale: 1, x: 0, y: 0 };
    const currentZoom = zoom;
    reader.classList.add("zoom-active");
    applyZoom();
    if (activePointers.size >= 2) {
      startPinchIfPossible();
    } else if (activePointers.size === 1) {
      const [id, point] = [...activePointers.entries()][0];
      zoomPan = {
        id,
        x: point.x,
        y: point.y,
        startX: 0,
        startY: 0,
        moved: true,
        at: performance.now(),
      };
    } else {
      closeZoom();
      return;
    }
    if (source.fixed) {
      source.setRenderScale?.(2);
      try {
        const els = await prepare(spread);
        if (!disposed && zoom === currentZoom) place(els);
      } catch (e) {
        if (zoom === currentZoom) {
          source.setRenderScale?.(1);
          toast(`高清页面重绘失败，已使用当前清晰度：${errorText(e)}`, "error");
        }
      }
    }
    zoomOpening = false;
  }

  function closeZoom() {
    const wasOpen = !!zoom || zoomOpening;
    zoom = null;
    zoomOpening = false;
    zoomPinch = null;
    zoomPan = null;
    bookZoom.style.transform = "";
    zoomBadge.hidden = true;
    reader.classList.remove("zoom-active");
    if (!wasOpen || disposed) return;
    source?.setRenderScale?.(1);
    void relayout();
  }

  function finishZoomPointer(e: PointerEvent, cancelled: boolean) {
    if (!zoom) return;
    if (zoomPinch && activePointers.size < 2) {
      zoomPinch = null;
      if (zoom.scale <= ZOOM_MIN + 0.02) {
        closeZoom();
        return;
      }
    }
    const wasPan = zoomPan?.id === e.pointerId ? zoomPan : null;
    if (wasPan) zoomPan = null;
    const remaining = [...activePointers.entries()][0];
    if (remaining) {
      zoomPan = {
        id: remaining[0],
        x: remaining[1].x,
        y: remaining[1].y,
        startX: zoom.x,
        startY: zoom.y,
        moved: true,
        at: performance.now(),
      };
      return;
    }
    if (cancelled || !wasPan || wasPan.moved || performance.now() - wasPan.at > 280) return;
    const now = performance.now();
    const isDouble =
      now - lastZoomTap < 330 &&
      Math.hypot(e.clientX - lastZoomTapX, e.clientY - lastZoomTapY) < 30;
    if (isDouble) {
      lastZoomTap = 0;
      closeZoom();
    } else {
      lastZoomTap = now;
      lastZoomTapX = e.clientX;
      lastZoomTapY = e.clientY;
    }
  }

  stage.addEventListener("click", (e) => {
    if (suppressClick) {
      suppressClick = false;
      return;
    }
    const ext = (e.target as HTMLElement).closest("[data-external]");
    if (ext) {
      toast(`外部链接：${ext.getAttribute("data-external")}（拾页不会联网打开）`);
      return;
    }
    const w = stage.clientWidth;
    const x = logicalX(e.clientX);
    if (bars) return setBars(false);
    const physicalX = e.clientX - stage.getBoundingClientRect().left;
    const pageWidth = double ? w / 2 : w;
    const pageStart = double ? Math.min(1, Math.floor(physicalX / Math.max(1, pageWidth))) * pageWidth : 0;
    const local = (physicalX - pageStart) / Math.max(1, pageWidth);
    if (local >= 0.28 && local <= 0.72) setBars(true);
    else if (x < w / 2) go(-1);
    else go(1);
  });

  // 拖动翻页
  let drag: { id: number; x0: number; y0: number; t0: number; dir: 0 | 1 | -1; turn: Turn | null; lastX: number; lastT: number; vx: number; starting: boolean; vertical: boolean; target: Loc | null } | null = null;
  let suppressClick = false;

  stage.addEventListener("pointerdown", (e) => {
    suppressClick = false;
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (zoom) {
      suppressClick = true;
      try {
        stage.setPointerCapture(e.pointerId);
      } catch {
        /* 某些平台不支持 */
      }
      if (activePointers.size >= 2) {
        startPinchIfPossible();
      } else {
        zoomPan = {
          id: e.pointerId,
          x: e.clientX,
          y: e.clientY,
          startX: zoom.x,
          startY: zoom.y,
          moved: false,
          at: performance.now(),
        };
      }
      return;
    }
    if (zoomOpening) return;
    if (activePointers.size >= 2 && source && spread) {
      suppressClick = true;
      drag = null;
      try {
        stage.setPointerCapture(e.pointerId);
      } catch {
        /* 某些平台不支持 */
      }
      void openZoom();
      return;
    }
    if (e.button !== 0 || !source || !spread) return;
    if (queued > 0 || (active && !active.finished)) return;
    if (drag) return;
    drag = {
      id: e.pointerId,
      x0: e.clientX,
      y0: e.clientY,
      t0: performance.now(),
      dir: 0,
      turn: null,
      lastX: e.clientX,
      lastT: performance.now(),
      vx: 0,
      starting: false,
      vertical: false,
      target: pageAtScreenX(e.clientX),
    };
  });

  function dragProgress(clientX: number): number {
    if (!drag) return 0;
    let dx = clientX - drag.x0;
    if (rs.direction === "rtl") dx = -dx;
    const span = double ? slotW * 2 : slotW;
    return Math.min(1, Math.max(0, (-drag.dir * dx) / (span * 0.9)));
  }

  stage.addEventListener("pointermove", (e) => {
    if (activePointers.has(e.pointerId)) activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (zoom) {
      suppressClick = true;
      const view = viewportSize();
      if (zoomPinch) {
        const two = twoPointerData();
        if (two) {
          const next = scaleAroundFocal(
            zoomPinch.transform,
            zoomPinch.transform.scale * (two.distance / zoomPinch.distance),
            two.focal,
            view,
          );
          zoom.scale = next.scale;
          zoom.x = next.x;
          zoom.y = next.y;
          applyZoom();
        }
      } else if (zoomPan?.id === e.pointerId) {
        const dx = e.clientX - zoomPan.x;
        const dy = e.clientY - zoomPan.y;
        if (Math.abs(dx) + Math.abs(dy) > 2) zoomPan.moved = true;
        const pan = clampPan(zoomPan.startX + dx, zoomPan.startY + dy, zoom.scale, view);
        zoom.x = pan.x;
        zoom.y = pan.y;
        applyZoom();
      }
      return;
    }
    if (zoomOpening) return;
    if (!drag || e.pointerId !== drag.id) return;
    const now = performance.now();
    drag.vx = (e.clientX - drag.lastX) / Math.max(1, now - drag.lastT);
    drag.lastX = e.clientX;
    drag.lastT = now;
    const dx = e.clientX - drag.x0;
    const dy = e.clientY - drag.y0;
    if (drag.dir === 0) {
      if (drag.vertical) return;
      if (Math.abs(dy) >= 18 && Math.abs(dy) > Math.abs(dx) * 1.2) {
        drag.vertical = true;
        suppressClick = true;
        try {
          stage.setPointerCapture(e.pointerId);
        } catch {
          /* 某些平台不支持 */
        }
        return;
      }
      if (Math.abs(dx) < 10 || Math.abs(dx) < Math.abs(dy)) return;
      const ldx = rs.direction === "rtl" ? -dx : dx;
      drag.dir = ldx < 0 ? 1 : -1;
      suppressClick = true;
      try {
        stage.setPointerCapture(e.pointerId);
      } catch {
        /* 某些平台不支持 */
      }
      if (rs.flip !== "curl") return;
      drag.starting = true;
      const d = drag;
      void (async () => {
        const target = await neighbor(d.dir as 1 | -1);
        if (!target || drag !== d) return;
        const els = await prepare(target);
        if (drag !== d || disposed) return;
        d.turn = startTurn(d.dir as 1 | -1, target, els);
        active = d.turn;
        d.turn.setProgress(dragProgress(d.lastX));
      })();
      return;
    }
    drag.turn?.setProgress(dragProgress(e.clientX));
  });

  function endDrag(e: PointerEvent, cancelled: boolean) {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag;
    drag = null;
    if (d.dir === 0) {
      const dx = e.clientX - d.x0;
      const dy = e.clientY - d.y0;
      if (!cancelled && d.target && Math.abs(dy) >= 48 && Math.abs(dy) > Math.abs(dx) * 1.2) {
        void changeGestureBookmark(d.target, dy > 0);
      }
      return;
    }
    let v = d.vx;
    if (rs.direction === "rtl") v = -v;
    const flick = -d.dir * v > 0.35;
    if (rs.flip !== "curl") {
      const dist = Math.abs(e.clientX - d.x0);
      if (!cancelled && (dist > 50 || flick)) go(d.dir);
      return;
    }
    const t = d.turn;
    if (!t) {
      // 页面还没准备好就松手：直接按普通翻页处理
      if (!cancelled && Math.abs(e.clientX - d.x0) > 50) go(d.dir);
      return;
    }
    const commit = !cancelled && (t.getProgress() > 0.33 || flick);
    lastTurnAt = performance.now();
    void t.play(commit ? 1 : 0, commit ? 420 : 320).then(() => {
      if (active === t) active = null;
    });
  }
  stage.addEventListener("pointerup", (e) => {
    activePointers.delete(e.pointerId);
    if (zoom) finishZoomPointer(e, false);
    else if (!zoomOpening) endDrag(e, false);
  });
  stage.addEventListener("pointercancel", (e) => {
    activePointers.delete(e.pointerId);
    if (zoom) finishZoomPointer(e, true);
    else if (!zoomOpening) endDrag(e, true);
  });

  let wheelAt = 0;
  stage.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      if (zoom || zoomOpening) return;
      if (performance.now() - wheelAt < 220 || Math.abs(e.deltaY) < 4) return;
      wheelAt = performance.now();
      go(e.deltaY > 0 ? 1 : -1);
    },
    { passive: false },
  );

  const onKey = (e: KeyboardEvent) => {
    if (document.querySelector(".overlay")) return;
    const t = e.target as HTMLElement;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA")) return;
    if (zoom) {
      if (e.key === "Escape") closeZoom();
      else return;
      e.preventDefault();
      return;
    }
    const rtl = rs.direction === "rtl";
    switch (e.key) {
      case "ArrowRight":
        go(rtl ? -1 : 1);
        break;
      case "ArrowLeft":
        go(rtl ? 1 : -1);
        break;
      case "PageDown":
      case " ":
      case "ArrowDown":
        go(1);
        break;
      case "PageUp":
      case "ArrowUp":
        go(-1);
        break;
      case "Escape":
        goBack();
        break;
      case "b":
        void toggleBookmark();
        break;
      default:
        return;
    }
    e.preventDefault();
  };
  document.addEventListener("keydown", onKey);

  let resizeTimer = 0;
  const ro = new ResizeObserver(() => {
    window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(() => {
      if (zoom || zoomOpening) {
        closeZoom();
        return;
      }
      if (!source || !spread) return;
      const prevDouble = double;
      const prevW = slotW;
      const prevH = slotH;
      const W = stage.clientWidth;
      const H = stage.clientHeight;
      const nd = useDouble(rs.display, { w: W, h: H });
      if (nd !== prevDouble || Math.abs((nd ? Math.floor(W / 2) : W) - prevW) > 2 || Math.abs(H - prevH) > 2) void relayout();
    }, 160);
  });

  const onHide = () => {
    if (document.visibilityState === "hidden") saveNow();
  };
  document.addEventListener("visibilitychange", onHide);

  // ---------- 打开 ----------
  async function open() {
    await applyBg();
    try {
      if (book.kind === "pdf") {
        const s = new PdfSource(book.id);
        source = s;
        const n = await s.open();
        if (n !== book.pages) {
          store.patchBook(book.id, { pages: n });
          api.setBookPages(book.id, n).catch(() => undefined);
        }
      } else if (book.kind === "epub") {
        const s = new EpubSource(book.id);
        s.onLink = (loc) => void goTo(loc);
        source = s;
        await s.open();
      } else {
        const s = new ImageSource(book.id);
        source = s;
        await s.open();
      }
      if (disposed) return source.destroy();
      measure();
      const p = book.position;
      let loc: Loc;
      if (source.fixed) {
        loc = { chapter: 0, page: Math.min(p.page, source.pagesIn(0) - 1) };
      } else {
        const ch = Math.min(p.chapter, source.chapters - 1);
        const n = await source.ensureChapter(ch);
        loc = { chapter: ch, page: Math.min(n - 1, Math.round(p.fraction * n)) };
      }
      await goTo(loc);
      loading.remove();
      ro.observe(stage);
      stage.focus();
      setBars(true);
      barTimer = window.setTimeout(() => setBars(false), 2200);
    } catch (e) {
      loading.replaceChildren(
        h("div", { class: "reader-error" },
          h("p", {}, errorText(e)),
          h("button", { class: "btn primary", type: "button", onclick: goBack }, "回到书架"),
        ),
      );
    }
  }
  void open();

  return () => {
    disposed = true;
    saveNow();
    active?.finish(true);
    ro.disconnect();
    document.removeEventListener("keydown", onKey);
    document.removeEventListener("visibilitychange", onHide);
    window.clearTimeout(barTimer);
    window.clearInterval(hudTimer);
    activePointers.clear();
    api.setImmersive(false).catch(() => undefined);
    source?.destroy();
  };
}

function rangeField(label: string, value: number, min: number, max: number, step: number, fmt: (v: number) => string, onChange: (v: number) => void) {
  const out = h("output", {}, fmt(value));
  const input = h("input", { type: "range", min, max, step, value, "aria-label": label }) as HTMLInputElement;
  input.addEventListener("input", () => {
    out.textContent = fmt(Number(input.value));
    onChange(Number(input.value));
  });
  return h("label", { class: "field range-field" }, h("span", { class: "field-label" }, label, out), input);
}
