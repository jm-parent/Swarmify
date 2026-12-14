import type { XYPosition } from "@xyflow/react";
import { logAgentLine, reviveRetiredLog } from "../canvas/agentLog";
import { makePersonId } from "../canvas/agentNames";
import type { BoardStore } from "../canvas/boardStore";
import { DEFAULT_GROUP_NAME, DEFAULT_GROUP_SIZE, GROUP_ROLES, listGroups } from "../canvas/groups/groupOps";
import { resultsFolder } from "../canvas/reviews/correction/devCards";
import type { AgentPreset } from "../canvas/terminal/launch";
import type { BoardNode, GroupRole } from "../canvas/types";
import { getCommand, registerCommand, type CommandDefinition, type Target } from "./registry";

// Moitié de la taille par défaut d'une carte : la carte est centrée sur la vue, comme dans la barre d'ajout.
const HALF_CARD = { x: 140, y: 100 };

export interface ChatContext {
  store: BoardStore;
  screenCenter: () => XYPosition;
  fitView: () => void;
  resetZoom: () => void;
  centerOn: (cardId: string, zoom?: number) => void;
  setZoom: (zoom: number) => void;
  reorganize: () => boolean;
  openImagePicker: () => void;
}

function cardPosition(ctx: ChatContext): XYPosition {
  const center = ctx.screenCenter();
  return { x: center.x - HALF_CARD.x, y: center.y - HALF_CARD.y };
}

interface CreateAgentArgs {
  provider: AgentPreset;
  name?: string;
  group?: string;
}

interface CreateCardArgs {
  kind: "note" | "kanban" | "image";
}

interface MoveCameraArgs {
  target?: "fit" | "reset";
  target_id?: string;
  zoom?: number;
}

// Plage du contrat action-registry, plus étroite que MIN_ZOOM du canevas.
const CHAT_ZOOM_MIN = 0.22;
const CHAT_ZOOM_MAX = 1;

// Idempotent : le module peut être rechargé à chaud, et le registre refuse les doublons.
function register<A, C>(def: CommandDefinition<A, C>) {
  if (!getCommand(def.name)) registerCommand(def);
}

register<CreateAgentArgs, ChatContext>({
  name: "create_agent",
  description:
    "Crée un agent dans la vue courante. provider : claude, codex, copilot ou shell. name : nom optionnel. group : nom ou rang d'un groupe existant, optionnel.",
  args: [
    { name: "provider", type: "enum", required: true, values: ["claude", "codex", "copilot", "shell"], description: "CLI de l'agent" },
    { name: "name", type: "string", required: false, description: "Nom affiché sur la carte" },
    { name: "group", type: "string", required: false, description: "Nom ou rang du groupe d'accueil" },
  ],
  resolve: ({ group }, ctx) => {
    if (!group) return { ok: true };
    const found = groupsNamed(ctx, group);
    if (found.length === 0) throw new Error(`Groupe introuvable : « ${group} ».`);
    if (found.length > 1) {
      return { ok: false, candidates: found.map((n) => ({ id: n.id, label: n.data.title, kind: "group" as const })) };
    }
    return { ok: true };
  },
  run: ({ provider, name, group }, ctx) => {
    const [target] = group ? groupsNamed(ctx, group) : [];
    const displayName = name?.trim();
    const takenIds = ctx.store
      .getState()
      .nodes.filter((n) => n.type === "agent")
      .map((n) => n.data.personId ?? makePersonId(n.data.title));
    const id = ctx.store.getState().addCard("agent", cardPosition(ctx));
    ctx.store.getState().updateCard(id, {
      ...(displayName
        ? { title: displayName, displayName, personId: makePersonId(displayName, takenIds), assignment: "libre" as const }
        : {}),
      terminal: { shell: "powershell", preset: provider, cwd: "", sessionId: crypto.randomUUID() },
    });
    if (target) ctx.store.getState().addAgentToGroup(id, target.id);
    return { name: "create_agent", status: "done", message: `Agent créé (${provider}).`, cardId: id };
  },
});

register<CreateCardArgs, ChatContext>({
  name: "create_card",
  description:
    "Ajoute une carte note, kanban ou image dans la vue courante. kind : note, kanban ou image (ouvre le sélecteur de fichiers).",
  args: [{ name: "kind", type: "enum", required: true, values: ["note", "kanban", "image"], description: "Type de carte" }],
  run: ({ kind }, ctx) => {
    if (kind === "image") {
      ctx.openImagePicker();
      return { name: "create_card", status: "done", message: "Sélecteur d'image ouvert." };
    }
    const id = ctx.store.getState().addCard(kind, cardPosition(ctx));
    return { name: "create_card", status: "done", message: `Carte ${kind} ajoutée.`, cardId: id };
  },
});

