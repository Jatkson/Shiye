import { api, errorText } from "../api";
import { backgroundImageUrl, type Preset } from "../backgrounds";
import type { Background } from "../types";
import { h, icon, toast } from "../ui";

/** 背景选择：预设色板、自定义颜色、自选图片。 */
export function backgroundPicker(
  target: "shelf" | "reading",
  current: Background,
  presets: Preset[],
  onChange: (bg: Background) => void,
): HTMLElement {
  let cur = { ...current };
  const wrap = h("div", { class: "bg-picker", role: "radiogroup", "aria-label": target === "shelf" ? "书架背景" : "阅读背景" });

  const render = () => {
    const swatches = presets.map((p) =>
      h(
        "button",
        {
          type: "button",
          role: "radio",
          class: `swatch${cur.kind === "preset" && cur.value === p.name ? " on" : ""}`,
          "aria-checked": String(cur.kind === "preset" && cur.value === p.name),
          style: `--sw:${p.color};--sw-ink:${p.ink}`,
          onclick: () => set({ kind: "preset", value: p.name }),
        },
        h("span", { class: "swatch-chip" }, "文"),
        h("span", { class: "swatch-label" }, p.label),
      ),
    );
    const colorInput = h("input", {
      type: "color",
      value: cur.kind === "color" ? cur.value : presets[0].color.toLowerCase(),
      "aria-label": "自定义颜色",
    }) as HTMLInputElement;
    colorInput.addEventListener("change", () => set({ kind: "color", value: colorInput.value.toLowerCase() }));
    const colorBtn = h(
      "label",
      { class: `swatch custom${cur.kind === "color" ? " on" : ""}`, style: cur.kind === "color" ? `--sw:${cur.value}` : "" },
      h("span", { class: "swatch-chip" }, icon("palette", 18)),
      h("span", { class: "swatch-label" }, "自选颜色"),
      colorInput,
    );
    const imgChip = h("span", { class: "swatch-chip" }, icon("image", 18));
    if (cur.kind === "image") {
      backgroundImageUrl(cur.value)
        .then((u) => {
          imgChip.style.backgroundImage = `url("${u}")`;
          imgChip.replaceChildren();
        })
        .catch(() => undefined);
    }
    const imgBtn = h(
      "button",
      {
        type: "button",
        class: `swatch custom${cur.kind === "image" ? " on" : ""}`,
        onclick: async () => {
          try {
            const name = await api.chooseBackground(target);
            if (name) set({ kind: "image", value: name });
          } catch (e) {
            toast(`无法使用这张图片：${errorText(e)}`, "error");
          }
        },
      },
      imgChip,
      h("span", { class: "swatch-label" }, "选择图片"),
    );
    wrap.replaceChildren(...swatches, colorBtn, imgBtn);
  };
  const set = (bg: Background) => {
    cur = bg;
    render();
    onChange(bg);
  };
  render();
  return wrap;
}
