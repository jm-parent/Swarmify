import { animate, createMotionPath, stagger } from "animejs";

// Effets Symvibe pilotés par anime.js : entrée échelonnée des cellules et des cartes, signal qui parcourt le lien actif.
// Renvoie la fonction qui annule ces animations et rend les styles d'origine.
export function runSymvibeMotion(root: HTMLElement): () => void {
  if (typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    return () => undefined;
  }

  const animations: { revert(): unknown }[] = [];

  const entering = root.querySelectorAll<HTMLElement>(".ds-swarmify-cell, .ds-agent-grid .ds-agent-card");
  if (entering.length > 0) {
    animations.push(
      animate(entering, { opacity: [0, 1], translateY: [14, 0], delay: stagger(45), duration: 650, ease: "outExpo" }),
    );
  }

  // Le signal est un cercle à l'origine du SVG : le tracé renvoie des coordonnées absolues, donc anime.js le place directement.
  root.querySelectorAll<SVGCircleElement>(".ds-link-signal").forEach((signal) => {
    const path = signal.closest("svg")?.querySelector<SVGPathElement>(".ds-link-path");
    if (!path) return;
    animations.push(animate(signal, { ...createMotionPath(path), duration: 2400, ease: "linear", loop: true }));
  });

  return () => animations.forEach((animation) => animation.revert());
}