register<MoveCameraArgs, ChatContext>({
  name: "move_camera",
  description:
    "Change la vue. target : fit pour ajuster tout le contenu, reset pour revenir à 100 %. target_id : centre la vue sur cette carte. zoom : niveau de zoom entre 0,22 et 1, seul ou avec target_id. Ne modifie pas le board.",
  args: [
    { name: "target", type: "enum", required: false, values: ["fit", "reset"], description: "Cadrage demandé" },
    { name: "target_id", type: "string", required: false, description: "Identifiant de la carte à centrer" },
    { name: "zoom", type: "number", required: false, description: "Niveau de zoom, de 0,22 à 1" },
  ],
  run: ({ target, target_id, zoom }, ctx) => {
    if (zoom !== undefined && (zoom < CHAT_ZOOM_MIN || zoom > CHAT_ZOOM_MAX)) {
      return { name: "move_camera", status: "failed", message: "Zoom hors de la plage 0,22 à 1." };
    }
    if (zoom !== undefined && target !== undefined) {
      return { name: "move_camera", status: "failed", message: "Le zoom ne se combine pas avec fit ou reset." };
    }
    if (target_id !== undefined) {
      if (!ctx.store.getState().nodes.some((n) => n.id === target_id)) {
        return { name: "move_camera", status: "target_missing", message: `Carte introuvable : ${target_id}.` };
      }
      ctx.centerOn(target_id, zoom);
      return { name: "move_camera", status: "done", message: "Vue centrée sur la carte." };
    }
    if (target === undefined && zoom === undefined) {
      return { name: "move_camera", status: "failed", message: "Indique target, target_id ou zoom." };
    }
    if (zoom !== undefined) {
      ctx.setZoom(zoom);
      return { name: "move_camera", status: "done", message: `Zoom à ${Math.round(zoom * 100)} %.` };
    }
    if (target === "fit") ctx.fitView();
    else ctx.resetZoom();
    return { name: "move_camera", status: "done", message: target === "fit" ? "Vue ajustée." : "Zoom à 100 %." };
  },
});

register<Record<string, never>, ChatContext>({
  name: "reorganize",
  description: "Réorganise le workspace en grille : chaque groupe forme un bloc, les cartes hors groupe un bloc à part.",
  args: [],
  run: (_args, ctx) => {
    const changed = ctx.reorganize();
    return { name: "reorganize", status: "done", message: changed ? "Workspace réorganisé." : "Rien à réorganiser." };
  },
});

const MAX_AGENTS = 12;
const CLI_ORDER = ["copilot", "claude", "codex", "shell"] as const;

// Transforme « 2 copilot, 1 claude » en liste d'agents, dans l'ordre des CLI, plafonnée à 12.
function presetsFrom(counts: Partial<Record<AgentPreset, number>>): AgentPreset[] {
  const presets: AgentPreset[] = [];
  for (const preset of CLI_ORDER) {
    const n = Math.max(0, Math.round(counts[preset] ?? 0));
    for (let i = 0; i < n; i++) presets.push(preset);
  }
  return presets.slice(0, MAX_AGENTS);
}

const CLI_COUNT_ARGS = [
  { name: "copilot", type: "number", required: false, description: "Nombre d'agents Copilot CLI" },
  { name: "claude", type: "number", required: false, description: "Nombre d'agents Claude Code" },
  { name: "codex", type: "number", required: false, description: "Nombre d'agents Codex" },
  { name: "shell", type: "number", required: false, description: "Nombre de shells seuls" },
] as const;

// Nom d'abord ; sans nom correspondant, un entier désigne le rang dans listGroups (1 pour le premier).
function groupsNamed(ctx: ChatContext, name: string) {
  const nodes = ctx.store.getState().nodes;
  const wanted = name.trim().toLowerCase();
  const byName = nodes.filter((n) => n.type === "group" && n.data.title.trim().toLowerCase() === wanted);
  if (byName.length > 0 || !/^\d+$/.test(wanted)) return byName;
  const group = listGroups(nodes)[Number(wanted) - 1];
  return group ? [group] : [];
}

interface CreateGroupArgs extends Partial<Record<AgentPreset, number>> {
  name?: string;
  role?: GroupRole;
}

interface AddAgentsArgs extends Partial<Record<AgentPreset, number>> {
  group: string;
}

register<CreateGroupArgs, ChatContext>({
  name: "create_group",
  description:
    "Crée un groupe au centre de la vue avec des agents. Donne un nombre par CLI : copilot, claude, codex, shell (0 à 12 agents au total). Pour un groupe mixte, donne tous les CLI dans la même commande.",
  args: [
    { name: "name", type: "string", required: false, description: "Nom du groupe (Nouveau groupe si absent)" },
    { name: "role", type: "enum", required: false, values: GROUP_ROLES, description: "Rôle du groupe" },
    ...CLI_COUNT_ARGS,
  ],
  run: ({ name, role, ...counts }, ctx) => {
    const title = name?.trim() || DEFAULT_GROUP_NAME;
    const center = ctx.screenCenter();
    const presets = presetsFrom(counts);
    const groupId = ctx.store.getState().createGroupWithAgents({
      name: title,
      role: role ?? "general",
      presets,
      position: { x: center.x - DEFAULT_GROUP_SIZE.width / 2, y: center.y - DEFAULT_GROUP_SIZE.height / 2 },
    });
    return {
      name: "create_group",
      status: "done",
      message: `Groupe « ${title} » créé avec ${presets.length} agent${presets.length > 1 ? "s" : ""}.`,
      cardId: groupId,
    };
  },
});

