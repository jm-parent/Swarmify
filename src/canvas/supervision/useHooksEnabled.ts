import { useEffect, useState } from "react";
import { hooksStatus } from "./hookConfig";

const POLL_INTERVAL_MS = 2000;

// `undefined` tant que l'état n'a pas été lu. Une lecture en échec garde la valeur précédente.
// `poll` à faux : pas de lecture ni de minuterie, pour les cartes qui n'affichent pas l'état.
export function useHooksEnabled(poll = true): boolean | undefined {
  const [enabled, setEnabled] = useState<boolean | undefined>(undefined);

  useEffect(() => {
    if (!poll) return;
    let active = true;
    const read = () => {
      hooksStatus()
        .then((status) => {
          if (active) setEnabled(status.enabled);
        })
        .catch(() => {});
    };

    read();
    const timer = setInterval(read, POLL_INTERVAL_MS);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [poll]);

  return enabled;
}
