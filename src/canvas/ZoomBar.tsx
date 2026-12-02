import { Panel, useReactFlow, useViewport } from "@xyflow/react";
import { viewHistory } from "./viewHistory";
import { useReorganizeWorkspace } from "./useReorganizeWorkspace";
import { animationDuration, FIT_PADDING_PX, formatZoom, RESET_ZOOM } from "./zoom";

export function ZoomBar() {
  const { zoom } = useViewport();
  const { zoomTo, fitView, getViewport, setViewport } = useReactFlow();
  const reorganize = useReorganizeWorkspace();
  const saved = viewHistory((s) => s.saved);

  const restore = () => {
    const view = viewHistory.getState().take();
    if (view) setViewport(view, { duration: animationDuration(200) });
  };

  return (
    <Panel position="bottom-right" className="zoom-bar" aria-label="Contrôles de zoom">
      <span className="zoom-value">{formatZoom(zoom)}</span>
      {saved && (
        <button type="button" title="Revenir à la vue précédente" onClick={restore}>
          Retour
        </button>
      )}
      <button
        type="button"
        onClick={() => {
          viewHistory.getState().remember(getViewport());
          zoomTo(RESET_ZOOM, { duration: animationDuration(200) });
        }}
      >
        100 %
      </button>
      <button
        type="button"
        onClick={() => {
          viewHistory.getState().remember(getViewport());
          fitView({ padding: FIT_PADDING_PX, duration: animationDuration(200) });
        }}
      >
        Ajuster
      </button>
      <button type="button" onClick={() => reorganize()}>
        Réorganiser
      </button>
    </Panel>
  );
}
