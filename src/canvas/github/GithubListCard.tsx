import { useEffect, useState, type FormEvent } from "react";
import { Pencil } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useBoardStore } from "../boardStore";
import { CardFrame } from "../cards/CardFrame";
import type { CardData, GithubKind, GithubRepo } from "../types";
import { listGithubItems, type GithubError, type GithubItem } from "./githubApi";
import { errorMessage } from "./githubList";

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
    <form className="nodrag" onSubmit={submit}>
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
  const repo = data.github?.repo ?? null;
  const state = data.github?.state ?? "open";
  const owner = repo?.owner ?? null;
  const name = repo?.repo ?? null;
  const [editing, setEditing] = useState(false);
  const [listing, setListing] = useState<Listing | null>(null);

  const key = owner !== null && name !== null ? `${kind}:${owner}/${name}:${state}` : null;

  useEffect(() => {
    if (owner === null || name === null) return;
    let cancelled = false;
    const requestKey = `${kind}:${owner}/${name}:${state}`;
    listGithubItems(kind, { owner, repo: name }, state).then(
      (items) => {
        if (!cancelled) setListing({ key: requestKey, items });
      },
      (error: GithubError) => {
        if (!cancelled) setListing({ key: requestKey, error: errorMessage(error) });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [kind, owner, name, state]);

  const current = listing !== null && listing.key === key ? listing : null;
  const showForm = repo === null || editing;

  const renderBody = () => {
    if (current === null) return <p>Chargement…</p>;
    if ("error" in current) return <p role="alert">{current.error}</p>;
    if (current.items.length === 0) return <p>{EMPTY_LABEL[kind]}</p>;
    return (
      <ul>
        {current.items.map((item) => (
          <li key={item.number}>
            <button type="button" className="nodrag" onClick={() => void openUrl(item.url).catch(() => {})}>
              <span>#{item.number}</span> <span>{item.title}</span> <span>{item.state}</span> <span>{item.author}</span>{" "}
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
          <button
            type="button"
            className="nodrag card-refresh"
            aria-label="Changer de repo"
            title="Changer de repo"
            onClick={() => setEditing(true)}
          >
            <Pencil size={13} />
          </button>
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
          <p>
            {owner}/{name}
          </p>
          {renderBody()}
        </>
      )}
    </CardFrame>
  );
}
