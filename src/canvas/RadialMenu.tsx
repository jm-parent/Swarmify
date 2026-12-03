import { useEffect, useState, type ComponentType, type CSSProperties } from "react";
import { radialOffsets } from "./radialLayout";

export interface RadialItem {
  id: string;
  label: string;
  icon: ComponentType<{ size?: number }>;
  // Absent = bouton sans action : grisé, il ne fait rien au clic.
  onSelect?: () => void;
  // Type de carte mis en avant sur le board pendant le survol.
  highlight?: string;
}

interface RadialMenuProps {
  x: number;
  y: number;
  items: RadialItem[];
  // Anneau ouvert par le bouton central « More ». Absent = pas de bouton utile.
  moreItems?: RadialItem[];
  onClose: () => void;
  onHighlight?: (nodeType: string | null) => void;
}

const RADIUS = 96;
const BUTTON_HALF = 26;
const EDGE_MARGIN = RADIUS + BUTTON_HALF + 8;

// Menu circulaire ouvert au clic droit : les boutons se déploient depuis le centre.
// Menu circulaire ouvert au clic droit : les boutons se déploient depuis le centre.
// « More » ouvre un second anneau ; l'anneau quitté se replie avant de disparaître.
const RING_OUT_MS = 180;

interface RingProps {
  id: string;
  items: RadialItem[];
  leaving?: boolean;
  onClose: () => void;
  // Bouton survolé ou focalisé ; null à la sortie.
  onPreview: (item: RadialItem | null) => void;
}

// Un anneau de boutons : chaque bouton se déploie depuis le centre, décalé de son rang.
function Ring({ id, items, leaving, onClose, onPreview }: RingProps) {
  const offsets = radialOffsets(items.length, RADIUS);
  return (
    <div className={`radial-ring${leaving ? " leaving" : ""}`} data-ring={id}>
      {items.map((item, i) => {
        const Icon = item.icon;
        const { x: dx, y: dy } = offsets[i];
        return (
          <button
            key={item.id}
            type="button"
            className="radial-item"
            aria-label={item.label}
            aria-disabled={!item.onSelect || leaving || undefined}
            style={
              {
                "--dx": `${dx}px`,
                "--dy": `${dy}px`,
                animationDelay: `${i * 25}ms`,
              } as CSSProperties
            }
            onMouseEnter={() => onPreview(item)}
            onMouseLeave={() => onPreview(null)}
            onFocus={() => onPreview(item)}
            onBlur={() => onPreview(null)}
            onClick={() => {
              if (!item.onSelect || leaving) return;
              item.onSelect();
              onClose();
            }}
          >
            <Icon size={20} />
          </button>
        );
      })}
    </div>
  );
}

export function RadialMenu({ x, y, items, moreItems, onClose, onHighlight }: RadialMenuProps) {
  const [inMore, setInMore] = useState(false);
  const [leaving, setLeaving] = useState<{ id: string; items: RadialItem[] } | null>(null);
  const [preview, setPreview] = useState<RadialItem | null>(null);
  const hover = (item: RadialItem | null) => {
    setPreview(item);
    onHighlight?.(item?.highlight ?? null);
  };
  const current = inMore && moreItems ? { id: "more", items: moreItems } : { id: "main", items };

  useEffect(() => {
    if (!leaving) return;
    const timer = window.setTimeout(() => setLeaving(null), RING_OUT_MS);
    return () => window.clearTimeout(timer);
  }, [leaving]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const cx = Math.min(Math.max(x, EDGE_MARGIN), window.innerWidth - EDGE_MARGIN);
  const cy = Math.min(Math.max(y, EDGE_MARGIN), window.innerHeight - EDGE_MARGIN);

  const toggleMore = () => {
    setLeaving({ id: current.id, items: current.items });
    setInMore((v) => !v);
    hover(null);
  };

  return (
    <div
      className="radial-backdrop"
      onMouseDown={onClose}
      onContextMenu={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <div className="radial-hub" style={{ left: cx, top: cy }} onMouseDown={(e) => e.stopPropagation()}>
        {leaving && <Ring id={leaving.id} items={leaving.items} leaving onClose={onClose} onPreview={hover} />}
        <Ring id={current.id} items={current.items} onClose={onClose} onPreview={hover} />
        <button
          type="button"
          className="radial-center"
          aria-label="More"
          aria-pressed={inMore}
          disabled={!moreItems}
          onClick={toggleMore}
        >
          {preview?.label ?? "More"}
        </button>
      </div>
    </div>
  );
}


