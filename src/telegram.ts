/** Minimal Telegram Bot API client: only the calls this bot needs. */
export class Telegram {
  constructor(
    private token: string,
    // Bound so `this.f(...)` doesn't call fetch with the Telegram instance as
    // `this`, which Workers rejects as an "Illegal invocation".
    private f: typeof fetch = fetch.bind(globalThis),
  ) {}

  private async call<T>(method: string, body: unknown): Promise<T> {
    // Call fetch as a plain function, never as `this.f(...)`: Workers rejects
    // fetch called with another object as `this` ("Illegal invocation"), and
    // runOnce passes the global fetch in unbound.
    const f = this.f;
    const res = await f(`https://api.telegram.org/bot${this.token}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = (await res.json()) as { ok: boolean; result?: T; description?: string };
    if (!json.ok) throw new Error(`telegram ${method}: ${json.description ?? res.status}`);
    return json.result as T;
  }

  /** silent: delivered without a notification sound (check-in cards). */
  sendMessage(chatId: string, text: string, replyMarkup?: unknown, opts: { silent?: boolean } = {}) {
    return this.call<{ message_id: number }>("sendMessage", {
      chat_id: chatId,
      text,
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
      reply_markup: replyMarkup,
      ...(opts.silent ? { disable_notification: true } : {}),
    });
  }

  /** Sets the bot's "/" command menu. */
  setMyCommands(commands: { command: string; description: string }[]) {
    return this.call("setMyCommands", { commands });
  }

  editReplyMarkup(chatId: string | number, messageId: number, replyMarkup: unknown) {
    return this.call("editMessageReplyMarkup", { chat_id: chatId, message_id: messageId, reply_markup: replyMarkup });
  }

  /** Sends a file (multipart upload, up to 50 MB). */
  async sendDocument(chatId: string, filename: string, bytes: Uint8Array, mime: string, caption?: string, replyMarkup?: unknown) {
    const form = new FormData();
    form.append("chat_id", chatId);
    form.append("document", new Blob([bytes], { type: mime }), filename);
    if (caption) {
      form.append("caption", caption);
      form.append("parse_mode", "HTML");
    }
    if (replyMarkup) form.append("reply_markup", JSON.stringify(replyMarkup));
    const f = this.f;
    const res = await f(`https://api.telegram.org/bot${this.token}/sendDocument`, { method: "POST", body: form });
    const json = (await res.json()) as { ok: boolean; result?: { message_id: number }; description?: string };
    if (!json.ok) throw new Error(`telegram sendDocument: ${json.description ?? res.status}`);
    return json.result!;
  }

  answerCallback(id: string, text: string) {
    return this.call("answerCallbackQuery", { callback_query_id: id, text });
  }
}

export const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
