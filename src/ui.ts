/** 小型界面工具：元素构建、图标、提示、确认框、底部面板。 */

type Attrs = Record<string, string | number | boolean | undefined | null | EventListener>;
type Child = Node | string | null | undefined | false;

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Attrs = {},
  ...children: (Child | Child[])[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith("on") && typeof v === "function") {
      el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
    } else if (k === "class") {
      el.className = String(v);
    } else if (v === true) {
      el.setAttribute(k, "");
    } else {
      el.setAttribute(k, String(v));
    }
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    el.append(typeof c === "string" ? document.createTextNode(c) : c);
  }
  return el;
}

const ICONS: Record<string, string> = {
  plus: "M12 5v14M5 12h14",
  back: "M15 5l-7 7 7 7",
  settings:
    "M4 7h10M18 7h2M4 17h4M12 17h8M16 5v4M10 15v4",
  more: "M6 12h.01M12 12h.01M18 12h.01",
  bookmark: "M7 4h10v16l-5-4-5 4z",
  list: "M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01",
  crop: "M6 2v14a2 2 0 002 2h14M2 6h14a2 2 0 012 2v14",
  folder: "M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z",
  shelf: "M4 4h6v16H4zM14 4h6v16h-6zM4 9h6M14 9h6",
  battery: "M3 8h15v8H3zM19 11h2v2h-2M6 10.5v3",
  file: "M7 3h7l5 5v13H7zM14 3v5h5",
  search: "M11 18a7 7 0 110-14 7 7 0 010 14zM20 20l-4-4",
  close: "M6 6l12 12M18 6L6 18",
  check: "M5 12l5 5L20 7",
  trash: "M5 7h14M10 11v6M14 11v6M7 7l1 13h8l1-13M9 7V4h6v3",
  edit: "M4 20h4L19 9l-4-4L4 16zM14 6l4 4",
  image: "M4 5h16v14H4zM4 15l5-5 4 4 3-3 4 4M15 9h.01",
  single: "M7 4h10v16H7z",
  double: "M3 5h8v14H3zM13 5h8v14h-8z",
  palette: "M12 3a9 9 0 100 18c1 0 1.5-.8 1.5-1.5 0-1.2-1-1.5-1-2.5s.8-1.5 2-1.5H17a4 4 0 004-4c0-4.7-4-8.5-9-8.5zM7.5 11h.01M10 7h.01M15 7h.01",
  refresh: "M20 11a8 8 0 10-2.3 5.7M20 5v6h-6",
  wand: "M4 20L16 8M14 4v2M18 8h2M19 3l-1 1M10 4l.5 1M20 13l-1-.5",
};

export function icon(name: keyof typeof ICONS | string, size = 22): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", "icon");
  const p = document.createElementNS(ns, "path");
  p.setAttribute("d", ICONS[name] ?? "");
  svg.append(p);
  return svg;
}

export function iconButton(name: string, label: string, onClick: (e: MouseEvent) => void, extra = "") {
  const b = h("button", { class: `icon-btn ${extra}`, type: "button", "aria-label": label, title: label });
  b.append(icon(name));
  b.addEventListener("click", onClick);
  return b;
}

let toastTimer = 0;
export function toast(message: string, kind: "info" | "error" = "info", ms = 2600) {
  let el = document.getElementById("toast");
  if (!el) {
    el = h("div", { id: "toast", role: "status", "aria-live": "polite" });
    document.body.append(el);
  }
  el.textContent = message;
  el.className = `toast show ${kind}`;
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el?.classList.remove("show"), kind === "error" ? Math.max(ms, 4500) : ms);
}

