export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 4;
export const RESET_ZOOM = 1;
export const FIT_PADDING_PX = 80;
export const JUMP_PADDING_PX = 200;

export function animationDuration(ms: number): number {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : ms;
}

export function formatZoom(zoom: number): string {
  return `${Math.round(zoom * 100)} %`;
}
