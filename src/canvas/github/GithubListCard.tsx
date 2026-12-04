import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { Pencil, Plus, RefreshCw, Users } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useBoardApi, useBoardStore } from "../boardStore";
import { CardFrame } from "../cards/CardFrame";
import { teamTypeOf } from "../groups/groupOps";
import { RadialMenu, type RadialItem } from "../RadialMenu";
import { assignPrToReviewTeam, REVIEW_TEAM_NAME } from "../reviews/assignReview";
import type { CardData, GithubKind, GithubRepo, GithubStateFilter, PrRef } from "../types";
import { listGithubItems, type GithubError, type GithubItem } from "./githubApi";
import {
  errorMessage,
  FILTER_OPTIONS,
  isStale,
  nextRefreshState,
  type RefreshState,
} from "./githubList";

interface GithubListCardProps {
  id: string;
  data: CardData;
  selected: boolean;
  kind: GithubKind;
}

type Listing = { key: string; items: GithubItem[] } | { key: string; error: string };

const EMPTY_LABEL: Record<GithubKind, string> = {
  issues: "Aucune issue",
  pulls: "Aucune pull request",
};

const STATE_LABEL: Record<string, string> = { OPEN: "ouverte", CLOSED: "fermée", MERGED: "fusionnée" };

const REFRESH_INTERVAL_MS = 300_000;

// Même règle que is_valid_name dans src-tauri/src/github.rs.
const NAME_PATTERN = /^[A-Za-z0-9._-]+$/;

function isValidName(value: string): boolean {
  return NAME_PATTERN.test(value);
}

interface RepoFormProps {
  initial: GithubRepo | null;
  onSubmit: (repo: GithubRepo) => void;
  onCancel?: () => void;
}

function RepoForm({ initial, onSubmit, onCancel }: RepoFormProps) {
  const [owner, setOwner] = useState(initial?.owner ?? "");
  const [name, setName] = useState(initial?.repo ?? "");
  const [error, setError] = useState<string | null>(null);

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const next = { owner: owner.trim(), repo: name.trim() };
    if (!isValidName(next.owner) || !isValidName(next.repo)) {
      setError("Saisis un propriétaire et un dépôt valides (lettres, chiffres, « . », « _ » ou « - »).");
      return;
    }
    onSubmit(next);
  };

  return (
    <form className="nodrag github-form" onSubmit={submit}>
      <label>
        Propriétaire
        <input className="nodrag" value={owner} onChange={(e) => setOwner(e.currentTarget.value)} />
      </label>
      <label>
        Dépôt
        <input className="nodrag" value={name} onChange={(e) => setName(e.currentTarget.value)} />
      </label>
      {error && <p role="alert">{error}</p>}
      <button type="submit" className="nodrag">
        Valider
      </button>
      {onCancel && (
        <button type="button" className="nodrag" onClick={onCancel}>
          Annuler
        </button>
      )}
    </form>
  );
}

