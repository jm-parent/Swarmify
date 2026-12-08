import { animate, stagger, type JSAnimation } from "animejs";

const PANEL_MS = 280;
const ROW_MS = 320;
const ROW_STAGGER_MS = 40;
const PROGRESS_MS = 450;
const DETAIL_MS = 300;

// Sans matchMedia (jsdom), le mouvement est autorisé.
function prefersReducedMotion(): boolean {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches === true;
}

export function animatePanelEnter(element: HTMLElement): JSAnimation | undefined {
  if (prefersReducedMotion()) return undefined;
  return animate(element, {
    opacity: [0, 1],
    translateX: [16, 0],
    duration: PANEL_MS,
    ease: "outCubic",
  });
}

// Le délai est un stagger anime.js v4 : chaque ligne part ROW_STAGGER_MS après la précédente.
export function animateRowsEnter(elements: HTMLElement[]): JSAnimation | undefined {
  if (prefersReducedMotion() || elements.length === 0) return undefined;
  return animate(elements, {
    opacity: [0, 1],
    translateY: [8, 0],
    duration: ROW_MS,
    delay: stagger(ROW_STAGGER_MS),
    ease: "outCubic",
  });
}

export function animateDetailEnter(element: HTMLElement): JSAnimation | undefined {
  if (prefersReducedMotion()) return undefined;
  return animate(element, {
    opacity: [0, 1],
    translateY: [12, 0],
    duration: DETAIL_MS,
    ease: "outCubic",
  });
}

// progress est une fraction 0..1, bornée ici. Anime scaleX (transform) : l'élément doit avoir transform-origin à gauche.
export function animateStepProgress(element: HTMLElement, progress: number): JSAnimation | undefined {
  if (prefersReducedMotion()) return undefined;
  return animate(element, {
    scaleX: Math.min(1, Math.max(0, progress)),
    duration: PROGRESS_MS,
    ease: "outCubic",
  });
}
