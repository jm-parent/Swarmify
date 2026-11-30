import { animate } from "animejs";

const AGENT_NODE = ".react-flow__node-agent";
const DURATION_MS = 420;
const STAGGER_MS = 40;

const running = new WeakMap<HTMLElement, { cancel: () => void }>();

// Position écran des cartes agent, avant une modification du board.
export function snapshotAgents(): Map<HTMLElement, DOMRect> {
  const rects = new Map<HTMLElement, DOMRect>();
  document.querySelectorAll<HTMLElement>(AGENT_NODE).forEach((el) => rects.set(el, el.getBoundingClientRect()));
  return rects;
}

// Décalage dans le repère de la carte (avant zoom) entre son ancienne et sa nouvelle place.
export function localOffset(before: DOMRect, after: DOMRect, zoom: number): { x: number; y: number } {
  return { x: (before.left - after.left) / zoom, y: (before.top - after.top) / zoom };
}

// Après le rendu, chaque carte qui a bougé repart de son ancienne place, puis glisse en décalé.
export function playFlip(before: Map<HTMLElement, DOMRect>) {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  requestAnimationFrame(() => {
    let index = 0;
    for (const [el, from] of before) {
      if (!el.isConnected) continue;
      const to = el.getBoundingClientRect();
      const zoom = to.width / (el.offsetWidth || 1);
      const offset = localOffset(from, to, zoom);
      if (Math.abs(offset.x) < 1 && Math.abs(offset.y) < 1) continue;

      running.get(el)?.cancel();
      const state = { x: offset.x, y: offset.y };
      el.style.translate = `${state.x}px ${state.y}px`;
      const animation = animate(state, {
        x: 0,
        y: 0,
        duration: DURATION_MS,
        delay: index * STAGGER_MS,
        ease: "outExpo",
        onUpdate: () => {
          el.style.translate = `${state.x}px ${state.y}px`;
        },
        onComplete: () => {
          el.style.translate = "";
          running.delete(el);
        },
      });
      running.set(el, animation);
      index++;
    }
  });
}

// Exécute une modification du board et anime les cartes qu'elle déplace.
export function withFlip(change: () => void) {
  const before = snapshotAgents();
  change();
  playFlip(before);
}
