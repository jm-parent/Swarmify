import { useEffect, useMemo, useRef, useState } from "react";
import type { UnlistenFn } from "@tauri-apps/api/event";
import { useBoardStore } from "../boardStore";
import { listenCorrectionAlerts, listenCorrectionUpdated, readCorrection } from "../reviews/correction/correctionApi";
import type { CorrectionRecord } from "../reviews/correction/types";
import type { BoardNode } from "../types";

export interface CorrectionRecords {
  // Enregistrements de correction indexés par reviewId. Seules les revues portées par un rapport du canevas sont suivies.
  records: Record<string, CorrectionRecord>;
  // Vrai tant que la dernière lecture de cet espace de travail a échoué ; repasse à faux à la lecture suivante réussie.
  readError: boolean;
}

export function useCorrectionRecords(): CorrectionRecords {
  const workspaceId = useBoardStore((s) => s.workspaceId);
  const nodes = useBoardStore((s) => s.nodes);
  const idsKey = useMemo(() => reportReviewIds(nodes).join("\n"), [nodes]);
  const [records, setRecords] = useState<Record<string, CorrectionRecord>>({});
  // Espace de travail dont la dernière lecture a échoué : l'indicateur ne vaut que pour lui.
  const [readErrorWorkspaceId, setReadErrorWorkspaceId] = useState<string | null>(null);
  const watchedRef = useRef<Set<string>>(new Set());
  const loadedRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    let stopped = false;
    let unlistenUpdated: UnlistenFn | undefined;
    let unlistenAlerts: UnlistenFn | undefined;
    // Un changement d'espace de travail repart de zéro : rien de la lecture précédente ne reste valable.
    loadedRef.current = new Set();
    setRecords((prev) => (Object.keys(prev).length === 0 ? prev : {}));
    listenCorrectionUpdated((next) => {
      if (stopped || !watchedRef.current.has(next.reviewId)) return;
      setRecords((prev) => ({ ...prev, [next.reviewId]: next }));
    }).then(
      (fn) => {
        if (stopped) fn();
        else unlistenUpdated = fn;
      },
      (err: unknown) => console.error("Écoute des corrections impossible :", err),
    );
    listenCorrectionAlerts(({ reviewId }) => {
      if (stopped || !watchedRef.current.has(reviewId)) return;
      readCorrection(workspaceId, reviewId).then(
        (next) => {
          setReadErrorWorkspaceId((prev) => (prev === workspaceId ? null : prev));
          if (!stopped && next && watchedRef.current.has(reviewId)) {
            setRecords((prev) => ({ ...prev, [reviewId]: next }));
          }
        },
        (err: unknown) => {
          console.error("Lecture de la correction impossible :", err);
          if (!stopped && watchedRef.current.has(reviewId)) setReadErrorWorkspaceId(workspaceId);
        },
      );
    }).then(
      (fn) => {
        if (stopped) fn();
        else unlistenAlerts = fn;
      },
      (err: unknown) => console.error("Écoute des alertes de correction impossible :", err),
    );
    return () => {
      stopped = true;
      unlistenUpdated?.();
      unlistenAlerts?.();
    };
  }, [workspaceId]);

  useEffect(() => {
    const ids = idsKey === "" ? [] : idsKey.split("\n");
    const watched = new Set(ids);
    watchedRef.current = watched;
    for (const id of loadedRef.current) {
      if (!watched.has(id)) loadedRef.current.delete(id);
    }
    setRecords((prev) => {
      const kept = Object.keys(prev).filter((id) => watched.has(id));
      if (kept.length === Object.keys(prev).length) return prev;
      return Object.fromEntries(kept.map((id) => [id, prev[id]]));
    });
    for (const id of ids) {
      if (loadedRef.current.has(id)) continue;
      readCorrection(workspaceId, id).then(
        (next) => {
          setReadErrorWorkspaceId((prev) => (prev === workspaceId ? null : prev));
          if (!watchedRef.current.has(id)) return;
          loadedRef.current.add(id);
          if (next) setRecords((prev) => (id in prev ? prev : { ...prev, [id]: next }));
        },
        (err: unknown) => {
          console.error("Lecture de la correction impossible :", err);
          if (watchedRef.current.has(id)) setReadErrorWorkspaceId(workspaceId);
        },
      );
    }
  }, [workspaceId, idsKey]);

  return { records, readError: readErrorWorkspaceId === workspaceId };
}

function reportReviewIds(nodes: BoardNode[]): string[] {
  const ids = new Set<string>();
  for (const node of nodes) {
    const reviewId = node.data.review?.reviewId;
    if (reviewId) ids.add(reviewId);
  }
  return [...ids].sort();
}