/** 模态对话框。返回一个 Promise，按钮点击后 resolve 对应的值。 */
export function dialog<T>(opts: {
  title: string;
  body?: Node | string;
  actions: { label: string; value: T; kind?: "primary" | "danger" | "plain" }[];
  dismissValue: T;
}): Promise<T> {
  return new Promise((resolve) => {
    const prevFocus = document.activeElement as HTMLElement | null;
    const close = (v: T) => {
      overlay.remove();
      document.removeEventListener("keydown", onKey, true);
      prevFocus?.focus?.();
      resolve(v);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        close(opts.dismissValue);
      }
    };
    const buttons = opts.actions.map((a) =>
      h("button", { class: `btn ${a.kind ?? "plain"}`, type: "button", onclick: () => close(a.value) }, a.label),
    );
    const box = h(
      "div",
      { class: "dialog", role: "dialog", "aria-modal": "true", "aria-label": opts.title },
      h("h2", { class: "dialog-title" }, opts.title),
      opts.body ? h("div", { class: "dialog-body" }, opts.body) : null,
      h("div", { class: "dialog-actions" }, buttons),
    );
    const overlay = h("div", { class: "overlay" }, box);
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) close(opts.dismissValue);
    });
    document.addEventListener("keydown", onKey, true);
    document.body.append(overlay);
    (buttons[buttons.length - 1] ?? box).focus();
  });
}

export function confirmDialog(title: string, body: string, okLabel: string, danger = false) {
  return dialog<boolean>({
    title,
    body,
    dismissValue: false,
    actions: [
      { label: "取消", value: false },
      { label: okLabel, value: true, kind: danger ? "danger" : "primary" },
    ],
  });
}

export async function promptDialog(title: string, value: string, okLabel = "保存"): Promise<string | null> {
  const input = h("input", { class: "text-input", type: "text", value, maxlength: 120, "aria-label": title });
  setTimeout(() => {
    input.focus();
    input.select();
  }, 30);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") (input.closest(".dialog")?.querySelector(".btn.primary") as HTMLElement)?.click();
  });
  const ok = await dialog<boolean>({
    title,
    body: input,
    dismissValue: false,
    actions: [
      { label: "取消", value: false },
      { label: okLabel, value: true, kind: "primary" },
    ],
  });
  return ok ? input.value : null;
}

/** 底部面板（手机）/ 右侧面板（宽屏）。 */
export function sheet(
  title: string,
  content: Node,
  onClose?: () => void,
  options: { nativeScroll?: boolean } = {},
): { close: () => void; root: HTMLElement } {
  const prevFocus = document.activeElement as HTMLElement | null;
  const closeBtn = iconButton("close", "关闭", () => close());
  const body = h("div", { class: "sheet-body" }, content);
  const panel = h(
    "section",
    { class: "sheet", role: "dialog", "aria-modal": "true", "aria-label": title },
    h("header", { class: "sheet-head" }, h("h2", {}, title), closeBtn),
    body,
  );
  const overlay = h("div", { class: "overlay sheet-overlay" }, panel);
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      close();
    }
  };
  function close() {
    if (!overlay.isConnected) return;
    overlay.classList.add("closing");
    document.removeEventListener("keydown", onKey, true);
    setTimeout(() => overlay.remove(), 180);
    prevFocus?.focus?.();
    onClose?.();
  }
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) close();
  });
  document.addEventListener("keydown", onKey, true);
  document.body.append(overlay);
  if (!options.nativeScroll) enableTouchDragScroll(body);
  closeBtn.focus();
  return { close, root: panel };
}

