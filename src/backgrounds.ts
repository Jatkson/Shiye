import { api } from "./api";
import type { Background } from "./types";

export interface Preset {
  name: string;
  label: string;
  color: string;
  /** 该背景上的文字颜色 */
  ink: string;
  tone: "light" | "dark";
}

/** 阅读背景预设 */
export const READING_PRESETS: Preset[] = [
  { name: "paper", label: "素纸", color: "#F3F3EF", ink: "#23262A", tone: "light" },
  { name: "sepia", label: "旧书", color: "#E9DFC9", ink: "#3B3226", tone: "light" },
  { name: "sage", label: "护眼", color: "#D7E4D3", ink: "#21301F", tone: "light" },
  { name: "dusk", label: "暮色", color: "#30353B", ink: "#D6D9D4", tone: "dark" },
  { name: "night", label: "夜读", color: "#000000", ink: "#A9ADA8", tone: "dark" },
];

/** 书架背景预设 */
export const SHELF_PRESETS: Preset[] = [
  { name: "slate", label: "石青", color: "#2F5D7C", ink: "#EEF2F0", tone: "dark" },
  { name: "linen", label: "青灰纸", color: "#E7EAE6", ink: "#1E2227", tone: "light" },
  { name: "walnut", label: "胡桃木", color: "#4A3A2E", ink: "#F1E9DF", tone: "dark" },
  { name: "ink", label: "墨夜", color: "#171A1E", ink: "#D9DCD6", tone: "dark" },
  { name: "moss", label: "苔绿", color: "#3E5246", ink: "#EAF0EA", tone: "dark" },
];

export function luminance(hex: string): number {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return 1;
  const n = parseInt(m[1], 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}

const urlCache = new Map<string, string>();

export async function backgroundImageUrl(name: string): Promise<string> {
  const hit = urlCache.get(name);
  if (hit) return hit;
  const buf = await api.readBackground(name);
  const url = URL.createObjectURL(new Blob([buf]));
  urlCache.set(name, url);
  return url;
}

export interface ResolvedBg {
  color: string;
  ink: string;
  tone: "light" | "dark";
  image: string | null;
}

export async function resolveBackground(bg: Background, presets: Preset[]): Promise<ResolvedBg> {
  if (bg.kind === "color") {
    const dark = luminance(bg.value) < 0.22;
    return { color: bg.value, ink: dark ? "#E6E8E3" : "#1F2328", tone: dark ? "dark" : "light", image: null };
  }
  if (bg.kind === "image") {
    try {
      const image = await backgroundImageUrl(bg.value);
      return { color: "#3A3F44", ink: "#F2F3EF", tone: "dark", image };
    } catch {
      // 图片丢失时退回第一个预设
    }
  }
  const p = presets.find((x) => x.name === bg.value) ?? presets[0];
  return { color: p.color, ink: p.ink, tone: p.tone, image: null };
}

/** 把背景应用到元素上（设置 CSS 变量）。 */
export function applyBackground(el: HTMLElement, r: ResolvedBg, prefix: string) {
  el.style.setProperty(`--${prefix}-bg`, r.color);
  el.style.setProperty(`--${prefix}-ink`, r.ink);
  el.style.setProperty(`--${prefix}-image`, r.image ? `url("${r.image}")` : "none");
  el.dataset.tone = r.tone;
  el.classList.toggle("has-image", !!r.image);
}
