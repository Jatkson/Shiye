export const ZOOM_MIN = 1;
export const ZOOM_MAX = 4;

export interface ViewportSize {
  w: number;
  h: number;
}

export interface ZoomTransform {
  scale: number;
  x: number;
  y: number;
}

export function clampZoom(scale: number): number {
  if (!Number.isFinite(scale)) return ZOOM_MIN;
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, scale));
}

export function clampPan(
  x: number,
  y: number,
  scale: number,
  viewport: ViewportSize,
): Pick<ZoomTransform, "x" | "y"> {
  const maxX = Math.max(0, (viewport.w * clampZoom(scale) - viewport.w) / 2);
  const maxY = Math.max(0, (viewport.h * clampZoom(scale) - viewport.h) / 2);
  return {
    x: Math.min(maxX, Math.max(-maxX, Number.isFinite(x) ? x : 0)),
    y: Math.min(maxY, Math.max(-maxY, Number.isFinite(y) ? y : 0)),
  };
}

/**
 * 围绕视口内的一个屏幕坐标缩放，并返回更新后的平移量。
 * focal 使用相对视口左上角的坐标。
 */
export function scaleAroundFocal(
  current: ZoomTransform,
  nextScale: number,
  focal: { x: number; y: number },
  viewport: ViewportSize,
): ZoomTransform {
  const scale = clampZoom(nextScale);
  const fx = focal.x - viewport.w / 2;
  const fy = focal.y - viewport.h / 2;
  const x = fx - ((fx - current.x) / current.scale) * scale;
  const y = fy - ((fy - current.y) / current.scale) * scale;
  return { scale, ...clampPan(x, y, scale, viewport) };
}
