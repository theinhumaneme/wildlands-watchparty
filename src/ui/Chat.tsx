import { useEffect, useRef, useState } from "react";
import { CHAT_MAX } from "../../shared/constants";
import type { ChatMessage } from "../../shared/control";
import type { Status } from "../net/status";
import { ChatLimit, cleanChat } from "../room/chat";
import { colorOf } from "./People";

const NONE: readonly ChatMessage[] = [];

export function Chat({
  status: { chat: messages = NONE, members },
  say,
  isDisabled,
}: {
  status: Status;
  say: (text: string) => void;
  isDisabled: boolean;
}) {
  const [text, setText] = useState("");
  const [isTooFast, setIsTooFast] = useState(false);
  const list = useRef<HTMLOListElement>(null);
  // The host has the same limit, and drops what's over it without a word
  const [limit] = useState(() => new ChatLimit(() => performance.now()));

  useEffect(() => {
    const { current } = list;
    current?.scrollTo(0, current.scrollHeight);
  }, [messages]);

  const send = () => {
    const cleaned = cleanChat(text);
    if (!cleaned) {
      return;
    }
    const isAllowed = limit.allows("me");
    setIsTooFast(!isAllowed);
    if (isAllowed) {
      say(cleaned);
      setText("");
    }
  };

  return (
    <section className="talk" aria-labelledby="chat">
      <h2 id="chat">Chat</h2>
      <ol className="chat" ref={list} role="log" aria-labelledby="chat" tabIndex={0}>
        {messages.map(({ id, name, text, at }) => (
          <li key={id}>
            <strong style={{ color: colorOf(name, members) }}>
              <bdi>{name}</bdi>
            </strong>{" "}
            <time>
              {new Date(at).toLocaleTimeString([], {
                hour: "2-digit",
                minute: "2-digit",
              })}
            </time>
            <p dir="auto">{text}</p>
          </li>
        ))}
      </ol>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          send();
        }}
      >
        <label htmlFor="message" className="hidden-label">
          Message
        </label>
        <input
          id="message"
          value={text}
          maxLength={CHAT_MAX}
          autoComplete="off"
          placeholder="Message"
          disabled={isDisabled}
          onChange={({ target }) => setText(target.value)}
        />
        <button disabled={isDisabled || !cleanChat(text)}>Send</button>
        {isTooFast && <span role="alert">Wait a few seconds before sending more.</span>}
      </form>
    </section>
  );
}
