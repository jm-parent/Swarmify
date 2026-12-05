// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

const { animate, createMotionPath, stagger } = vi.hoisted(() => ({
  animate: vi.fn(),
  createMotionPath: vi.fn(),
  stagger: vi.fn(),
}));

vi.mock("animejs", () => ({ animate, createMotionPath, stagger }));

import { runSymvibeMotion } from "./symvibeMotion";

function setReducedMotion(reduce: boolean) {
  window.matchMedia = vi.fn().mockReturnValue({ matches: reduce }) as unknown as typeof window.matchMedia;
}

function buildPage() {
  const root = document.createElement("div");
  root.innerHTML = `
    <div class="ds-swarmify-cell"></div>
    <div class="ds-swarmify-cell"></div>
    <div class="ds-agent-grid"><div class="ds-agent-card"></div></div>
    <div class="ds-link-diagram is-active">
      <svg><path class="ds-link-path"></path><circle class="ds-link-signal"></circle></svg>
    </div>`;
  document.body.append(root);
  return root;
}

describe("runSymvibeMotion", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    animate.mockReset();
    createMotionPath.mockReset();
    stagger.mockReset();
    delete (window as { matchMedia?: unknown }).matchMedia;
  });

  it("ne lance aucune animation quand la réduction de mouvement est demandée", () => {
    setReducedMotion(true);
    const root = buildPage();

    const cleanup = runSymvibeMotion(root);

    expect(animate).not.toHaveBeenCalled();
    expect(() => cleanup()).not.toThrow();
  });

  it("lance l'entrée échelonnée et le signal suivant le tracé du lien actif", () => {
    setReducedMotion(false);
    const root = buildPage();
    const path = root.querySelector(".ds-link-path");
    const signal = root.querySelector(".ds-link-signal");
    const motionPath = { translateX: () => 0, translateY: () => 0, rotate: () => 0 };
    createMotionPath.mockReturnValue(motionPath);
    animate.mockImplementation(() => ({ revert: vi.fn() }));

    runSymvibeMotion(root);

    expect(animate).toHaveBeenCalledTimes(2);
    const [entering] = animate.mock.calls[0];
    expect(entering).toHaveLength(3);
    expect(createMotionPath).toHaveBeenCalledWith(path);
    const [target, options] = animate.mock.calls[1];
    expect(target).toBe(signal);
    expect(options).toMatchObject({ ...motionPath, loop: true });
  });

  it("annule chaque animation au nettoyage", () => {
    setReducedMotion(false);
    const root = buildPage();
    const reverts: ReturnType<typeof vi.fn>[] = [];
    animate.mockImplementation(() => {
      const revert = vi.fn();
      reverts.push(revert);
      return { revert };
    });
    createMotionPath.mockReturnValue({});

    const cleanup = runSymvibeMotion(root);
    expect(reverts).toHaveLength(2);
    expect(reverts.some((revert) => revert.mock.calls.length > 0)).toBe(false);

    cleanup();

    for (const revert of reverts) expect(revert).toHaveBeenCalledTimes(1);
  });
});
