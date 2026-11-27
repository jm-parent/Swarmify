import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

export type ChatResultPayload = {
  requestId: string;
  ok: boolean;
  text?: string;
  error?: "timeout" | "copilot_error" | "unavailable" | "quota" | "not_logged_in" | "cancelled" | "parse_error";
  message?: string;
};

export function chatSend(requestId: string, prompt: string) {
  return invoke<void>("chat_send", { requestId, prompt });
}

export function chatCancel(requestId: string) {
  return invoke<void>("chat_cancel", { requestId });
}

export function loadChat(workspaceId: string) {
  return invoke<string | null>("load_chat", { workspaceId });
}

export function saveChat(workspaceId: string, data: string) {
  return invoke<void>("save_chat", { workspaceId, data });
}

export function onChatResult(handler: (payload: ChatResultPayload) => void): Promise<UnlistenFn> {
  return listen<ChatResultPayload>("chat-result", (event) => handler(event.payload));
}
