import { useEffect, useState } from "react";
import { errorMessage } from "../canvas/images";
import { hooksStatus, installHooks, uninstallHooks } from "../canvas/supervision/hookConfig";

async function readEnabled(): Promise<boolean> {
  return (await hooksStatus()).enabled;
}

export function SettingsScreen({ onClose }: { onClose: () => void }) {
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
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  // En cas d'échec, l'interrupteur garde la dernière valeur confirmée : on relit l'état après chaque tentative.
  const toggle = async (next: boolean) => {
    setPending(true);
    setError(null);
    try {
      await (next ? installHooks() : uninstallHooks());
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
        {error && <p className="settings-error" role="alert">{error}</p>}
      </div>
    </div>
  );
}