export function GithubListCard({ id, data, selected, kind }: GithubListCardProps) {
  const setGithubRepo = useBoardStore((s) => s.setGithubRepo);
  const setGithubState = useBoardStore((s) => s.setGithubState);
  const nodes = useBoardStore((s) => s.nodes);
  const api = useBoardApi();
  const reviewTeams = useMemo(
    () => nodes.filter((n) => n.type === "group" && teamTypeOf(n) === "review"),
    [nodes],
  );
  const repo = data.github?.repo ?? null;
  const state = data.github?.state ?? "open";
  const owner = repo?.owner ?? null;
  const name = repo?.repo ?? null;
  const [editing, setEditing] = useState(false);
  const [listing, setListing] = useState<Listing | null>(null);
  const [refreshState, setRefreshState] = useState<RefreshState>("running");
  const [reloadTick, setReloadTick] = useState(0);
  const [assignMenu, setAssignMenu] = useState<{ x: number; y: number; pr: PrRef } | null>(null);
  const requestIdRef = useRef(0);

  const createTeamAndAssign = (pr: PrRef) => {
    const card = api.getState().nodes.find((n) => n.id === id);
    const position = card ? { x: card.position.x + (card.width ?? 0) + 40, y: card.position.y } : undefined;
    const groupId = api.getState().createGroup({ name: REVIEW_TEAM_NAME, role: "reviewers", teamType: "review", position });
    void assignPrToReviewTeam(api, groupId, pr);
  };

  const assignItems = (pr: PrRef): RadialItem[] => [
    ...reviewTeams.map((team) => ({
      id: team.id,
      label: team.data.title,
      icon: Users,
      onSelect: () => void assignPrToReviewTeam(api, team.id, pr),
    })),
    { id: "create-review-team", label: "Créer équipe Review", icon: Plus, onSelect: () => createTeamAndAssign(pr) },
  ];

  const key = owner !== null && name !== null ? `${kind}:${owner}/${name}:${state}` : null;

  useEffect(() => {
    const requestId = ++requestIdRef.current;
    if (owner === null || name === null) return;
    const requestKey = `${kind}:${owner}/${name}:${state}`;
    listGithubItems(kind, { owner, repo: name }, state).then(
      (items) => {
        if (isStale(requestId, requestIdRef.current)) return;
        setListing({ key: requestKey, items });
        setRefreshState((s) => nextRefreshState(s, { type: "success" }));
      },
      (error: GithubError) => {
        if (isStale(requestId, requestIdRef.current)) return;
        setListing({ key: requestKey, error: errorMessage(error) });
        setRefreshState((s) => nextRefreshState(s, { type: "error", kind: error.kind }));
      },
    );
  }, [kind, owner, name, state, reloadTick]);

  useEffect(() => {
    if (refreshState !== "running") return;
    const timer = setInterval(() => setReloadTick((t) => t + 1), REFRESH_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [refreshState]);

  const refreshNow = () => {
    setRefreshState((s) => nextRefreshState(s, { type: "manual" }));
    setReloadTick((t) => t + 1);
  };

  const current = listing !== null && listing.key === key ? listing : null;
  const showForm = repo === null || editing;

  const renderBody = () => {
    if (current === null) return <p role="status" className="github-status">Chargement…</p>;
    if ("error" in current) return <p role="alert" className="github-error">{current.error}</p>;
    if (current.items.length === 0)
      return (
        <p role="status" className="github-status">
          {EMPTY_LABEL[kind]}
        </p>
      );
    return (
      <ul className="github-list">
        {current.items.map((item) => (
          <li key={item.number}>
            <button
              type="button"
              className="nodrag github-item"
              onClick={() => void openUrl(item.url).catch(() => {})}
              onContextMenu={(e) => {
                if (kind !== "pulls" || owner === null || name === null) return;
                e.preventDefault();
                e.stopPropagation();
                setAssignMenu({ x: e.clientX, y: e.clientY, pr: { owner, repo: name, number: item.number } });
              }}
            >
              <span>#{item.number}</span> <span>{item.title}</span>{" "}
              <span>{STATE_LABEL[item.state] ?? item.state}</span> <span>{item.author}</span>{" "}
              <span>{new Date(item.updatedAt).toLocaleDateString()}</span>
            </button>
          </li>
        ))}
      </ul>
    );
  };

  return (
    <CardFrame
      id={id}
      data={data}
      selected={selected}
      headerAction={
        repo !== null && !editing ? (
          <div className="card-actions">
            <button
              type="button"
              className="nodrag card-refresh"
              aria-label="Actualiser"
              title="Actualiser"
              onClick={refreshNow}
            >
              <RefreshCw size={13} />
            </button>
            <button
              type="button"
              className="nodrag card-refresh"
              aria-label="Changer de repo"
              title="Changer de repo"
              onClick={() => setEditing(true)}
            >
              <Pencil size={13} />
            </button>
          </div>
        ) : undefined
      }
    >
      {showForm ? (
        <RepoForm
          initial={repo}
          onSubmit={(next) => {
            setGithubRepo(id, next);
            setEditing(false);
          }}
          onCancel={repo !== null ? () => setEditing(false) : undefined}
        />
      ) : (
        <>
          <p className="github-repo">
            {owner}/{name}
          </p>
          <select
            className="nodrag github-filter"
            aria-label="Filtre d'état"
            value={state}
            onChange={(e) => setGithubState(id, e.currentTarget.value as GithubStateFilter)}
          >
            {FILTER_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          {renderBody()}
        </>
      )}
      {assignMenu !== null &&
        createPortal(
          <RadialMenu
            x={assignMenu.x}
            y={assignMenu.y}
            items={assignItems(assignMenu.pr)}
            onClose={() => setAssignMenu(null)}
          />,
          document.body,
        )}
    </CardFrame>
  );
}
