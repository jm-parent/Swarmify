import { useEffect, useMemo, useRef, useState } from "react";
import type { UnlistenFn } from "@tauri-apps/api/event";
import { useBoardStore } from "../boardStore";
import { listReviews } from "../persistence";
import { listenCorrectionAlerts, listenCorrectionUpdated, readCorrection } from "../reviews/correction/correctionApi";
import type { CorrectionRecord } from "../reviews/correction/types";
import type { BoardNode } from "../types";

export interface CorrectionRecords {
  // Enregistrements de correction indexés par reviewId. Seules les revues portées par un rapport du canevas sont suivies.
  records: Record<string, CorrectionRecord>;
  // Vrai tant qu'une lecture d'un rapport suivi, ou une écoute, a échoué dans cet espace de travail et n'a pas été rétablie.
  readError: boolean;
}

// Par espace de travail, la liste des éléments en échec (identifiants de revue ou noms d'écoute).
type FailureMap = Record<string, readonly string[]>;

const NO_REVIEW_IDS: string[] = [];

function setFailure(prev: FailureMap, workspaceId: string, item: string, failed: boolean): FailureMap {
  const current = prev[workspaceId] ?? [];
  if (current.includes(item) === failed) return prev;
  return { ...prev, [workspaceId]: failed ? [...current, item] : current.filter((x) => x !== item) };
}

export function useCorrectionRecords(): CorrectionRecords {
  const workspaceId = useBoardStore((s) => s.workspaceId);
  const nodes = useBoardStore((s) => s.nodes);
  const nodeReviewIds = useMemo(() => reportReviewIds(nodes), [nodes]);
  const boardKey = nodeReviewIds.join("\n");
  const [listedReviews, setListedReviews] = useState<{ workspaceId: string; ids: string[] }>();
  const listedIds = listedReviews?.workspaceId === workspaceId ? listedReviews.ids : NO_REVIEW_IDS;
  // Les reviews de la liste restent suivies même sans carte sur le canevas : retirer une carte ne doit pas perdre l'alerte.
  const reviewIds = useMemo(() => [...new Set([...nodeReviewIds, ...listedIds])].sort(), [nodeReviewIds, listedIds]);
  const watchedIds = useMemo(() => new Set(reviewIds), [reviewIds]);
  const idsKey = reviewIds.join("\n");
  const [records, setRecords] = useState<Record<string, CorrectionRecord>>({});
  const [readFailures, setReadFailures] = useState<FailureMap>({});
  const [listenFailures, setListenFailures] = useState<FailureMap>({});
  const [listFailures, setListFailures] = useState<FailureMap>({});
  const watchedRef = useRef<Set<string>>(new Set());
  const loadedRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    let stopped = false;
    listReviews(workspaceId).then(
      (reviews) => {
        if (stopped) return;
        setListedReviews({ workspaceId, ids: reviews.map((review) => review.reviewId) });
        setListFailures((prev) => setFailure(prev, workspaceId, "reviews", false));
      },
      (err: unknown) => {
        console.error("Liste des revues impossible :", err);
        if (!stopped) setListFailures((prev) => setFailure(prev, workspaceId, "reviews", true));
      },
    );
    return () => {
      stopped = true;
    };
  }, [workspaceId, boardKey]);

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
        setListenFailures((prev) => setFailure(prev, workspaceId, "updated", false));
        if (stopped) fn();
        else unlistenUpdated = fn;
      },
      (err: unknown) => {
        console.error("Écoute des corrections impossible :", err);
        setListenFailures((prev) => setFailure(prev, workspaceId, "updated", true));
      },
    );
    listenCorrectionAlerts(({ reviewId }) => {
      if (stopped || !watchedRef.current.has(reviewId)) return;
      readCorrection(workspaceId, reviewId).then(
        (next) => {
          setReadFailures((prev) => setFailure(prev, workspaceId, reviewId, false));
          if (!stopped && next && watchedRef.current.has(reviewId)) {
            setRecords((prev) => ({ ...prev, [reviewId]: next }));
          }
        },
        (err: unknown) => {
          console.error("Lecture de la correction impossible :", err);
          if (!stopped && watchedRef.current.has(reviewId)) {
            setReadFailures((prev) => setFailure(prev, workspaceId, reviewId, true));
          }
        },
      );
    }).then(
      (fn) => {
        setListenFailures((prev) => setFailure(prev, workspaceId, "alerts", false));
        if (stopped) fn();
        else unlistenAlerts = fn;
      },
      (err: unknown) => {
        console.error("Écoute des alertes de correction impossible :", err);
        setListenFailures((prev) => setFailure(prev, workspaceId, "alerts", true));
      },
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
          setReadFailures((prev) => setFailure(prev, workspaceId, id, false));
          if (!watchedRef.current.has(id)) return;
          loadedRef.current.add(id);
          if (next) setRecords((prev) => (id in prev ? prev : { ...prev, [id]: next }));
        },
        (err: unknown) => {
          console.error("Lecture de la correction impossible :", err);
          if (watchedRef.current.has(id)) setReadFailures((prev) => setFailure(prev, workspaceId, id, true));
        },
      );
    }
  }, [workspaceId, idsKey]);

  const readError =
    (readFailures[workspaceId] ?? []).some((id) => watchedIds.has(id)) ||
    (listenFailures[workspaceId] ?? []).length > 0 ||
    (listFailures[workspaceId] ?? []).length > 0;
  return { records, readError };
}

function reportReviewIds(nodes: BoardNode[]): string[] {
  const ids = new Set<string>();
  for (const node of nodes) {
    const reviewId = node.data.review?.reviewId;
    if (reviewId) ids.add(reviewId);
  }
  return [...ids].sort();
}
