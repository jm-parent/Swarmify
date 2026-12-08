import { useEffect } from "react";
import { ActionList } from "./ActionList";
import { useDashboardStore } from "./dashboardStore";
import { useDashboardData } from "./useDashboardData";

// Monté seulement panneau ouvert : le hook (polling, réinitialisation) ne tourne jamais pour un panneau fermé.
function DashboardBody({ workspaceId }: { workspaceId: string }) {
  useDashboardData(workspaceId);
  return (
    <div className="dashboard-panel__body">
      <ActionList />
    </div>
  );
}

// Panneau latéral non modal : le canvas reste visible et utilisable derrière.
export function DashboardPanel({ workspaceId }: { workspaceId: string }) {
  const open = useDashboardStore((s) => s.open);
  const setOpen = useDashboardStore((s) => s.setOpen);

  useEffect(() => {
    if (!open) return;
    // Phase de capture : Escape ferme seulement le panneau, sans atteindre le Board (qui vide la sélection).
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      setOpen(false);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [open, setOpen]);

  if (!open) return null;

  return (
    <div className="dashboard-panel" role="complementary" aria-label="Tableau de bord">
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
      <DashboardBody workspaceId={workspaceId} />
    </div>
  );
}
