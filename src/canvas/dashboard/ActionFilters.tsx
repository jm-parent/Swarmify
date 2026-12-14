import { useId } from "react";
import { groupKeyOf, type DashboardAction, type DashboardActionStatus } from "./actionModel";
import { useDashboardStore } from "./dashboardStore";

const STATUS_OPTIONS: readonly DashboardActionStatus[] = ["en attente", "en cours", "terminée", "en erreur", "PR fermée"];

// Mêmes libellés que STATUS_LABEL de ActionList.tsx.
const STATUS_LABEL: Record<DashboardActionStatus, string> = {
  "en attente": "En attente",
  "en cours": "En cours",
  terminée: "Terminée",
  "en erreur": "En erreur",
  "PR fermée": "PR fermée",
};

interface FilterOption<T extends string> {
  value: T;
  label: string;
}

// La valeur courante reste proposée même si aucune action ne la porte plus, pour que le select reste fidèle au store.
function deriveOptions(values: readonly string[], current: string, labelOf: (value: string) => string): FilterOption<string>[] {
  const distinct = new Set(values);
  if (current !== "all") distinct.add(current);
  return Array.from(distinct)
    .map((value) => ({ value, label: labelOf(value) }))
    .sort((a, b) => a.label.localeCompare(b.label, "fr"));
}

function FilterSelect<T extends string>({
  id,
  label,
  allLabel,
  value,
  options,
  onChange,
}: {
  id: string;
  label: string;
  allLabel: string;
  value: T | "all";
  options: FilterOption<T>[];
  onChange: (value: T | "all") => void;
}) {
  return (
    <div className="dashboard-filters__field">
      <label className="dashboard-filters__label" htmlFor={id}>
        {label}
      </label>
      <select
        id={id}
        className="dashboard-filters__select"
        value={value}
        onChange={(e) => onChange(e.target.value as T | "all")}
      >
        <option value="all">{allLabel}</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  );
}

export function ActionFilters({
  actions,
  groupTitles,
}: {
  actions: DashboardAction[];
  groupTitles: ReadonlyMap<string, string>;
}) {
  const filters = useDashboardStore((s) => s.filters);
  const setFilters = useDashboardStore((s) => s.setFilters);
  const idPrefix = useId();

  const repoOptions = deriveOptions(
    actions.map((action) => `${action.prRef.owner}/${action.prRef.repo}`),
    filters.repo,
    (repo) => repo,
  );
  const groupOptions = deriveOptions(
    actions.map(groupKeyOf),
    filters.group,
    (groupId) => (groupId === "" ? "Sans groupe" : (groupTitles.get(groupId) ?? groupId)),
  );

  return (
    <div className="dashboard-filters" role="group" aria-label="Filtrer les actions">
      <FilterSelect
        id={`${idPrefix}-status`}
        label="Statut"
        allLabel="Tous les statuts"
        value={filters.status}
        options={STATUS_OPTIONS.map((status) => ({ value: status, label: STATUS_LABEL[status] }))}
        onChange={(status) => setFilters({ status })}
      />
      <FilterSelect
        id={`${idPrefix}-repo`}
        label="Dépôt"
        allLabel="Tous les dépôts"
        value={filters.repo}
        options={repoOptions}
        onChange={(repo) => setFilters({ repo })}
      />
      <FilterSelect
        id={`${idPrefix}-group`}
        label="Groupe"
        allLabel="Tous les groupes"
        value={filters.group}
        options={groupOptions}
        onChange={(group) => setFilters({ group })}
      />
    </div>
  );
}
