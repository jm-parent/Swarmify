import { createStore } from "zustand/vanilla";
import type { BoardNode } from "../canvas/types";
import { chatCancel, chatSend, loadChat, type ChatResultPayload } from "./chatBridge";
import type { ChatContext } from "./commands";
import { buildPrompt, type BoardSnapshot } from "./copilotPrompt";
import { planLot, runLot } from "./executor";
import { parseReply } from "./parseReply";
import { listCommands } from "./registry";

export interface ChatMessage {
  id: string;
  role: "user" | "assistant" | "system";
  text: string;
}

export interface ChatState {
  messages: ChatMessage[];
  pending: string | null;
  send: (text: string) => boolean;
  cancel: () => void;
  clear: () => void;
  receive: (payload: ChatResultPayload) => void;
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

const MAX_MESSAGES = 50;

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

// Transforme la réponse du moteur en messages : texte, puis résultat de chaque action exécutée.
export function messagesFor(payload: ChatResultPayload, ctx: ChatContext): ChatMessage[] {
  if (!payload.ok) return [message("system", ERROR_TEXT[payload.error ?? "copilot_error"])];
  const parsed = parseReply(payload.text ?? "");
  if (!parsed.ok) return [message("system", ERROR_TEXT.parse_error)];

  const out = [message("assistant", parsed.reply)];
  if (parsed.actions.length === 0) return out;

  const planned = planLot(parsed.actions, ctx);
  if (planned.kind === "rejected") return [...out, message("system", planned.message)];
  if (planned.kind === "confirmation") {
    return [...out, message("system", "Cette action demande confirmation : elle n'est pas encore disponible dans la barre.")];
  }
  const results = runLot(planned.plan, ctx);
  return [...out, ...results.map((r) => message("system", `${r.name} : ${r.message}`))];
}

// Un store par workspace : le fil et la requête en cours ne sortent pas du workspace.
export function createChatStore(workspaceId: string, getContext: () => ChatContext) {
  return createStore<ChatState>()((set, get) => ({
    messages: [],
    pending: null,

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
      set({ messages: [] });
    },

    receive: (payload) => {
      if (payload.requestId !== get().pending) return;
      const added = messagesFor(payload, getContext());
      set((s) => ({ pending: null, messages: keepRecent([...s.messages, ...added]) }));
    },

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
