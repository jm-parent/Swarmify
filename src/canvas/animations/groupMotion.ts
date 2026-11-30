import { animate } from "animejs";

// Groupes créés pendant cette session : seuls ceux-là jouent l'apparition, pas ceux chargés depuis le fichier.
const freshGroups = new Set<string>();

export function markFreshGroup(id: string) {
  freshGroups.add(id);
}

export function takeFreshGroup(id: string): boolean {
  return freshGroups.delete(id);
}

function reducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function nodeElement(id: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(id)}"]`);
}

export function nodeElements(ids: string[]): HTMLElement[] {
  return ids.map(nodeElement).filter((el): el is HTMLElement => el !== null);
}

// Création : la bordure se trace, puis les agents apparaissent un à un.
export function playGroupIntro(frame: HTMLElement, trace: SVGRectElement, agents: HTMLElement[]) {
  if (reducedMotion()) return;
  frame.classList.add("intro");
  const line = { offset: 1 };
  animate(line, {
    offset: 0,
    duration: 650,
    ease: "inOutSine",
    onUpdate: () => {
      trace.style.strokeDashoffset = String(line.offset);
    },
    onComplete: () => {
      frame.classList.remove("intro");
    },
  });
  agents.forEach((el, i) => {
    el.style.opacity = "0";
    el.style.setProperty("scale", "0.9");
    const state = { t: 0 };
    animate(state, {
      t: 1,
      duration: 320,
      delay: 300 + i * 90,
      ease: "outQuad",
      onUpdate: () => {
        el.style.opacity = String(state.t);
        el.style.setProperty("scale", String(0.9 + 0.1 * state.t));
      },
      onComplete: () => {
        el.style.opacity = "";
        el.style.removeProperty("scale");
      },
    });
  });
}

// Suppression : les cartes concernées se contractent et s'estompent, puis l'action est exécutée.
export function animateOut(elements: HTMLElement[], onDone: () => void) {
  if (reducedMotion() || elements.length === 0) {
    onDone();
    return;
  }
  const state = { t: 0 };
  animate(state, {
    t: 1,
    duration: 220,
    ease: "inQuad",
    onUpdate: () => {
      for (const el of elements) {
        el.style.opacity = String(1 - state.t);
        el.style.setProperty("scale", String(1 - 0.05 * state.t));
      }
    },
    onComplete: onDone,
  });
}
