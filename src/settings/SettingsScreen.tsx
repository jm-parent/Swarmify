import { useEffect, useState } from "react";
import { errorMessage } from "../canvas/images";
import { hooksStatus, installHooks, uninstallHooks } from "../canvas/supervision/hookConfig";

async function readEnabled(): Promise<boolean> {
  return (await hooksStatus()).enabled;
}

export function SettingsScreen({
  onClose,
  onOpenDesignSystem,
}: {
  onClose: () => void;
  onOpenDesignSystem: () => void;
}) {
  const [enabled, setEnabled] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    readEnabled()
      .then((value) => {
        if (active) setEnabled(value);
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
        <button type="button" className="publication-button" onClick={onOpenDesignSystem}>
          Design system
        </button>
        {error && <p className="settings-error" role="alert">{error}</p>}
      </div>
    </div>
  );
}