interface AgentIdArgs {
  agent_id: string;
}

function agentCard(ctx: ChatContext, id: string) {
  return ctx.store.getState().nodes.find((n) => n.id === id && n.type === "agent");
}

// Retirer la carte démonte AgentCard, dont le nettoyage arrête la session PTY.
register<AgentIdArgs, ChatContext>({
  name: "close_agent",
  description: "Ferme un agent : arrête sa session puis retire sa carte. agent_id : identifiant de la carte agent.",
  args: [{ name: "agent_id", type: "string", required: true, description: "Identifiant de la carte agent" }],
  requiresConfirmation: ({ agent_id }, ctx) => {
    const card = agentCard(ctx, agent_id);
    return card ? [{ id: card.id, label: card.data.title, kind: "agent" }] : null;
  },
  run: ({ agent_id }, ctx) => {
    if (!agentCard(ctx, agent_id)) {
      return { name: "close_agent", status: "target_missing", message: `Agent introuvable : ${agent_id}.` };
    }
    ctx.store.getState().removeCard(agent_id);
    return { name: "close_agent", status: "done", message: "Agent fermé." };
  },
});

interface CardIdArgs {
  card_id: string;
}

// Le panneau d'agents fait partie du workspace : le chat ne le retire pas.
function deletableCard(ctx: ChatContext, id: string) {
  return ctx.store.getState().nodes.find((n) => n.id === id && n.type !== "agents-panel");
}

register<CardIdArgs, ChatContext>({
  name: "delete_card",
  description:
    "Supprime une carte : note, kanban, image, groupe ou agent. Un agent actif voit sa session arrêtée. card_id : identifiant de la carte. Demande confirmation.",
  args: [{ name: "card_id", type: "string", required: true, description: "Identifiant de la carte" }],
  requiresConfirmation: ({ card_id }, ctx) => {
    const card = deletableCard(ctx, card_id);
    return card ? [{ id: card.id, label: card.data.title, kind: card.type as Target["kind"] }] : null;
  },
  run: ({ card_id }, ctx) => {
    if (!deletableCard(ctx, card_id)) {
      return { name: "delete_card", status: "target_missing", message: `Carte introuvable : ${card_id}.` };
    }
    ctx.store.getState().removeCard(card_id);
    return { name: "delete_card", status: "done", message: "Carte supprimée." };
  },
});

register<AddAgentsArgs, ChatContext>({
  name: "add_agents_to_group",
  description:
    "Ajoute des agents à un groupe existant dont le nom est group. Donne un nombre par CLI : copilot, claude, codex, shell. Le groupe doit déjà exister au moment de la demande.",
  args: [{ name: "group", type: "string", required: true, description: "Nom du groupe existant" }, ...CLI_COUNT_ARGS],
  resolve: ({ group }, ctx) => {
    const found = groupsNamed(ctx, group);
    if (found.length === 0) throw new Error(`Groupe introuvable : « ${group} ».`);
    if (found.length > 1) {
      return { ok: false, candidates: found.map((n) => ({ id: n.id, label: n.data.title, kind: "group" as const })) };
    }
    return { ok: true };
  },
  run: ({ group, ...counts }, ctx) => {
    const [target] = groupsNamed(ctx, group);
    const presets = presetsFrom(counts);
    const ids = ctx.store.getState().addAgentsToGroup(target.id, presets);
    if (ids.length === 0) {
      return { name: "add_agents_to_group", status: "failed", message: "Aucun agent demandé." };
    }
    return {
      name: "add_agents_to_group",
      status: "done",
      message: `${ids.length} agent${ids.length > 1 ? "s" : ""} ajouté${ids.length > 1 ? "s" : ""} au groupe « ${target.data.title} ».`,
      cardId: ids[0],
    };
  },
});

interface AddAgentToGroupArgs {
  agent_id: string;
  group_id: string;
}

register<AddAgentToGroupArgs, ChatContext>({
  name: "add_agent_to_group",
  description:
    "Rattache un agent existant à un groupe existant. agent_id : identifiant de la carte agent. group_id : identifiant de la carte groupe. Ne crée pas d'agent.",
  args: [
    { name: "agent_id", type: "string", required: true, description: "Identifiant de la carte agent" },
    { name: "group_id", type: "string", required: true, description: "Identifiant de la carte groupe" },
  ],
  run: ({ agent_id, group_id }, ctx) => {
    if (!agentCard(ctx, agent_id)) {
      return { name: "add_agent_to_group", status: "target_missing", message: `Agent introuvable : ${agent_id}.` };
    }
    if (!ctx.store.getState().nodes.some((n) => n.id === group_id && n.type === "group")) {
      return { name: "add_agent_to_group", status: "target_missing", message: `Groupe introuvable : ${group_id}.` };
    }
    ctx.store.getState().addAgentToGroup(agent_id, group_id);
    return { name: "add_agent_to_group", status: "done", message: "Agent rattaché au groupe.", cardId: agent_id };
  },
});

