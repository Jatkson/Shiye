import { api, errorText } from "../api";
import { applyBackground, resolveBackground, SHELF_PRESETS } from "../backgrounds";
import { coverUrl, ensureCovers, regenerateCover } from "../covers";
import { store } from "../store";
import { KIND_LABEL, type Book, type Shelf, type SortMode } from "../types";
import { confirmDialog, formatSize, h, icon, iconButton, promptDialog, sheet, toast } from "../ui";

export function progressText(b: Book): string {
  const pct = Math.round(b.position.percent * 100);
  if (!b.lastReadAt) return "未读";
  if (pct >= 99) return "读完";
  if (b.kind !== "epub" && b.pages) return `${b.position.page + 1}/${b.pages} 页`;
  return `${pct}%`;
}

function sortBooks(books: Book[], mode: SortMode): Book[] {
  const list = [...books];
  switch (mode) {
    case "title":
      return list.sort((a, b) => a.title.localeCompare(b.title, "zh-Hans-CN", { numeric: true }));
    case "added":
      return list.sort((a, b) => b.addedAt - a.addedAt);
    case "progress":
      return list.sort((a, b) => b.position.percent - a.position.percent);
    default:
      return list.sort((a, b) => (b.lastReadAt || b.addedAt / 1e3) - (a.lastReadAt || a.addedAt / 1e3));
  }
}

function coverEl(b: Book, cls = "cover"): HTMLElement {
  const fig = h("div", { class: `${cls} kind-${b.kind}` });
  const fallback = h("div", { class: "cover-fallback" }, h("span", {}, b.title));
  fig.append(fallback);
  if (b.cover) {
    coverUrl(b.cover)
      .then((u) => {
        const img = h("img", { src: u, alt: "", draggable: "false" });
        img.addEventListener("load", () => fallback.remove());
        fig.append(img);
      })
      .catch(() => {
        store.patchBook(b.id, { cover: null });
        ensureCovers([{ ...b, cover: null }]);
      });
  }
  return fig;
}