/** Android WebView 对 flex 弹层内的嵌套滚动支持不稳定，提供触摸拖动兜底。 */
function enableTouchDragScroll(el: HTMLElement) {
  let drag:
    | {
        id: number;
        x: number;
        y: number;
        top: number;
        lastY: number;
        lastT: number;
        velocity: number;
        locked: boolean;
        moved: boolean;
      }
    | null = null;
  let suppressClick = false;
  let inertiaRaf = 0;

  const stopInertia = () => {
    cancelAnimationFrame(inertiaRaf);
    inertiaRaf = 0;
    el.classList.remove("inertia-scrolling");
  };

  const startInertia = (initialVelocity: number) => {
    stopInertia();
    let velocity = Math.max(-4, Math.min(4, initialVelocity));
    if (Math.abs(velocity) < 0.08) return;
    let last = performance.now();
    el.classList.add("inertia-scrolling");
    const step = (now: number) => {
      const dt = Math.min(32, Math.max(1, now - last));
      last = now;
      const before = el.scrollTop;
      el.scrollTop += velocity * dt;
      velocity *= Math.pow(0.92, dt / 16.67);
      const atEdge = el.scrollTop === before;
      if (Math.abs(velocity) >= 0.02 && !atEdge) {
        inertiaRaf = requestAnimationFrame(step);
      } else {
        stopInertia();
      }
    };
    inertiaRaf = requestAnimationFrame(step);
  };

  el.addEventListener("touchstart", (event) => {
    stopInertia();
    suppressClick = false;
    if (event.touches.length !== 1 || el.scrollHeight <= el.clientHeight + 1) return;
    const target = event.target as HTMLElement;
    if (target.closest("input[type='range'], input[type='color'], .crop-preview")) return;
    const touch = event.touches[0];
    drag = {
      id: touch.identifier,
      x: touch.clientX,
      y: touch.clientY,
      top: el.scrollTop,
      lastY: touch.clientY,
      lastT: performance.now(),
      velocity: 0,
      locked: false,
      moved: false,
    };
  }, { passive: true });

  el.addEventListener("touchmove", (event) => {
    if (!drag || event.touches.length !== 1) return;
    const touch = event.touches[0];
    if (touch.identifier !== drag.id) return;
    const dy = touch.clientY - drag.y;
    const dx = touch.clientX - drag.x;
    if (!drag.locked) {
      if (Math.abs(dy) < 6 || Math.abs(dy) <= Math.abs(dx)) return;
      drag.locked = true;
      el.classList.add("drag-scrolling");
      drag.lastY = touch.clientY;
      drag.lastT = performance.now();
    }
    const now = performance.now();
    const dt = Math.max(1, now - drag.lastT);
    drag.velocity = (drag.lastY - touch.clientY) / dt;
    drag.lastY = touch.clientY;
    drag.lastT = now;
    el.scrollTop = drag.top - dy;
    drag.moved = true;
    suppressClick = true;
    event.preventDefault();
  }, { passive: false });

  const finish = (cancelled = false) => {
    if (!drag) return;
    const velocity = drag.velocity;
    drag = null;
    el.classList.remove("drag-scrolling");
    if (!cancelled) startInertia(velocity);
    if (suppressClick) window.setTimeout(() => (suppressClick = false), 0);
  };
  el.addEventListener("touchend", () => finish(false));
  el.addEventListener("touchcancel", () => finish(true));
  el.addEventListener(
    "click",
    (event) => {
      if (!suppressClick) return;
      suppressClick = false;
      event.preventDefault();
      event.stopImmediatePropagation();
    },
    true,
  );
}

export function formatSize(bytes: number): string {
  if (!bytes) return "";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

export function segmented<T extends string>(
  label: string,
  options: { value: T; label: string }[],
  current: T,
  onChange: (v: T) => void,
): HTMLElement {
  const group = h("div", { class: "segmented", role: "radiogroup", "aria-label": label });
  const render = (cur: T) => {
    group.replaceChildren(
      ...options.map((o) =>
        h(
          "button",
          {
            type: "button",
            role: "radio",
            "aria-checked": String(o.value === cur),
            class: o.value === cur ? "on" : "",
            onclick: () => {
              render(o.value);
              onChange(o.value);
            },
          },
          o.label,
        ),
      ),
    );
  };
  render(current);
  return h("div", { class: "field" }, h("span", { class: "field-label" }, label), group);
}

export function toggle(label: string, checked: boolean, onChange: (v: boolean) => void, hint?: string) {
  const input = h("input", { type: "checkbox", class: "switch", checked });
  input.addEventListener("change", () => onChange(input.checked));
  return h(
    "label",
    { class: "field toggle-field" },
    h("span", { class: "field-text" }, h("span", { class: "field-label" }, label), hint ? h("small", {}, hint) : null),
    input,
  );
}
