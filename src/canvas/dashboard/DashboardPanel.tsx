import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ActionDetail } from "./ActionDetail";
import { ActionFilters } from "./ActionFilters";
import { ActionList } from "./ActionList";
import type { DashboardAction } from "./actionModel";
import { useDashboardStore } from "./dashboardStore";
import { useDashboardData } from "./useDashboardData";
import { useReviewReport } from "./useReviewReport";
import { animatePanelEnter } from "./dashboardMotion";

// Overlays qui gèrent eux-mêmes Escape : le panneau ne doit pas se fermer par-dessus.
const OVERLAY_SELECTOR = ".confirm-veil, .radial-backdrop, .settings-screen";
const DEFAULT_TOP = 8;
const GAP_BELOW_BANNER = 8;

function isEditable(target: EventTarget | null) {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))
  );
}

function formatTime(at: number | null): string {
  return at === null ? "--:--" : new Date(at).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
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
  const actions = useDashboardStore((s) => s.actions);
  const selectedKey = useDashboardStore((s) => s.selectedKey);
  const select = useDashboardStore((s) => s.select);
  // Recherche dans toute la liste : une action sélectionnée qui se termine reste lisible jusqu'à sa fermeture.
  const selected = actions.find((action) => action.key === selectedKey);
  const progress = useDashboardStore((s) => (selected ? s.threads[selected.key] : undefined));
  const report = useReviewReport(workspaceId, selected?.reportAvailable ? selected.key : undefined);
  const loadFailed = useDashboardStore((s) => s.loadFailed);
  const loadedAt = useDashboardStore((s) => s.loadedAt);
  const lastArchivePath = useDashboardStore((s) => s.lastArchivePath);
  // Le détail vit dans la carte de sa PR : ActionList ne l'appelle que pour l'action sélectionnée.
  const renderDetail = (action: DashboardAction) => (
    <>
      <button type="button" className="dashboard-action-link" onClick={() => select(null)}>
        Fermer le détail
      </button>
      <ActionDetail key={action.key} workspaceId={workspaceId} action={action} progress={progress} report={report} />
    </>
  );
  return (
    <div className="dashboard-panel__body">
      <ActionFilters actions={actions} groupTitles={groupTitles} />
      {loadFailed && (
        <p role="alert" className="dashboard-panel__alert">
          Impossible de charger, dernière mise à jour {formatTime(loadedAt)}
        </p>
      )}
      {lastArchivePath && (
        <p role="status" className="dashboard-panel__archived">
          Correction archivée dans : {lastArchivePath}
        </p>
      )}
      <ActionList groupTitles={groupTitles} renderDetail={renderDetail} />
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
  const [top, setTop] = useState(DEFAULT_TOP);

  useEffect(() => {
    if (!open || !panelRef.current) return;
    animatePanelEnter(panelRef.current);
  }, [open]);

  // Le bandeau de supervision a une hauteur variable : le panneau se pose juste sous son bord bas, pour rester cliquable.
  // La recherche passe par le parent du panneau, car plusieurs boards restent montés.
  useLayoutEffect(() => {
    const panel = panelRef.current;
    const banner = panel?.parentElement?.querySelector<HTMLElement>(".supervision-banner");
    const container = panel?.offsetParent;
    if (!panel || !banner || !(container instanceof HTMLElement)) {
      setTop(DEFAULT_TOP);
      return;
    }
    const place = () => {
      const bottom =
        banner.getBoundingClientRect().bottom - container.getBoundingClientRect().top - container.clientTop;
      setTop(bottom + GAP_BELOW_BANNER);
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(banner);
    return () => observer.disconnect();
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
    <div ref={panelRef} className="dashboard-panel" style={{ top }} role="complementary" aria-label="Tableau de bord">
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
