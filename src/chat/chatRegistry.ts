import type { StoreApi } from "zustand/vanilla";
import { onChatResult, saveChat } from "./chatBridge";
import type { ChatContext } from "./commands";
import { createChatStore, type ChatState } from "./chatStore";

// Un fil par workspace, gardé en mémoire tant que le workspace est ouvert : l'écran Historique le lit sans que le board soit affiché.
const stores = new Map<string, StoreApi<ChatState>>();
const contexts = new Map<string, ChatContext>();
const contextListeners = new Map<string, Set<() => void>>();
const detachers = new Map<string, () => void>();
let listening = false;

// Le board d'un workspace enregistre son contexte (store du board, cadrage) pour que le chat agisse dessus.
export function setChatContext(workspaceId: string, ctx: ChatContext) {
  contexts.set(workspaceId, ctx);
  for (const listener of contextListeners.get(workspaceId) ?? []) listener();
}

// Prévient à chaque enregistrement du contexte : le même board peut le ré-enregistrer, l'écouteur doit donc tolérer des appels répétés.
export function onChatContextSet(workspaceId: string, listener: () => void): () => void {
  const set = contextListeners.get(workspaceId) ?? new Set<() => void>();
  set.add(listener);
  contextListeners.set(workspaceId, set);
  return () => {
    set.delete(listener);
  };
}

export function getChatContext(workspaceId: string): ChatContext | undefined {
  return contexts.get(workspaceId);
}

function persist(workspaceId: string, store: StoreApi<ChatState>) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const unsubscribe = store.subscribe((state, previous) => {
    if (state.messages === previous.messages) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      saveChat(workspaceId, JSON.stringify(state.messages)).catch(() => {});
    }, 400);
  });
  return () => {
    unsubscribe();
    clearTimeout(timer);
  };
}

// Une seule écoute pour tous les workspaces : chaque fil ignore les résultats qui ne lui appartiennent pas.
function listen() {
  if (listening) return;
  listening = true;
  void onChatResult((payload) => {
    for (const store of stores.values()) store.getState().receive(payload);
  }).catch(() => {});
}

export function getChatStore(workspaceId: string): StoreApi<ChatState> {
  const existing = stores.get(workspaceId);
  if (existing) return existing;
  const store = createChatStore(workspaceId, () => {
    const ctx = contexts.get(workspaceId);
    if (!ctx) throw new Error("Le board de ce workspace n'est pas ouvert");
    return ctx;
  });
  stores.set(workspaceId, store);
  store.getState().hydrate();
  detachers.set(workspaceId, persist(workspaceId, store));
  listen();
  return store;
}

// Appelé quand un workspace est supprimé : son fil ne doit plus être écrit ni recevoir de réponse.
export function forgetChat(workspaceId: string) {
  detachers.get(workspaceId)?.();
  detachers.delete(workspaceId);
  stores.delete(workspaceId);
  contexts.delete(workspaceId);
  contextListeners.delete(workspaceId);
}
