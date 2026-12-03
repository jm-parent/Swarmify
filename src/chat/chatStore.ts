import { createStore } from "zustand/vanilla";
import type { BoardNode } from "../canvas/types";
import { chatCancel, chatSend, loadChat, type ChatResultPayload } from "./chatBridge";
import type { ChatContext } from "./commands";
import { buildPrompt, type BoardSnapshot } from "./copilotPrompt";
import { planLot, runLot, type PlannedAction } from "./executor";
import { parseReply } from "./parseReply";
import { listCommands, type ActionResult, type Target } from "./registry";

export interface ChatMessage {
  id: string;
  role: "user" | "assistant" | "system";
  text: string;
}

// Lot en attente de l'accord de l'utilisateur : rien n'a encore été exécuté.
export interface PendingConfirmation {
  targets: Target[];
  plan: PlannedAction<ChatContext>[];
}

export interface ChatState {
  messages: ChatMessage[];
  pending: string | null;
  confirmation: PendingConfirmation | null;
  send: (text: string) => boolean;
  cancel: () => void;
  clear: () => void;
  receive: (payload: ChatResultPayload) => void;
  confirmPending: () => void;
  dismissConfirmation: () => void;
  hydrate: () => void;
}

const ERROR_TEXT: Record<NonNullable<ChatResultPayload["error"]>, string> = {
  timeout: "Le moteur n'a pas répondu à temps.",
  copilot_error: "Copilot CLI a renvoyé une erreur.",
  unavailable: "Copilot CLI est introuvable. Installe-le, puis relance.",
  quota: "Quota Copilot atteint.",
  not_logged_in: "Copilot CLI n'est pas connecté. Lance `copilot` puis `/login`.",
  cancelled: "Demande annulée.",
  parse_error: "Réponse illisible.",
};

function message(role: ChatMessage["role"], text: string): ChatMessage {
  return { id: crypto.randomUUID(), role, text };
}

const MAX_MESSAGES = 200;

// Garde les messages les plus récents : le fil ne grandit pas sans limite, en mémoire comme dans la sauvegarde.
export function keepRecent(messages: ChatMessage[]): ChatMessage[] {
  return messages.slice(-MAX_MESSAGES);
}

export function snapshotOf(nodes: BoardNode[]): BoardSnapshot {
  return {
    agents: nodes.flatMap((n) => (n.type === "agent" ? [{ id: n.id, name: n.data.title }] : [])),
    cards: nodes.flatMap((n) =>
      n.type === "note" || n.type === "kanban" || n.type === "image"
        ? [{ id: n.id, name: n.data.title, kind: n.type }]
        : [],
    ),
    groups: nodes.flatMap((n) => (n.type === "group" ? [{ id: n.id, name: n.data.title }] : [])),
  };
}

function resultMessages(results: ActionResult[]): ChatMessage[] {
  return results.map((r) => message("system", `${r.name} : ${r.message}`));
}

// Transforme la réponse du moteur en messages : texte, puis résultat de chaque action exécutée.
// Un lot qui demande confirmation n'est pas exécuté : il est renvoyé pour que le store le garde.
export function interpret(
  payload: ChatResultPayload,
  ctx: ChatContext,
): { messages: ChatMessage[]; confirmation: PendingConfirmation | null } {
  if (!payload.ok) {
    return { messages: [message("system", ERROR_TEXT[payload.error ?? "copilot_error"])], confirmation: null };
  }
  const parsed = parseReply(payload.text ?? "");
  if (!parsed.ok) return { messages: [message("system", ERROR_TEXT.parse_error)], confirmation: null };

  const out = [message("assistant", parsed.reply)];
  if (parsed.actions.length === 0) return { messages: out, confirmation: null };

  const planned = planLot(parsed.actions, ctx);
  if (planned.kind === "rejected") {
    return { messages: [...out, message("system", planned.message)], confirmation: null };
  }
  if (planned.kind === "confirmation") {
    return { messages: out, confirmation: { targets: planned.targets, plan: planned.plan } };
  }
  return { messages: [...out, ...resultMessages(runLot(planned.plan, ctx))], confirmation: null };
}

export function confirmationText(targets: Target[]): string {
  if (targets.length === 0) return "Aucune cible identifiée.";
  return `${targets.length} cible${targets.length > 1 ? "s" : ""} : ${targets.map((t) => `« ${t.label} »`).join(", ")}.`;
}

// Un store par workspace : le fil et la requête en cours ne sortent pas du workspace.
export function createChatStore(workspaceId: string, getContext: () => ChatContext) {
  return createStore<ChatState>()((set, get) => ({
    messages: [],
    pending: null,
    confirmation: null,

    send: (text) => {
      const trimmed = text.trim();
      if (!trimmed || get().pending) return false;
      const ctx = getContext();
      const requestId = crypto.randomUUID();
      const prompt = buildPrompt(trimmed, snapshotOf(ctx.store.getState().nodes), listCommands());
      set((s) => ({ pending: requestId, messages: keepRecent([...s.messages, message("user", trimmed)]) }));
      chatSend(requestId, prompt).catch(() => {
        set((s) => ({
          pending: null,
          messages: keepRecent([...s.messages, message("system", ERROR_TEXT.unavailable)]),
        }));
      });
      return true;
    },

    cancel: () => {
      const requestId = get().pending;
      if (requestId) chatCancel(requestId).catch(() => {});
    },

    // Pas pendant une réponse : la réponse en cours s'ajouterait à un fil vidé.
    clear: () => {
      if (get().pending) return;
      set({ messages: [], confirmation: null });
    },

    receive: (payload) => {
      if (payload.requestId !== get().pending) return;
      const { messages, confirmation } = interpret(payload, getContext());
      set((s) => ({ pending: null, confirmation, messages: keepRecent([...s.messages, ...messages]) }));
    },

    // Le lot est revalidé à l'exécution : une cible disparue pendant la confirmation renvoie target_missing.
    confirmPending: () => {
      const pending = get().confirmation;
      if (!pending) return;
      const results = runLot(pending.plan, getContext());
      set((s) => ({ confirmation: null, messages: keepRecent([...s.messages, ...resultMessages(results)]) }));
    },

    dismissConfirmation: () => set({ confirmation: null }),

    hydrate: () => {
      loadChat(workspaceId)
        .then((raw) => {
          if (!raw) return;
          const messages = JSON.parse(raw) as ChatMessage[];
          set({ messages: keepRecent(messages) });
        })
        .catch(() => {});
    },
  }));
}
