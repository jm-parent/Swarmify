import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { XYPosition } from "@xyflow/react";
import { useBoardApi } from "./boardStore";
import { ROLE_LABELS } from "./cards/GroupCard";
import { DEFAULT_GROUP_NAME, GROUP_ROLES } from "./groups/groupOps";
import { PROVIDERS, useCliStatus } from "./providers";
import type { AgentPreset } from "./terminal/launch";
import type { GroupRole } from "./types";

const MAX_AGENTS = 12;
const DEFAULT_COUNT = 3;

const PRESET_LABELS: Record<AgentPreset, string> = {
  shell: "Shell seul",
  claude: "Claude Code",
  codex: "Codex",
  copilot: "Copilot CLI",
};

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

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const setCount = (n: number) => {
    const next = Math.min(MAX_AGENTS, Math.max(1, n));
    setSlots((prev) => Array.from({ length: next }, (_, i) => prev[i] ?? fallback));
  };

  const setSlot = (index: number, preset: AgentPreset) =>
    setSlots((prev) => prev.map((p, i) => (i === index ? preset : p)));

  const fillAll = (preset: AgentPreset) => setSlots((prev) => prev.map(() => preset));

  const trimmed = name.trim();
  const canCreate = trimmed.length > 0;
  const count = slots.length;

  const createEmpty = () => {
    store.getState().createGroup({ name: trimmed, role, position });
    onClose();
  };

  const createWithAgents = () => {
    store.getState().createGroupWithAgents({ name: trimmed, role, position, presets: slots });
    onClose();
  };

  return createPortal(
    <div className="confirm-veil" onMouseDown={onClose}>
      <div
        className="composer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="composer-title"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <h2 id="composer-title" className="composer-title">Nouveau groupe</h2>
        <label className="composer-field">
          <span>Nom</span>
          <input value={name} onChange={(e) => setName(e.currentTarget.value)} autoFocus />
        </label>
        <div className="composer-roles" role="group" aria-label="Rôle">
          {GROUP_ROLES.map((r) => (
            <button
              key={r}
              type="button"
              className="composer-role"
              aria-pressed={role === r}
              onClick={() => setRole(r)}
            >
              {ROLE_LABELS[r]}
            </button>
          ))}
        </div>
        <div className="composer-count">
          <span>Agents</span>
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
          <select
            className="composer-fill"
            aria-label="Tout remplir"
            value=""
            onChange={(e) => fillAll(e.currentTarget.value as AgentPreset)}
          >
            <option value="">Tout remplir</option>
            {choices.map((c) => (
              <option key={c} value={c}>
                {PRESET_LABELS[c]}
              </option>
            ))}
          </select>
        </div>
        <ul className="composer-slots">
          {slots.map((preset, i) => (
            <li key={i}>
              <span className="composer-slot-index">{i + 1}</span>
              <select
                aria-label={`CLI de l'agent ${i + 1}`}
                value={preset}
                onChange={(e) => setSlot(i, e.currentTarget.value as AgentPreset)}
              >
                {choices.map((c) => (
                  <option key={c} value={c}>
                    {PRESET_LABELS[c]}
                  </option>
                ))}
              </select>
            </li>
          ))}
        </ul>
        <div className="composer-actions">
          <button type="button" className="composer-secondary" disabled={!canCreate} onClick={createEmpty}>
            Créer vide
          </button>
          <button type="button" className="composer-primary" disabled={!canCreate} onClick={createWithAgents}>
            Créer {count} agent{count > 1 ? "s" : ""}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
