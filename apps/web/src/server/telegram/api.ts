import { env } from "../env.ts";

export interface Button {
  text: string;
  url?: string;
  callback_data?: string;
}

export interface OutgoingMessage {
  /** Telegram HTML. Anything that did not come from this codebase must go through `escapeHtml`. */
  html: string;
  buttons?: Button[][];
}

export interface TelegramApi {
  send(chatId: number, message: OutgoingMessage): Promise<number>;
  sendFile(chatId: number, file: { bytes: Uint8Array; filename: string; caption: string }): Promise<void>;
  /** Replaces the text and removes the buttons, so an answered question cannot be tapped again. */
  settle(chatId: number, messageId: number, html: string): Promise<void>;
  acknowledgeTap(callbackId: string, text?: string): Promise<void>;
  username(): Promise<string>;
}

export const escapeHtml = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export class TelegramError extends Error {}

export async function callTelegram<T>(method: string, body: object | FormData = {}): Promise<T> {
  const { TELEGRAM_BOT_TOKEN: token, TELEGRAM_API_BASE: base } = env();
  if (!token) throw new TelegramError("TELEGRAM_BOT_TOKEN is not set");
  let response: Response;
  try {
    response = await fetch(`${base}/bot${token}/${method}`, {
      method: "POST",
      // A form sets its own content type, which carries the boundary between its parts.
      ...(body instanceof FormData ? { body } : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(method === "getUpdates" ? 60_000 : 10_000),
    });
  } catch (error) {
    // The URL contains the bot token, so the original error must not be logged or rethrown.
    throw new TelegramError(`${method}: could not reach Telegram (${(error as Error).name})`);
  }
  const data = (await response.json().catch(() => null)) as { ok: boolean; result: T; description?: string } | null;
  if (!data?.ok) throw new TelegramError(`${method}: ${data?.description ?? `HTTP ${response.status}`}`);
  return data.result;
}

let botUsername: string | undefined;

const liveApi: TelegramApi = {
  async send(chatId, { html, buttons }) {
    const sent = await callTelegram<{ message_id: number }>("sendMessage", {
      chat_id: chatId,
      text: html,
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
      ...(buttons?.length && { reply_markup: { inline_keyboard: buttons } }),
    });
    return sent.message_id;
  },
  async sendFile(chatId, { bytes, filename, caption }) {
    const form = new FormData();
    form.set("chat_id", String(chatId));
    form.set("caption", caption);
    form.set("document", new Blob([new Uint8Array(bytes)], { type: "application/pdf" }), filename);
    await callTelegram("sendDocument", form);
  },
  async settle(chatId, messageId, html) {
    await callTelegram("editMessageText", { chat_id: chatId, message_id: messageId, text: html, parse_mode: "HTML" });
  },
  async acknowledgeTap(callbackId, text) {
    await callTelegram("answerCallbackQuery", { callback_query_id: callbackId, text });
  },
  async username() {
    return (botUsername ??= (await callTelegram<{ username: string }>("getMe")).username);
  },
};

/** Null when no bot is configured, in which case everything still works on the website. */
export const telegram = (): TelegramApi | null => (env().TELEGRAM_BOT_TOKEN ? liveApi : null);
