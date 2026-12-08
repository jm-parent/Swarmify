import { useEffect, useRef } from "react";
import { ActionList } from "./ActionList";
import { useDashboardStore } from "./dashboardStore";
import { useDashboardData } from "./useDashboardData";
import { animatePanelEnter } from "./dashboardMotion";

// Overlays qui gèrent eux-mêmes Escape : le panneau ne doit pas se fermer par-dessus.
const OVERLAY_SELECTOR = ".confirm-veil, .radial-backdrop, .settings-screen";

function isEditable(target: EventTarget | null) {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))
  );
}

// Monté seulement panneau ouvert : le hook (polling, réinitialisation) ne tourne jamais pour un panneau fermé.
function DashboardBody({
  workspaceId,
  groupTitles,
}: {
  workspaceId: string;
  groupTitles: ReadonlyMap<string, string>;
}) {
  useDashboardData(workspaceId);
  return (
    <div className="dashboard-panel__body">
      <ActionList groupTitles={groupTitles} />
    </div>
  );
}

// Panneau latéral non modal : le canvas reste visible et utilisable derrière.
export function DashboardPanel({
  workspaceId,
  groupTitles,
}: {
  workspaceId: string;
  groupTitles: ReadonlyMap<string, string>;
}) {
  const open = useDashboardStore((s) => s.open);
  const setOpen = useDashboardStore((s) => s.setOpen);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open || !panelRef.current) return;
    animatePanelEnter(panelRef.current);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    // Phase de capture : Escape ferme seulement le panneau, sans atteindre le Board (qui vide la sélection).
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || isEditable(e.target) || document.querySelector(OVERLAY_SELECTOR)) return;
      e.stopPropagation();
      setOpen(false);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [open, setOpen]);

  if (!open) return null;

  return (
    <div ref={panelRef} className="dashboard-panel" role="complementary" aria-label="Tableau de bord">
      <header className="dashboard-panel__head">
        <h2 className="dashboard-panel__title">Tableau de bord</h2>
        <button
          type="button"
          className="dashboard-panel__close"
          aria-label="Fermer le tableau de bord"
          title="Fermer le tableau de bord"
          onClick={() => setOpen(false)}
        >
          ×
        </button>
      </header>
      <DashboardBody workspaceId={workspaceId} groupTitles={groupTitles} />
    </div>
  );
}
