import { easeOutCubic } from "./layout";

/**
 * 仿真翻页：一张“书页”以书脊为轴做 3D 翻转。
 * - 双页向后翻：右页绕左边（书脊）翻到左边；向前翻：左页绕右边（书脊）翻到右边。
 * - 单页：页面绕左边缘翻走 / 翻回。
 * 支持手指拖动（setProgress）、松手后继续或回弹（play），以及连续快速翻页时立即结束上一次（finish）。
 */
export interface TurnSpec {
  book: HTMLElement;
  /** 书页所在区域（相对 book 的 left/width） */
  left: number;
  width: number;
  height: number;
  /** 旋转轴：页面左边或右边 */
  origin: "left" | "right";
  from: number;
  to: number;
  front: HTMLElement;
  back: HTMLElement;
  /** 翻页过程中被揭开的区域（用于投影） */
  revealLeft: number;
  revealWidth: number;
  onCommit: () => void;
  onCancel: () => void;
}

export class Turn {
  private leaf: HTMLElement;
  private frontShade: HTMLElement;
  private backShade: HTMLElement;
  private cast: HTMLElement;
  private progress = 0;
  private raf = 0;
  private done = false;
  private resolveRun: (() => void) | null = null;

  constructor(private s: TurnSpec) {
    const leaf = document.createElement("div");
    leaf.className = `leaf origin-${s.origin}`;
    leaf.style.left = `${s.left}px`;
    leaf.style.width = `${s.width}px`;
    leaf.style.height = `${s.height}px`;
    const front = document.createElement("div");
    front.className = "face front";
    front.append(s.front);
    this.frontShade = document.createElement("div");
    this.frontShade.className = `shade shade-${s.origin}`;
    front.append(this.frontShade);
    const back = document.createElement("div");
    back.className = "face back";
    back.append(s.back);
    this.backShade = document.createElement("div");
    this.backShade.className = `shade shade-${s.origin === "left" ? "right" : "left"}`;
    back.append(this.backShade);
    leaf.append(front, back);
    this.cast = document.createElement("div");
    this.cast.className = "cast";
    this.cast.style.left = `${s.revealLeft}px`;
    this.cast.style.width = `${s.revealWidth}px`;
    s.book.append(this.cast, leaf);
    this.leaf = leaf;
    this.apply();
  }

  private apply() {
    const angle = this.s.from + (this.s.to - this.s.from) * this.progress;
    this.leaf.style.transform = `rotateY(${angle}deg)`;
    const a = Math.abs(angle) % 360;
    const fold = Math.sin((Math.min(a, 180) * Math.PI) / 180); // 0 → 1 → 0
    // 正面越接近竖直越暗，背面刚翻过来时较暗、落下后变亮
    this.frontShade.style.opacity = String(a <= 90 ? fold * 0.55 : 0);
    this.backShade.style.opacity = String(a > 90 ? fold * 0.5 : 0);
    this.cast.style.opacity = String(fold * 0.6);
  }

  setProgress(p: number) {
    if (this.done) return;
    this.progress = Math.min(1, Math.max(0, p));
    this.apply();
  }

  getProgress() {
    return this.progress;
  }

  /** 从当前进度动画到 target（1 = 完成翻页，0 = 回弹），duration 为整页时长 */
  play(target: 0 | 1, duration: number): Promise<void> {
    cancelAnimationFrame(this.raf);
    if (this.done) return Promise.resolve();
    const start = this.progress;
    const dist = Math.abs(target - start);
    const total = Math.max(60, duration * dist);
    const t0 = performance.now();
    return new Promise<void>((resolve) => {
      this.resolveRun = resolve;
      const step = (now: number) => {
        const t = Math.min(1, (now - t0) / total);
        this.progress = start + (target - start) * easeOutCubic(t);
        this.apply();
        if (t < 1) {
          this.raf = requestAnimationFrame(step);
        } else {
          this.end(target === 1);
        }
      };
      this.raf = requestAnimationFrame(step);
    });
  }

  /** 立即结束（快速连续翻页时使用） */
  finish(commit = true) {
    cancelAnimationFrame(this.raf);
    this.end(commit);
  }

  get finished() {
    return this.done;
  }

  private end(commit: boolean) {
    if (this.done) return;
    this.done = true;
    // 先把页面元素放回静态位置，再移除翻页层，避免闪烁
    if (commit) this.s.onCommit();
    else this.s.onCancel();
    this.leaf.remove();
    this.cast.remove();
    const r = this.resolveRun;
    this.resolveRun = null;
    r?.();
  }
}