interface AddReviewerArgs {
  reviewer: string;
  title: string;
  cli: AgentPreset;
  brief: string;
  reviewId: string;
  groupId: string;
  briefPath: string;
  reviewFolder: string;
}

// `brief` est accepté pour le plan mais non lu : l'existence du fichier est vérifiée par le dispatcher (T010).
// Seul copilot sait appliquer le périmètre de revue (cf. copilotScopeFlags) : les reviewers ne tournent pas ailleurs.
const CLI_REVIEWER_REFUSED =
  "cli non supporté pour un reviewer : seul copilot applique le périmètre de lecture seule de la revue";

// PowerShell lit les guillemets typographiques comme des guillemets : ils sont refusés, avec `"`. L'apostrophe reste
// littérale dans la chaîne entre guillemets doubles du startCommand ; `$` et le backtick restent refusés (voir la décision en attente).
function checkBriefPath(briefPath: string, reviewId: string, reviewer: string) {
  const normalized = briefPath.replace(/\\/g, "/");
  const absolute = /^([A-Za-z]:)?\//.test(normalized);
  const tail = `/reviews/${reviewId}/briefs/${reviewer}.md`;
  if (!absolute || !normalized.endsWith(tail) || /\p{Cc}|["$`\u00AB\u00BB\u2018-\u201F\u2033\u2036]/u.test(briefPath)) {
    throw new Error(`Chemin de brief invalide : « ${briefPath} ».`);
  }
}

// Consigne de statut (FR-017), dérivée du brief comme findingsPath. Sans brief dans briefs/, pas de consigne plutôt qu'un chemin inventé.
function statusNote(brief: string, personId: string): string {
  if (!/briefs[\\/][^\\/]+$/.test(brief)) return "";
  const statusPath = brief.replace(/briefs([\\/])[^\\/]+$/, `status$1${personId}.md`);
  return ` Tiens à jour "${statusPath}" : ce fichier ne contient qu'une seule ligne, l'état courant suivi de l'heure de la dernière mise à jour (par exemple « lit le brief, 14:32 » ou « écrit findings, 14:35 »). Réécris-le entièrement, en remplaçant son contenu, à chaque lecture de document (brief, pr.md, pr.diff, fichier du worktree) et à chaque écriture de fichier. Crée le dossier status/ s'il n'existe pas.`;
}

// Plafond FR-011 : relecteurs en mission dans une même revue (aligné sur MAX_REVIEWERS de planValidation.ts).
const MAX_REVIEWERS_IN_MISSION = 4;

// Appartenance à l'équipe de la PR : reprend le prédicat de deriveEquipePR (reviews/reviewDispatch.ts), sans import pour éviter un cycle.
// Un cycle de contrôle passe `<source>-control-<n>` : l'équipe se lit depuis la revue source.
function estDansEquipePR(n: BoardNode, reviewId: string): boolean {
  const racine = reviewId.replace(/-control-\d+$/, "");
  return (
    n.data.reviewId === racine ||
    n.data.reviewId?.startsWith(`${racine}-control-`) === true ||
    n.data.correction?.reviewId === racine ||
    n.data.orchestrator?.reviewId === racine
  );
}

// Vérifié aussi à l'exécution : resolve d'un lot ne voit pas les relecteurs créés par les actions précédentes du même lot.
function assertReviewerSlot(nodes: readonly BoardNode[], reviewId: string, reviewer: string) {
  const inMission = nodes.filter((n) => n.data.reviewId === reviewId && n.data.assignment === "en mission").length;
  if (inMission >= MAX_REVIEWERS_IN_MISSION) {
    throw new Error(`Plafond de ${MAX_REVIEWERS_IN_MISSION} relecteurs atteint sur la review : « ${reviewer} » refusé.`);
  }
}

register<AddReviewerArgs, ChatContext>({
  name: "add_reviewer",
  description:
    "Crée la carte d'un reviewer de la review courante. Commande interne du dispatch : ne pas l'appeler directement.",
  internal: true,
  args: [
    { name: "reviewer", type: "string", required: true, description: "personId du reviewer, clé des fichiers briefs/ et findings/" },
    { name: "title", type: "string", required: true, description: "Nom affiché de la carte" },
    { name: "cli", type: "enum", required: true, values: CLI_ORDER, description: "CLI du reviewer" },
    { name: "brief", type: "string", required: true, description: "Brief du reviewer, tel que dans le plan" },
    { name: "reviewId", type: "string", required: true, description: "Identifiant de la review" },
    { name: "groupId", type: "string", required: true, description: "Identifiant du groupe de review" },
    { name: "briefPath", type: "string", required: true, description: "Chemin absolu du brief du reviewer" },
    { name: "reviewFolder", type: "string", required: true, description: "Dossier de la revue (périmètre d'écriture)" },
  ],
  resolve: ({ cli, reviewId, groupId, reviewer, briefPath }, ctx) => {
    if (cli !== "copilot") throw new Error(CLI_REVIEWER_REFUSED);
    checkBriefPath(briefPath, reviewId, reviewer);
    // reviewer est la clé des fichiers briefs/ et findings/ : il doit déjà être un personId.
    if (makePersonId(reviewer) !== reviewer) {
      throw new Error(`personId de reviewer invalide : « ${reviewer} ». Attendu : « ${makePersonId(reviewer)} ».`);
    }
    const nodes = ctx.store.getState().nodes;
    if (!nodes.some((n) => n.id === groupId && n.type === "group")) {
      throw new Error(`Groupe de review introuvable : ${groupId}.`);
    }
    const wanted = reviewer.toLowerCase();
    if (nodes.some((n) => n.data.reviewId === reviewId && n.data.reviewer?.toLowerCase() === wanted)) {
      throw new Error(`Reviewer déjà présent sur la review : « ${reviewer} ».`);
    }
    // Un agent de correction de l'équipe porte déjà ce personId : le constat et le suivi se mêleraient (FR-005).
    const correctionHomonyme = nodes.some(
      (n) =>
        n.type === "agent" &&
        n.data.correction !== undefined &&
        estDansEquipePR(n, reviewId) &&
        (n.data.personId ?? makePersonId(n.data.title)) === reviewer,
    );
    if (correctionHomonyme) {
      throw new Error(`Reviewer refusé : personId « ${reviewer} » déjà porté par un agent de correction de l'équipe de la PR.`);
    }
    // Un personId en mission écrit dans status/ et logs/ : il ne peut pas servir à une autre review. Une carte libre n'écrit rien.
    const inOtherMission = nodes.some(
      (n) =>
        n.type === "agent" &&
        n.data.assignment === "en mission" &&
        n.data.reviewId !== reviewId &&
        (n.data.personId === reviewer || n.data.reviewer === reviewer),
    );
    if (inOtherMission) {
      throw new Error(`Reviewer déjà en mission sur une autre review : « ${reviewer} ».`);
    }
    assertReviewerSlot(nodes, reviewId, reviewer);
    return { ok: true };
  },
  run: ({ reviewer, title, cli, reviewId, groupId, briefPath, reviewFolder }, ctx) => {
    // Le brief est validé (checkBriefPath) : il finit par briefs/<reviewer>.md, le constat va dans findings/ du même dossier.
    const findingsPath = briefPath.replace(/briefs([\\/])[^\\/]+$/, `findings$1${reviewer}.md`);
    const startCommand = `Lis le brief de review puis applique-le : "${briefPath}". Ton constat final va dans "${findingsPath}" (# titre, ## critique/majeur/mineur/suggestion, - entrée, chemin:ligne facultatif), puis termine ton tour.${statusNote(briefPath, reviewer)}`;
    const { nodes } = ctx.store.getState();
    assertReviewerSlot(nodes, reviewId, reviewer);
    // Un relecteur libre de la même équipe est réaffecté avant tout recrutement (FR-006, FR-007) : sa session est conservée.
    const free = nodes.find(
      (n) =>
        n.type === "agent" &&
        n.parentId === groupId &&
        n.data.assignment === "libre" &&
        Boolean(n.data.reviewer) &&
        !n.data.correction &&
        (n.data.personId === reviewer || n.data.reviewer === reviewer),
    );
    if (free) {
      ctx.store.getState().updateCard(free.id, {
        title,
        displayName: title,
        personId: reviewer,
        assignment: "en mission",
        reviewId,
        reviewer,
        reviewFolder,
        terminal: {
          shell: "powershell",
          preset: cli,
          cwd: free.data.terminal?.cwd ?? "",
          sessionId: free.data.terminal?.sessionId ?? crypto.randomUUID(),
        },
        startCommand,
        pendingLaunch: true,
      });
      reviveRetiredLog(ctx.store.getState().workspaceId, reviewer);
      logAgentLine(ctx.store.getState().workspaceId, reviewer, `→ en mission (réaffecté, review ${reviewId})`);
      return { name: "add_reviewer", status: "done", message: `Reviewer ${reviewer} réaffecté.`, cardId: free.id };
    }
    const id = ctx.store.getState().addCard("agent", cardPosition(ctx));
    ctx.store.getState().updateCard(id, {
      title,
      displayName: title,
      personId: reviewer,
      assignment: "en mission",
      reviewId,
      reviewer,
      reviewFolder,
      terminal: { shell: "powershell", preset: cli, cwd: "", sessionId: crypto.randomUUID() },
      startCommand,
    });
    ctx.store.getState().addAgentToGroup(id, groupId);
    reviveRetiredLog(ctx.store.getState().workspaceId, reviewer);
    logAgentLine(ctx.store.getState().workspaceId, reviewer, `→ en mission (créé, review ${reviewId})`);
    return { name: "add_reviewer", status: "done", message: `Reviewer ${reviewer} créé.`, cardId: id };
  },
});

interface AddCorrectionAgentArgs {
  name: string;
  role: CorrectionRole;
  brief: string;
  groupId: string;
  reviewId: string;
  reviewFolder: string;
  workdir?: string;
  tasks?: string;
  headRef?: string;
  taskAgent?: string;
}

const CORRECTION_ROLES = ["dev", "architecte", "testeur", "autre"] as const;
type CorrectionRole = (typeof CORRECTION_ROLES)[number];

const ABSOLUTE_PATH = /^([A-Za-z]:)?[\\/]/;
// Même jeu de caractères refusés que checkBriefPath : le chemin et le nom finissent dans le startCommand.
const UNSAFE_TEXT = /\p{Cc}|["$`\u00AB\u00BB\u2018-\u201F\u2033\u2036]/u;
// Identifiants de tâches séparés par des virgules, ex. « tache-c1,tache-c2 ».
const TASK_IDS = /^[A-Za-z0-9_-]+(,[A-Za-z0-9_-]+)*$/;
// Branche de la PR, cible du push du dev : elle finit dans le startCommand.
const HEAD_REF = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;

// Le dev committe une fois dans son worktree, puis dépose un résultat par tâche (cf. read_task_result).
// Si une tâche demande un choix humain, il dépose une décision à la place (cf. TASK_DECISION_STATE).
// name est le nom de la carte et du statut ; taskAgent est le nom de la tâche dans le plan, celui que Rust relit dans les décisions et résultats.
function devStartCommand(name: string, taskAgent: string, brief: string, tasks: string, workdir: string, headRef: string): string {
  const results = resultsFolder(brief);
  return `Tu es l'agent dev de la correction. Lis le brief puis applique-le : "${brief}". Tes tâches : ${tasks}. Ton worktree de correction est "${workdir}", partagé avec les autres devs : c'est le seul endroit où tu édites, et tu ne dois jamais écrire dans le dossier worktree de la revue (checkout des relecteurs, en lecture seule). Ne modifie que les fichiers de tes tâches. Préfixe toutes tes commandes shell par "rtk proxy" (par exemple "rtk proxy git add ...", "rtk proxy git commit ...", "rtk proxy npm test") : sans ce préfixe, le hook RTK refuse la commande faute de pouvoir demander confirmation.${statusNote(brief, name)} Avant toute édition, vérifie qu'aucune décision n'est requise : si une tâche suppose un choix que le brief ne tranche pas (par exemple une décision d'architecture), n'édite aucun fichier, ne committe pas : écris dans le dossier "${results}" un fichier <id de la tâche>.json contenant taskId, agent (${taskAgent}), state "décision" et decision { question, explication, options }, où options est une liste d'au moins deux { id, libelle } aux identifiants distincts, puis termine ton tour. Sinon, implémente la correction avec les skills ponytail et superpowers, pour l'implémentation comme pour les tests. Lance les tests qui couvrent tes fichiers : s'ils échouent, ne committe pas et écris un résultat en échec (motif : les tests en échec). Sinon, fais un seul commit dont le sujet commence par [dev: ${name}] , puis pousse-le sur la branche de la PR avec "rtk proxy git push origin HEAD:refs/heads/${headRef}". Si le push échoue, n'écris aucun résultat « terminée » : écris un résultat en échec avec le motif du push. Ensuite, pour chaque tâche, crée le dossier "${results}" si besoin et écris dedans un fichier <id de la tâche>.json contenant les champs taskId (l'id de la tâche), agent (${taskAgent}), state (terminée ou échec), commitSha (le SHA complet de ce commit, ou null si la tâche a échoué) et motif (si la tâche a échoué : la raison précise, par exemple le fichier ou la commande refusés et la règle concernée ; null sinon) et reponse (si la tâche est terminée : une à trois phrases en français décrivant le correctif apporté, qui seront publiées en réponse au commentaire du relecteur ; null sinon). Tu ne publies rien sur GitHub : c'est le système qui le fait à partir de reponse. Ne laisse rien non commité ni non poussé, puis termine ton tour.`;
}

// Le testeur lance la suite de tests du dépôt et dépose test-result.json dans son dossier de statut (contracts/dispatch-plan.md). Il n'édite ni ne committe.
function testeurStartCommand(name: string, brief: string, workdir: string): string {
  // Sans briefs/ dans le chemin, le remplacement ne change rien et test-result.json écraserait le brief.
  if (!/briefs[\\/][^\\/]+$/.test(brief)) throw new Error(`Brief de testeur hors de briefs/ : « ${brief} ».`);
  const resultPath = brief.replace(/briefs([\\/])[^\\/]+$/, `status$1${name}$1test-result.json`);
  return `Tu es l'agent testeur de la correction. Lis le brief puis applique-le : "${brief}". Ton worktree de correction est "${workdir}" : tu y lances les tests, mais tu n'édites aucun fichier et tu ne committes rien. Lance la suite de tests du dépôt (par exemple "rtk proxy npm test"), sauf si ton brief donne une autre commande. Préfixe toutes tes commandes shell par "rtk proxy", sans quoi le hook RTK refuse la commande.${statusNote(brief, name)} Ensuite, écris dans "${resultPath}" un seul objet JSON : etat ("reussi" si la suite passe, "echec" si elle échoue, "non_execute" si elle ne peut pas tourner), commande (la commande exacte lancée) et motif (obligatoire pour "echec" et "non_execute" : la raison précise ; null sinon). Puis termine ton tour.`;
}

// L'autre suit la même consigne de travail que le testeur, sans suite de tests ni test-result.json.
function autreStartCommand(name: string, brief: string, workdir: string): string {
  return `Tu es l'agent autre de la correction. Lis le brief puis applique-le : "${brief}". Ton worktree de correction est "${workdir}" : tu peux y lire et y lancer des commandes, mais tu n'édites aucun fichier et tu ne committes rien. Préfixe toutes tes commandes shell par "rtk proxy", sans quoi le hook RTK refuse la commande.${statusNote(brief, name)} Puis termine ton tour.`;
}

// Commande interne du dispatch de correction : brief, nom et worktree sont validés comme dans checkBriefPath.
register<AddCorrectionAgentArgs, ChatContext>({
  name: "add_correction_agent",
  description: "Crée la carte d'un agent de correction. Commande interne du dispatch : ne pas l'appeler directement.",
  internal: true,
  args: [
    { name: "name", type: "string", required: true, description: "Nom de l'agent" },
    { name: "role", type: "enum", required: true, values: CORRECTION_ROLES, description: "Rôle de l'agent" },
    { name: "brief", type: "string", required: true, description: "Chemin absolu du brief de l'agent" },
    { name: "groupId", type: "string", required: true, description: "Groupe de l'équipe de correction" },
    { name: "reviewId", type: "string", required: true, description: "Identifiant de la review source" },
    { name: "reviewFolder", type: "string", required: true, description: "Dossier de la revue (périmètre d'écriture)" },
    { name: "workdir", type: "string", required: false, description: "Worktree de correction (rôles dev, testeur, autre)" },
    { name: "tasks", type: "string", required: false, description: "Identifiants des tâches, séparés par des virgules (rôle dev)" },
    { name: "headRef", type: "string", required: false, description: "Branche de la PR, cible du push (rôle dev)" },
    { name: "taskAgent", type: "string", required: false, description: "Nom de la tâche dans le plan, si un dev libre reprend le slot (rôle dev)" },
  ],
  resolve: ({ name, brief, role, groupId, reviewId, reviewFolder, workdir, tasks, headRef, taskAgent }, ctx) => {
    if (UNSAFE_TEXT.test(name)) throw new Error(`Nom d'agent invalide : « ${name} ».`);
    // name est la clé des fichiers briefs/ : il doit déjà être un personId.
    if (makePersonId(name) !== name) {
      throw new Error(`personId de correction invalide : « ${name} ». Attendu : « ${makePersonId(name)} ».`);
    }
    if (taskAgent !== undefined && (UNSAFE_TEXT.test(taskAgent) || makePersonId(taskAgent) !== taskAgent)) {
      throw new Error(`personId de tâche invalide : « ${taskAgent} ». Attendu : « ${makePersonId(taskAgent)} ».`);
    }
    if (!ABSOLUTE_PATH.test(brief) || UNSAFE_TEXT.test(brief)) {
      throw new Error(`Chemin de brief invalide : « ${brief} ».`);
    }
    if (!ABSOLUTE_PATH.test(reviewFolder) || UNSAFE_TEXT.test(reviewFolder)) {
      throw new Error(`Dossier de revue invalide : « ${reviewFolder} ».`);
    }
    const nodes = ctx.store.getState().nodes;
    if (!nodes.some((n) => n.id === groupId && n.type === "group")) {
      throw new Error(`Groupe de correction introuvable : ${groupId}.`);
    }
    // Les personIds sont réutilisés d'une review à l'autre (cycles de contrôle) : seul un doublon dans l'équipe de la PR compte.
    // Une relance remplace sa propre carte (même équipe, même rôle) : elle n'est pas un doublon.
    const duplicate = nodes.some(
      (n) =>
        n.type === "agent" &&
        estDansEquipePR(n, reviewId) &&
        (n.data.personId ?? makePersonId(n.data.title)) === name &&
        !(n.parentId === groupId && n.data.correction?.role === role),
    );
    if (duplicate) throw new Error(`Agent déjà présent sur le board : personId « ${name} ».`);
    if (role === "dev") {
      if (!workdir || !tasks || !headRef) throw new Error("Un agent dev a besoin de son worktree, de ses tâches et de la branche de la PR.");
      if (!ABSOLUTE_PATH.test(workdir) || UNSAFE_TEXT.test(workdir)) {
        throw new Error(`Chemin de worktree invalide : « ${workdir} ».`);
      }
      if (!TASK_IDS.test(tasks)) throw new Error(`Identifiants de tâches invalides : « ${tasks} ».`);
      if (!HEAD_REF.test(headRef) || headRef.includes("..")) throw new Error(`Branche de PR invalide : « ${headRef} ».`);
    }
    if (role === "testeur" || role === "autre") {
      if (!workdir) throw new Error(`Un agent ${role} a besoin du worktree de correction.`);
      if (!ABSOLUTE_PATH.test(workdir) || UNSAFE_TEXT.test(workdir)) {
        throw new Error(`Chemin de worktree invalide : « ${workdir} ».`);
      }
    }
    return { ok: true };
  },
  run: ({ name, role, brief, groupId, reviewId, reviewFolder, workdir, tasks, headRef, taskAgent }, ctx) => {
    // Une relance de correction remplace la carte de même équipe, rôle et personId : jamais de doublon, session neuve.
    const { nodes } = ctx.store.getState();
    const previous = nodes.filter(
      (n) =>
        n.type === "agent" &&
        n.parentId === groupId &&
        n.data.correction?.role === role &&
        (n.data.personId ?? makePersonId(n.data.title)) === name,
    );
    const dev = role === "dev" && workdir && tasks && headRef ? { workdir, startCommand: devStartCommand(name, taskAgent ?? name, brief, tasks, workdir, headRef) } : null;
    if (role === "dev" && !dev) throw new Error("Un agent dev a besoin de son worktree, de ses tâches et de la branche de la PR.");
    const worktreeAgent =
      (role === "testeur" || role === "autre") && workdir
        ? { workdir, startCommand: role === "testeur" ? testeurStartCommand(name, brief, workdir) : autreStartCommand(name, brief, workdir) }
        : null;
    const agent = dev ?? worktreeAgent;
    const startCommand = agent?.startCommand ?? `Tu es l'agent ${role} de la correction. Lis le brief puis applique-le : "${brief}".${statusNote(brief, name)}`;
    // Un agent libre du même rôle est réaffecté (même carte, même session) : un agent en mission n'est jamais relancé.
    const free = previous.find((n) => n.data.assignment === "libre");
    if (free) {
      for (const node of previous) if (node.id !== free.id) ctx.store.getState().removeCard(node.id);
      ctx.store.getState().updateCard(free.id, {
        assignment: "en mission",
        pendingLaunch: true,
        startCommand,
        ...(role === "dev" ? { title: name } : {}),
        ...(agent ? { workdir: agent.workdir } : {}),
        reviewFolder,
        correction: { reviewId, role },
        terminal: {
          shell: free.data.terminal?.shell ?? "powershell",
          preset: free.data.terminal?.preset ?? "copilot",
          cwd: free.data.terminal?.cwd ?? "",
          sessionId: free.data.terminal?.sessionId ?? crypto.randomUUID(),
        },
      });
      reviveRetiredLog(ctx.store.getState().workspaceId, name);
      logAgentLine(ctx.store.getState().workspaceId, name, `→ en mission (réaffecté, correction ${role})`);
      return { name: "add_correction_agent", status: "done", message: `Agent ${name} réaffecté.`, cardId: free.id };
    }
    // Une personne garde son prénom d'une étape à l'autre : on reprend celui d'une carte déjà présente avec ce personId.
    const prenomConnu = nodes.find(
      (n) => n.type === "agent" && (n.data.personId ?? makePersonId(n.data.title)) === name && n.data.displayName,
    )?.data.displayName;
    const id = ctx.store.getState().addCard("agent", cardPosition(ctx));
    // addCard recrute toujours un displayName (createCard) : on le remplace par le prénom connu.
    const displayName = prenomConnu ?? ctx.store.getState().nodes.find((n) => n.id === id)!.data.displayName!;
    ctx.store.getState().updateCard(id, {
      title: role === "dev" ? name : displayName,
      displayName,
      personId: name,
      assignment: "en mission",
      terminal: { shell: "powershell", preset: "copilot", cwd: "", sessionId: crypto.randomUUID() },
      startCommand,
      reviewFolder,
      correction: { reviewId, role },
      ...(agent ? { workdir: agent.workdir } : {}),
    });
    ctx.store.getState().addAgentToGroup(id, groupId);
    // Après la nouvelle carte : son personId reste présent, donc le journal de la personne n'est pas effacé.
    for (const node of previous) ctx.store.getState().removeCard(node.id);
    reviveRetiredLog(ctx.store.getState().workspaceId, name);
    logAgentLine(ctx.store.getState().workspaceId, name, `→ en mission (créé, correction ${role})`);
    return { name: "add_correction_agent", status: "done", message: `Agent ${name} créé.`, cardId: id };
  },
});

