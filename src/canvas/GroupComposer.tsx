import { useCallback, useEffect, useState, type ComponentType, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import type { XYPosition } from "@xyflow/react";
import { Terminal, X } from "lucide-react";
import { useBoardApi } from "./boardStore";
import { ROLE_LABELS } from "./cards/GroupCard";
import { DEFAULT_GROUP_NAME, GROUP_ROLES } from "./groups/groupOps";
import { PROVIDERS, useCliStatus } from "./providers";
import type { AgentPreset } from "./terminal/launch";
import type { GroupRole } from "./types";

const MAX_AGENTS = 12;
const DEFAULT_COUNT = 3;

interface PresetMeta {
  label: string;
  Logo: ComponentType<{ size?: number }>;
  // Teinte selon DESIGN.md : orange pour Claude, indigo pour Codex, neutre sinon.
  tone: "claude" | "codex" | "neutral";
}

function ShellLogo({ size }: { size?: number }) {
  return <Terminal size={size} />;
}

const SHELL_META: PresetMeta = { label: "Shell seul", Logo: ShellLogo, tone: "neutral" };

function presetMeta(preset: AgentPreset): PresetMeta {
  if (preset === "shell") return SHELL_META;
  const provider = PROVIDERS.find((p) => p.id === preset);
  if (!provider) return SHELL_META;
  const tone = preset === "claude" ? "claude" : preset === "codex" ? "codex" : "neutral";
  return { label: provider.label, Logo: provider.Logo, tone };
}

interface GroupComposerProps {
  position: XYPosition;
  onClose: () => void;
}

// Étape entre le clic sur « Groupe » et la création : nom, rôle, puis un CLI par agent.
export function GroupComposer({ position, onClose }: GroupComposerProps) {
  const store = useBoardApi();
  const cliStatus = useCliStatus();
  const installed = PROVIDERS.filter((p) => cliStatus?.[p.binary]?.installed).map((p) => p.id);
  const choices: AgentPreset[] = installed.length > 0 ? installed : ["shell"];
  const fallback = choices.includes("copilot") ? "copilot" : choices[0];

  const [name, setName] = useState(DEFAULT_GROUP_NAME);
  const [role, setRole] = useState<GroupRole>("general");
  const [slots, setSlots] = useState<AgentPreset[]>(() => Array.from({ length: DEFAULT_COUNT }, () => fallback));
  const [closing, setClosing] = useState(false);

  // La fermeture joue le fondu avant de démonter le composeur.
  const close = useCallback(() => {
    if (closing) return;
    setClosing(true);
    window.setTimeout(onClose, 160);
  }, [closing, onClose]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close]);

  const setCount = (n: number) => {
    const next = Math.min(MAX_AGENTS, Math.max(1, n));
    setSlots((prev) => Array.from({ length: next }, (_, i) => prev[i] ?? fallback));
  };

  // Un clic sur une tuile passe au CLI suivant de la liste.
  const cycleSlot = (index: number) =>
    setSlots((prev) =>
      prev.map((p, i) => {
        if (i !== index) return p;
        const at = choices.indexOf(p);
        return choices[(at + 1) % choices.length];
      }),
    );

  const fillAll = (preset: AgentPreset) => setSlots((prev) => prev.map(() => preset));

  const trimmed = name.trim();
  const canCreate = trimmed.length > 0;
  const count = slots.length;

  const createEmpty = () => {
    store.getState().createGroup({ name: trimmed, role, position });
    close();
  };

  const createWithAgents = () => {
    store.getState().createGroupWithAgents({ name: trimmed, role, position, presets: slots });
    close();
  };

  return createPortal(
    <div className={`confirm-veil composer-veil${closing ? " closing" : ""}`} onMouseDown={close}>
      <div
        className={`composer${closing ? " closing" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-label="Nouveau groupe"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="composer-head">
          <label className="composer-title-field">
            <span className="composer-dot" style={{ background: `var(--role-${role})` }} aria-hidden="true" />
            <input
              className="composer-title"
              value={name}
              onChange={(e) => setName(e.currentTarget.value)}
              autoFocus
              aria-label="Nom du groupe"
            />
          </label>
          <button type="button" className="card-close" aria-label="Fermer" title="Fermer" onClick={close}>
            <X size={12} />
          </button>
        </div>

        <div className="composer-roles" role="group" aria-label="Rôle">
          {GROUP_ROLES.map((r) => (
            <button key={r} type="button" className="composer-role" aria-pressed={role === r} onClick={() => setRole(r)}>
              <span className="composer-dot" style={{ background: `var(--role-${r})` }} aria-hidden="true" />
              {ROLE_LABELS[r]}
            </button>
          ))}
        </div>

        <div role="separator" className="composer-divider" />

        <div className="composer-fill-row">
          <span className="composer-label">Tout remplir</span>
          <div className="composer-logos" role="group" aria-label="Tout remplir">
            {choices.map((c) => {
              const meta = presetMeta(c);
              const Logo = meta.Logo;
              return (
                <button
                  key={c}
                  type="button"
                  className={`composer-logo ${meta.tone}`}
                  aria-label={`Tout remplir avec ${meta.label}`}
                  title={`Tout remplir avec ${meta.label}`}
                  onClick={() => fillAll(c)}
                >
                  <Logo size={16} />
                </button>
              );
            })}
          </div>
        </div>

        <ul className="composer-slots">
          {slots.map((preset, i) => {
            const meta = presetMeta(preset);
            const Logo = meta.Logo;
            return (
              <li key={i}>
                <button
                  type="button"
                  className={`composer-tile ${meta.tone}`}
                  style={{ "--i": i } as CSSProperties}
                  aria-label={`Agent ${i + 1} : ${meta.label}, changer de CLI`}
                  title="Cliquer pour changer de CLI"
                  onClick={() => cycleSlot(i)}
                >
                  <Logo size={22} />
                  <span className="composer-tile-label">{meta.label}</span>
                </button>
              </li>
            );
          })}
        </ul>

        <div role="separator" className="composer-divider" />

        <div className="composer-footer">
          <div className="composer-count">
            <button type="button" aria-label="Retirer un agent" disabled={count <= 1} onClick={() => setCount(count - 1)}>
              −
            </button>
            <span className="composer-count-value">{count}</span>
            <button
              type="button"
              aria-label="Ajouter un agent"
              disabled={count >= MAX_AGENTS}
              onClick={() => setCount(count + 1)}
            >
              +
            </button>
          </div>
          <div className="composer-actions">
            <button type="button" className="composer-secondary" disabled={!canCreate} onClick={createEmpty}>
              Groupe vide
            </button>
            <button type="button" className="composer-primary" disabled={!canCreate} onClick={createWithAgents}>
              Créer {count} agent{count > 1 ? "s" : ""}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