export function shelfView(root: HTMLElement, nav: (hash: string) => void): () => void {
  let query = "";
  const shelf = h("div", { class: "shelf" });
  root.replaceChildren(shelf);

  const shelfBtn = h("button", { type: "button", class: "btn shelf-switch-btn" });
  const importBtn = h(
    "button",
    { class: "btn primary import-btn", type: "button", onclick: () => nav("#/import") },
    icon("plus", 18),
    "导入",
  );
  shelfBtn.addEventListener("click", () => openShelfPicker());
  const head = h(
    "header",
    { class: "shelf-head" },
    h("h1", { class: "wordmark" }, "拾页"),
    h(
      "div",
      { class: "head-actions" },
      shelfBtn,
      importBtn,
      iconButton("settings", "设置", () => nav("#/settings")),
    ),
  );
  const continueBox = h("section", { class: "continue", "aria-label": "继续阅读" });
  const search = h("input", { class: "search", type: "search", placeholder: "搜索书名", "aria-label": "搜索书名" }) as HTMLInputElement;
  search.addEventListener("input", () => {
    query = search.value.trim().toLowerCase();
    renderGrid();
  });
  const sortSel = h(
    "select",
    { class: "sort", "aria-label": "排序方式" },
    ...([
      ["recent", "最近阅读"],
      ["added", "最近导入"],
      ["title", "书名"],
      ["progress", "阅读进度"],
    ] as const).map(([v, l]) => h("option", { value: v }, l)),
  ) as HTMLSelectElement;
  sortSel.addEventListener("change", () => {
    store.saveSettings({ ...store.settings, sort: sortSel.value as SortMode }).catch((e) => toast(errorText(e), "error"));
  });
  const count = h("span", { class: "count" });
  const tools = h("div", { class: "shelf-tools" }, h("label", { class: "search-wrap" }, icon("search", 18), search), sortSel, count);
  const grid = h("div", { class: "grid", role: "list" });
  const body = h("main", { class: "shelf-body" }, continueBox, tools, grid);
  shelf.append(head, body);

  function updateShelfButton() {
    const active = store.activeShelf;
    shelfBtn.replaceChildren(icon("shelf", 18), h("span", {}, active?.name ?? "新建书架"));
    shelfBtn.title = active ? `当前书架：${active.name}` : "新建书架";
    shelfBtn.setAttribute("aria-label", shelfBtn.title);
  }

  function shelfCollage(item: Shelf): HTMLElement {
    const books = store.books.filter((book) => book.shelfId === item.id).slice(0, 4);
    const box = h("div", { class: "shelf-collage", "aria-hidden": "true" });
    if (!books.length) {
      box.append(h("div", { class: "collage-empty" }, icon("shelf", 28)));
      return box;
    }
    for (const book of books) {
      box.append(coverEl(book, "cover collage-cover"));
    }
    box.style.setProperty("--collage-count", String(Math.min(4, books.length)));
    return box;
  }

  async function createShelfFlow() {
    const name = await promptDialog("新建书架", "", "下一步");
    if (name === null) return;
    const trimmed = name.trim();
    if (!trimmed) {
      toast("书架名称不能为空", "error");
      return;
    }
    try {
      const folder = await api.pickFolder();
      if (!folder) return;
      await store.createShelf(trimmed, folder.uri, folder.name || "所选文件夹");
      toast(`已创建书架“${trimmed}”`);
    } catch (e) {
      toast(errorText(e), "error");
    }
  }

  function openShelfPicker() {
    const panel = h("div", { class: "shelf-picker" });
    const s = sheet("选择书架", panel);
    s.root.classList.add("shelf-picker-sheet");
    const render = () => {
      const rows = store.shelves.map((item) => {
        const main = h(
          "button",
          {
            type: "button",
            class: `shelf-choice${item.id === store.activeShelfId ? " on" : ""}`,
            "aria-pressed": String(item.id === store.activeShelfId),
            onclick: async () => {
              try {
                if (item.id !== store.activeShelfId) await store.selectShelf(item.id);
                s.close();
              } catch (e) {
                toast(errorText(e), "error");
              }
            },
          },
          shelfCollage(item),
          h(
            "span",
            { class: "shelf-choice-text" },
            h("strong", {}, item.name),
            h("small", {}, item.rootName || "源文件夹"),
          ),
          item.id === store.activeShelfId ? h("span", { class: "shelf-current" }, "当前") : null,
        );
        return h(
          "div",
          { class: "shelf-tile" },
          main,
          iconButton("edit", `重命名书架“${item.name}”`, async () => {
            const name = await promptDialog("重命名书架", item.name);
            if (name === null || !name.trim()) return;
            try {
              await store.renameShelf(item.id, name);
              render();
            } catch (e) {
              toast(errorText(e), "error");
            }
          }, "shelf-edit"),
        );
      });
      const add = h(
        "button",
        { type: "button", class: "shelf-add", onclick: async () => {
          s.close();
          await createShelfFlow();
        } },
        h("span", { class: "shelf-add-icon" }, icon("plus", 24)),
        h("strong", {}, "新增书架"),
        h("small", {}, "命名并选择这个书架的源文件夹"),
      );
      panel.replaceChildren(
        ...rows,
        add,
      );
    };
    render();
  }

  async function applyBg() {
    const r = await resolveBackground(store.settings.shelfBackground, SHELF_PRESETS);
    applyBackground(shelf, r, "shelf");
  }

  function openBook(b: Book) {
    nav(`#/read/${encodeURIComponent(b.id)}`);
  }

  function actions(b: Book) {
    const info = h(
      "div",
      { class: "book-info" },
      coverEl(b, "cover small"),
      h(
        "div",
        {},
        h("p", { class: "info-title" }, b.title),
        b.author ? h("p", { class: "muted" }, b.author) : null,
        h("p", { class: "muted" }, [KIND_LABEL[b.kind], b.pages ? (b.kind === "epub" ? `${b.pages} 章` : `${b.pages} 页`) : "", formatSize(b.size)].filter(Boolean).join("，")),
        h("p", { class: "muted path" }, b.owned ? "已复制到应用内" : b.path),
      ),
    );
    const list = h(
      "div",
      { class: "action-list" },
      h("button", { type: "button", class: "action", onclick: () => { s.close(); openBook(b); } }, icon("file", 20), "打开阅读"),
      h("button", { type: "button", class: "action", onclick: async () => {
        s.close();
        const t = await promptDialog("重命名", b.title);
        if (t === null) return;
        try {
          const nb = await api.renameBook(b.id, t);
          store.patchBook(b.id, { title: nb.title });
          toast("已重命名");
        } catch (e) { toast(errorText(e), "error"); }
      } }, icon("edit", 20), "重命名"),
      h("button", { type: "button", class: "action", onclick: () => { s.close(); regenerateCover(b); toast("正在重新生成封面"); } }, icon("refresh", 20), "重新生成封面"),
      h("button", { type: "button", class: "action danger", onclick: async () => {
        s.close();
        const ok = await confirmDialog(
          "从书架删除",
          b.owned
            ? `删除《${b.title}》？应用内保存的副本、阅读进度和书签会一起删除，原文件夹里的文件不受影响。`
            : `删除《${b.title}》？阅读进度和书签会一起删除，电脑上的原文件不会被删除。`,
          "删除",
          true,
        );
        if (!ok) return;
        try {
          await api.deleteBook(b.id);
          store.books = store.books.filter((x) => x.id !== b.id);
          store.emit();
          toast("已删除");
        } catch (e) { toast(errorText(e), "error"); }
      } }, icon("trash", 20), "从书架删除"),
    );
    const s = sheet("书籍", h("div", {}, info, list));
  }

  function card(b: Book): HTMLElement {
    const pct = Math.round(b.position.percent * 100);
    const open = h(
      "button",
      { type: "button", class: "card-open", "aria-label": `${b.title}，${progressText(b)}` },
      coverEl(b),
      h("span", { class: "card-title" }, b.title),
      h(
        "span",
        { class: "card-meta" },
        h("span", { class: "bar" }, h("span", { class: "bar-fill", style: `width:${b.lastReadAt ? Math.max(2, pct) : 0}%` })),
        h("span", {}, progressText(b)),
      ),
    );
    open.addEventListener("click", () => openBook(b));
    open.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      actions(b);
    });
    const more = iconButton("more", `《${b.title}》的更多操作`, () => actions(b), "card-more");
    return h("div", { class: "card", role: "listitem" }, open, more);
  }

  function renderContinue() {
    const recent = store
      .activeBooks()
      .filter((b) => b.lastReadAt)
      .sort((a, b) => b.lastReadAt - a.lastReadAt)[0];
    continueBox.hidden = !recent || !!query;
    if (!recent) return continueBox.replaceChildren();
    const pct = Math.round(recent.position.percent * 100);
    continueBox.replaceChildren(
      h(
        "button",
        { type: "button", class: "continue-card", onclick: () => openBook(recent) },
        coverEl(recent, "cover hero"),
        h(
          "span",
          { class: "continue-text" },
          h("span", { class: "continue-kicker" }, "上次读到"),
          h("span", { class: "continue-title" }, recent.title),
          h("span", { class: "continue-progress" }, h("span", { class: "big-pct" }, `${pct}`), h("span", {}, `%　${progressText(recent)}`)),
          h("span", { class: "continue-bar" }, h("span", { style: `width:${Math.max(2, pct)}%` })),
          h("span", { class: "btn primary continue-btn" }, "继续阅读"),
        ),
      ),
    );
  }

  function renderGrid() {
    updateShelfButton();
    sortSel.value = store.settings.sort;
    const activeBooks = store.activeBooks();
    const all = sortBooks(activeBooks, store.settings.sort);
    const list = query ? all.filter((b) => b.title.toLowerCase().includes(query) || b.author.toLowerCase().includes(query)) : all;
    count.textContent = activeBooks.length ? `共 ${activeBooks.length} 本` : "";
    tools.hidden = activeBooks.length === 0;
    if (!store.activeShelf) {
      continueBox.hidden = true;
      grid.replaceChildren(
        h(
          "div",
          { class: "empty" },
          h("div", { class: "empty-art", "aria-hidden": "true" }, h("span"), h("span"), h("span")),
          h("h2", {}, "先创建一个书架"),
          h("p", {}, "给书架命名并选择源文件夹。书籍会直接从文件夹读取，不会再复制一份到应用里。"),
          h(
            "button",
            { class: "btn primary", type: "button", onclick: () => void createShelfFlow() },
            icon("plus", 18),
            "新建书架",
          ),
        ),
      );
      return;
    }
    renderContinue();
    if (activeBooks.length === 0) {
      grid.replaceChildren(
        h(
          "div",
          { class: "empty" },
          h("div", { class: "empty-art", "aria-hidden": "true" }, h("span"), h("span"), h("span")),
          h("h2", {}, `“${store.activeShelf.name}”还是空的`),
          h("p", {}, "从当前书架绑定的文件夹中查找 PDF、EPUB、漫画压缩包或扫描图片。"),
          h("button", { class: "btn primary", type: "button", onclick: () => nav("#/import") }, icon("folder", 18), "查找书籍"),
        ),
      );
      return;
    }
    if (list.length === 0) {
      grid.replaceChildren(h("p", { class: "no-result" }, `没有书名包含“${query}”的书`));
      return;
    }
    grid.replaceChildren(...list.map(card));
  }

  const render = () => {
    void applyBg();
    renderGrid();
    ensureCovers(store.activeBooks());
  };
  const off = store.on(render);
  render();
  return off;
}
