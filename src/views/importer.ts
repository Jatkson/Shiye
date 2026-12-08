import { listen } from "@tauri-apps/api/event";
import { api, errorText } from "../api";
import { ensureCovers } from "../covers";
import { store } from "../store";
import { KIND_LABEL, type Candidate } from "../types";
import { formatSize, h, icon, iconButton, promptDialog, toast } from "../ui";

export function importView(root: HTMLElement, nav: (hash: string) => void): () => void {
  let candidates: Candidate[] = [];
  const selected = new Set<string>();
  let busy = false;
  let disposed = false;

  const shelfLabel = h("span", { class: "source-title" }, "");
  const shelfFolder = h("span", { class: "source-sub" }, "");
  const scanBtn = h(
    "button",
    { type: "button", class: "source-btn", onclick: () => void scanShelf() },
    icon("folder", 28),
    shelfLabel,
    shelfFolder,
  );
  const results = h("section", { class: "results", "aria-live": "polite" });
  const footer = h("div", { class: "import-footer" });
  const createBtn = h(
    "button",
    { type: "button", class: "btn primary", onclick: () => void createShelf() },
    icon("plus", 18),
    "新建书架",
  );
  const page = h(
    "div",
    { class: "page-view import-view" },
    h("header", { class: "view-head" }, iconButton("back", "返回书架", () => nav("#/")), h("h1", {}, "导入书籍")),
    h(
      "main",
      { class: "view-body" },
      h("div", { class: "sources" }, scanBtn),
      h("p", { class: "hint" }, "这里只扫描当前书架绑定的源文件夹。书籍、进度和书签都按书架独立保存；同一书架内内容相同的书会自动跳过。"),
      results,
    ),
    footer,
  );
  root.replaceChildren(page);

  function setBusy(value: boolean, text = "") {
    busy = value;
    scanBtn.toggleAttribute("disabled", value);
    createBtn.toggleAttribute("disabled", value);
    if (value) results.replaceChildren(h("div", { class: "scanning" }, h("div", { class: "spinner" }), h("span", {}, text)));
  }

  function showNoShelf() {
    shelfLabel.textContent = "还没有书架";
    shelfFolder.textContent = "先命名并选择源文件夹，再从这个文件夹查找书籍";
    scanBtn.hidden = true;
    results.replaceChildren(
      h(
        "div",
        { class: "empty small" },
        h("h2", {}, "先创建一个书架"),
        h("p", {}, "书架绑定源文件夹后会直接读取里面的书，不会把整本书复制到应用数据目录。"),
        createBtn,
      ),
    );
    footer.replaceChildren();
  }

  async function createShelf() {
    if (busy) return;
    const name = await promptDialog("新建书架", "", "下一步");
    if (name === null) return;
    if (!name.trim()) {
      toast("书架名称不能为空", "error");
      return;
    }
    try {
      const folder = await api.pickFolder();
      if (!folder) return;
      await store.createShelf(name.trim(), folder.uri, folder.name || "所选文件夹");
      toast(`已创建书架“${name.trim()}”`);
      scanBtn.hidden = false;
      await scanShelf();
    } catch (e) {
      toast(errorText(e), "error");
    }
  }

  async function scanShelf() {
    if (busy || disposed) return;
    const active = store.activeShelf;
    if (!active) {
      showNoShelf();
      return;
    }
    shelfLabel.textContent = active.name;
    shelfFolder.textContent = `源文件夹：${active.rootName || active.root} · 点击重新扫描`;
    scanBtn.hidden = false;
    try {
      setBusy(true, `正在查找“${active.name}”里的书…`);
      candidates = await api.scanActiveShelf();
      afterScan();
    } catch (e) {
      setBusy(false);
      results.replaceChildren(h("p", { class: "error-box" }, `无法读取源文件夹：${errorText(e)}`));
    } finally {
      busy = false;
      scanBtn.removeAttribute("disabled");
    }
  }

  function afterScan() {
    if (disposed) return;
    selected.clear();
    for (const candidate of candidates) {
      if (!candidate.imported) selected.add(candidate.key);
    }
    renderResults();
  }

  function renderResults() {
    if (!store.activeShelf) {
      showNoShelf();
      return;
    }
    if (candidates.length === 0) {
      results.replaceChildren(
        h(
          "div",
          { class: "empty small" },
          h("h2", {}, "源文件夹里没有找到书"),
          h("p", {}, "支持 PDF、EPUB、CBZ/ZIP，以及装着 JPG/PNG/WebP/GIF/BMP/AVIF 图片的子文件夹。"),
        ),
      );
      footer.replaceChildren();
      return;
    }
    const importable = candidates.filter((candidate) => !candidate.imported);
    const allOn = importable.length > 0 && importable.every((candidate) => selected.has(candidate.key));
    const head = h(
      "div",
      { class: "results-head" },
      h("p", {}, `在“${store.activeShelf.name}”中找到 ${candidates.length} 本`, importable.length < candidates.length ? `，其中 ${candidates.length - importable.length} 本已导入` : ""),
      importable.length
        ? h(
            "button",
            {
              type: "button",
              class: "btn plain small",
              onclick: () => {
                if (allOn) selected.clear();
                else importable.forEach((candidate) => selected.add(candidate.key));
                renderResults();
              },
            },
            allOn ? "全不选" : "全选",
          )
        : null,
    );
    const list = h(
      "ul",
      { class: "cand-list" },
      ...candidates.map((candidate) => {
        const box = h("input", {
          type: "checkbox",
          checked: selected.has(candidate.key),
          disabled: candidate.imported,
          "aria-label": `导入《${candidate.title}》`,
        }) as HTMLInputElement;
        box.addEventListener("change", () => {
          if (box.checked) selected.add(candidate.key);
          else selected.delete(candidate.key);
          renderFooter();
        });
        const meta = [
          candidate.kind === "images" ? `${candidate.files.length} 张图片` : "",
          formatSize(candidate.size),
          candidate.dir ? `位置：${candidate.dir}` : "",
        ]
          .filter(Boolean)
          .join("　");
        return h(
          "li",
          { class: `cand${candidate.imported ? " done" : ""}` },
          h(
            "label",
            {},
            box,
            h("span", { class: `kind-tag kind-${candidate.kind}` }, KIND_LABEL[candidate.kind]),
            h(
              "span",
              { class: "cand-text" },
              h("span", { class: "cand-title" }, candidate.title),
              h("small", {}, candidate.imported ? "已在当前书架" : meta),
            ),
          ),
        );
      }),
    );
    results.replaceChildren(head, list);
    renderFooter();
  }

  function renderFooter() {
    const count = candidates.filter((candidate) => selected.has(candidate.key) && !candidate.imported).length;
    footer.replaceChildren(
      h(
        "button",
        { type: "button", class: "btn primary wide", disabled: count === 0, onclick: () => void doImport() },
        count ? `导入 ${count} 本` : "请选择要导入的书",
      ),
    );
  }

  async function doImport() {
    const chosen = candidates.filter((candidate) => selected.has(candidate.key) && !candidate.imported);
    if (!chosen.length || busy) return;
    busy = true;
    const label = h("span", {}, "准备导入…");
    const bar = h("span", { class: "bar-fill", style: "width:0%" });
    footer.replaceChildren(h("div", { class: "import-progress" }, label, h("span", { class: "bar" }, bar)));
    const unlisten = await listen<{ done: number; total: number; title: string }>("import-progress", (event) => {
      const { done, total, title } = event.payload;
      bar.style.width = `${Math.round((done / Math.max(1, total)) * 100)}%`;
      label.textContent = title ? `正在导入（${done + 1}/${total}）：${title}` : "整理中…";
    });
    try {
      const report = await api.importBooks(chosen);
      store.books.push(...report.added);
      store.emit();
      ensureCovers(report.added);
      if (report.failed.length) {
        results.replaceChildren(
          h(
            "div",
            { class: "error-box" },
            h("p", {}, `已导入 ${report.added.length} 本，${report.failed.length} 本失败${report.skipped ? `，跳过 ${report.skipped} 本重复书籍` : ""}：`),
            h("ul", {}, ...report.failed.map((failure) => h("li", {}, `《${failure.title}》：${failure.reason}`))),
            h("button", { type: "button", class: "btn primary", onclick: () => nav("#/") }, "去书架"),
          ),
        );
        footer.replaceChildren();
      } else {
        toast(`已导入 ${report.added.length} 本${report.skipped ? `，跳过 ${report.skipped} 本重复的书` : ""}`);
        nav("#/");
      }
    } catch (e) {
      toast(`导入失败：${errorText(e)}`, "error");
      renderFooter();
    } finally {
      unlisten();
      busy = false;
    }
  }

  if (store.activeShelf) void scanShelf();
  else showNoShelf();

  return () => {
    disposed = true;
  };
}
