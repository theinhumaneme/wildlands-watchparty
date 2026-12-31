import { CHAT_BURST, CHAT_BURST_TIME, CHAT_KEPT, CHAT_MAX } from "../../shared/constants";
import type { ChatMessage } from "../../shared/control";

/** Text as it will be sent, or an empty string if there's nothing to say. */
export function cleanChat(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/(?!\n)\p{Cc}/gu, "")
    .trim()
    .slice(0, CHAT_MAX);
}

/** Allows each person a few messages in a short time. */
export class ChatLimit {
  private readonly sentAt = new Map<string, number[]>();

  constructor(private readonly now: () => number) {}

  allows(id: string): boolean {
    const now = this.now();
    const recent = (this.sentAt.get(id) ?? []).filter((at) => now - at < CHAT_BURST_TIME);
    const isAllowed = recent.length < CHAT_BURST;
    this.sentAt.set(id, isAllowed ? [...recent, now] : recent);
    return isAllowed;
  }
}

/** The host's record of the chat, which everyone gets a copy of. */
export class Chat {
  private readonly limit: ChatLimit;

  constructor(
    now: () => number,
    public messages: readonly ChatMessage[] = [],
  ) {
    this.limit = new ChatLimit(now);
  }

  /** Returns the message to pass on, or null if it's empty or the sender is going too fast. */
  add(senderId: string, name: string, text: string, at: number): ChatMessage | null {
    const cleaned = cleanChat(text);
    if (!cleaned || !this.limit.allows(senderId)) {
      return null;
    }
    // Based on the time, so it goes up after a refresh even if the browser didn't save the earlier messages
    const message = { id: Math.max((this.messages.at(-1)?.id ?? 0) + 1, at), name, text: cleaned, at };
    this.messages = [...this.messages, message].slice(-CHAT_KEPT);
    return message;
  }
}

/** Adds messages that aren't there yet. Some come again after a reconnection. */
export function withMessages(known: readonly ChatMessage[], added: readonly ChatMessage[]): ChatMessage[] {
  const last = known.at(-1)?.id ?? 0;
  return [...known, ...added.filter(({ id }) => id > last)].slice(-CHAT_KEPT);
}
