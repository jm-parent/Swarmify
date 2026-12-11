import { useEffect, useState } from "react";
import { errorMessage } from "../canvas/images";
import { hooksStatus, installHooks, uninstallHooks } from "../canvas/supervision/hookConfig";
import { getArchiveDir, setArchiveDir } from "./archiveDirConfig";
import { loadOrchestratorModel, saveOrchestratorModel, type OrchestratorModel } from "./orchestratorModelConfig";

const ORCHESTRATOR_MODEL_OPTIONS: { value: OrchestratorModel; label: string }[] = [
  { value: "claude-haiku-5.5", label: "Haiku 5.5" },
  { value: "claude-sonnet-5.5", label: "Sonnet 5.5" },
  { value: "claude-opus-5.5", label: "Opus 5.5" },
];

async function readEnabled(): Promise<boolean> {
  return (await hooksStatus()).enabled;
}

export function SettingsScreen({ onClose }: { onClose: () => void }) {
  const [enabled, setEnabled] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [archiveDraft, setArchiveDraft] = useState("");
  const [archiveSaving, setArchiveSaving] = useState(false);
  // Tant que le dossier actuel n'est pas lu, enregistrer enverrait une saisie vide et effacerait la configuration.
  const [archiveLoaded, setArchiveLoaded] = useState(false);
  const [orchestratorModel, setOrchestratorModel] = useState<OrchestratorModel>("claude-sonnet-5.5");
  const [orchestratorSaving, setOrchestratorSaving] = useState(false);
  const [orchestratorLoaded, setOrchestratorLoaded] = useState(false);

  useEffect(() => {
    let active = true;
    readEnabled()
      .then((value) => {
        if (active) setEnabled(value);
      })
      .catch((err: unknown) => {
        if (active) setError(errorMessage(err));
      });
    getArchiveDir()
      .then((value) => {
        if (active) {
          setArchiveDraft(value);
          setArchiveLoaded(true);
        }
      })
      .catch((err: unknown) => {
        if (active) setError(errorMessage(err));
      });
    loadOrchestratorModel()
      .then((value) => {
        if (active) {
          setOrchestratorModel(value);
          setOrchestratorLoaded(true);
        }
      })
      .catch((err: unknown) => {
        if (active) setError(errorMessage(err));
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    // Phase de capture : Escape ferme seulement l'écran, sans atteindre le Board (qui vide la sélection).
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onClose]);

  // En cas d'échec, l'interrupteur garde la dernière valeur confirmée : on relit l'état après chaque tentative.
  const toggle = async (next: boolean) => {
    setPending(true);
    setError(null);
    try {
      // Le backend signale les échecs dans le rapport (claude/codex/copilot à "error"), sans rejeter l'appel.
      const report = await (next ? installHooks() : uninstallHooks());
      if (report.claude === "error" || report.codex === "error" || report.copilot === "error") {
        setError(report.messages.join(" ") || "Échec de l'installation des hooks.");
      }
    } catch (err) {
      setError(errorMessage(err));
    }
    try {
      setEnabled(await readEnabled());
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  };

  const saveArchiveDir = async () => {
    setArchiveSaving(true);
    setError(null);
    try {
      setArchiveDraft(await setArchiveDir(archiveDraft));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setArchiveSaving(false);
    }
  };

  const saveOrchestratorModelSetting = async () => {
    setOrchestratorSaving(true);
    setError(null);
    try {
      await saveOrchestratorModel(orchestratorModel);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setOrchestratorSaving(false);
    }
  };

  return (
    <div className="settings-screen" role="dialog" aria-modal="true" aria-labelledby="settings-title">
      <div className="settings-panel">
        <header className="settings-head">
          <h2 id="settings-title">Réglages</h2>
          <button type="button" aria-label="Fermer" onClick={onClose}>
            ×
          </button>
        </header>
        <label className="settings-toggle">
          <input
            type="checkbox"
            role="switch"
            checked={enabled}
            disabled={pending}
            onChange={(e) => void toggle(e.currentTarget.checked)}
          />
          Hooks de supervision
        </label>
        <div className="settings-field">
          <label htmlFor="archive-dir">Dossier d'archive</label>
          <div className="settings-field-row">
            <input
              id="archive-dir"
              type="text"
              value={archiveDraft}
              disabled={archiveSaving || !archiveLoaded}
              onChange={(e) => setArchiveDraft(e.currentTarget.value)}
            />
            <button type="button" aria-label="Enregistrer le dossier d'archives" disabled={archiveSaving || !archiveLoaded} onClick={() => void saveArchiveDir()}>
              Enregistrer
            </button>
          </div>
        </div>
        <div className="settings-field">
          <label htmlFor="orchestrator-model">Modèle de l'orchestrateur</label>
          <div className="settings-field-row">
            <select
              id="orchestrator-model"
              value={orchestratorModel}
              disabled={orchestratorSaving || !orchestratorLoaded}
              onChange={(e) => setOrchestratorModel(e.currentTarget.value as OrchestratorModel)}
            >
              {ORCHESTRATOR_MODEL_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={orchestratorSaving || !orchestratorLoaded}
              aria-label="Enregistrer le modèle de l'orchestrateur"
              onClick={() => void saveOrchestratorModelSetting()}
            >
              Enregistrer
            </button>
          </div>
        </div>
        {error && <p className="settings-error" role="alert">{error}</p>}
      </div>
    </div>
  );
}
