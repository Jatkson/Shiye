import { getVersion } from "@tauri-apps/api/app";
import { errorText } from "../api";
import { READING_PRESETS, SHELF_PRESETS } from "../backgrounds";
import { store } from "../store";
import type { Settings } from "../types";
import { h, iconButton, segmented, toast, toggle } from "../ui";
import { backgroundPicker } from "./bgpicker";

export function settingsView(root: HTMLElement, nav: (hash: string) => void): () => void {
  let timer = 0;
  const save = (mut: (s: Settings) => void) => {
    const next = structuredClone(store.settings);
    mut(next);
    store.settings = next;
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      store.saveSettings(next).catch((e) => toast(`保存失败：${errorText(e)}`, "error"));
    }, 250);
  };
  const r = store.settings.reading;
  const version = h("span", {}, "");
  getVersion().then((v) => (version.textContent = v)).catch(() => undefined);

  const rangeRow = (label: string, value: number, min: number, max: number, step: number, fmt: (v: number) => string, set: (s: Settings, v: number) => void) => {
    const out = h("output", {}, fmt(value));
    const input = h("input", { type: "range", min, max, step, value, "aria-label": label }) as HTMLInputElement;
    input.addEventListener("input", () => {
      out.textContent = fmt(Number(input.value));
      save((s) => set(s, Number(input.value)));
    });
    return h("label", { class: "field range-field" }, h("span", { class: "field-label" }, label, out), input);
  };

  const page = h(
    "div",
    { class: "page-view settings-view" },
    h("header", { class: "view-head" }, iconButton("back", "返回书架", () => nav("#/")), h("h1", {}, "设置")),
    h(
      "main",
      { class: "view-body form" },
      h("section", { class: "group" },
        h("h2", {}, "书架背景"),
        backgroundPicker("shelf", store.settings.shelfBackground, SHELF_PRESETS, (bg) => save((s) => (s.shelfBackground = bg)))),
      h("section", { class: "group" },
        h("h2", {}, "阅读背景"),
        h("p", { class: "muted" }, "在阅读页单独改过背景的书，保留它自己的设置。"),
        backgroundPicker("reading", r.background, READING_PRESETS, (bg) => save((s) => (s.reading.background = bg)))),
      h("section", { class: "group" },
        h("h2", {}, "显示方式"),
        segmented("单页或双页", [
          { value: "auto", label: "自动（横屏双页）" },
          { value: "single", label: "单页" },
          { value: "double", label: "双页" },
        ], r.display, (v) => save((s) => (s.reading.display = v))),
        segmented("翻页效果", [
          { value: "curl", label: "仿真翻页" },
          { value: "slide", label: "平移" },
          { value: "none", label: "无动画" },
        ], r.flip, (v) => save((s) => (s.reading.flip = v))),
        segmented("翻页方向", [
          { value: "ltr", label: "向左翻（常规）" },
          { value: "rtl", label: "向右翻（日漫）" },
        ], r.direction, (v) => save((s) => (s.reading.direction = v))),
        toggle("双页时封面单独显示", r.coverAlone, (v) => save((s) => (s.reading.coverAlone = v))),
        toggle("左右页在各半屏居中", r.centerPages, (v) => save((s) => (s.reading.centerPages = v)), "开启后左页在左半屏中央、右页在右半屏中央；关闭后页面靠向书脊。"),
        toggle("显示页码", r.showPageNumber, (v) => save((s) => (s.reading.showPageNumber = v)), "单页在页面正下方居中显示；双页分别在各自页面下方显示。")),
      h("section", { class: "group" },
        h("h2", {}, "EPUB 文字"),
        rangeRow("字号", r.fontSize, 12, 40, 1, (v) => `${v}`, (s, v) => (s.reading.fontSize = v)),
        rangeRow("行距", r.lineHeight, 120, 260, 5, (v) => (v / 100).toFixed(2), (s, v) => (s.reading.lineHeight = v))),
      h("section", { class: "group about" },
        h("h2", {}, "关于拾页"),
        h("p", {}, "版本 ", version),
        h("p", { class: "muted" }, "书架会直接读取你选择的源文件夹；进度、书签、设置和小尺寸封面只保存在本机应用数据目录。拾页不联网、不收集任何信息。")),
    ),
  );
  root.replaceChildren(page);
  return () => {
    window.clearTimeout(timer);
    store.saveSettings(store.settings).catch(() => undefined);
  };
}
