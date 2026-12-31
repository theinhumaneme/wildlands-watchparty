import { useEffect, useRef, useState, type UIEvent } from "react";
import { CHAT_MAX } from "../../shared/constants";
import type { ChatMessage } from "../../shared/control";
import type { Status } from "../net/status";
import { ChatLimit, cleanChat } from "../room/chat";
import { Fold, useFold } from "./Fold";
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
  const fold = useFold();
  const [lastSeen, setLastSeen] = useState<number>();
  // The host has the same limit, and drops what's over it without a word
  const [limit] = useState(() => new ChatLimit(() => performance.now()));

  const last = messages.at(-1)?.id;
  if (fold.isOpen && last !== lastSeen) {
    setLastSeen(last);
  }
  const unseen = messages.length - 1 - messages.findLastIndex(({ id }) => id === lastSeen);

  /** Whether the newest message is in view. Someone reading older ones isn't pulled away from them. */
  const isAtEnd = useRef(true);
  const [isBehind, setIsBehind] = useState(false);
  /** One's own message is on its way, and is always shown. */
  const isSent = useRef(false);
  const toEnd = () => {
    list.current?.scrollTo(0, list.current.scrollHeight);
  };
  useEffect(() => {
    if (isAtEnd.current || isSent.current) {
      isSent.current = false;
      toEnd();
    } else {
      setIsBehind(true);
    }
  }, [messages]);
  useEffect(toEnd, [fold.isOpen]);
  const onScroll = ({ currentTarget: { scrollHeight, scrollTop, clientHeight } }: UIEvent) => {
    isAtEnd.current = scrollHeight - scrollTop - clientHeight < 40;
    if (isAtEnd.current) {
      setIsBehind(false);
    }
  };

  const send = () => {
    const cleaned = cleanChat(text);
    if (!cleaned) {
      return;
    }
    const isAllowed = limit.allows("me");
    setIsTooFast(!isAllowed);
    if (isAllowed) {
      isSent.current = true;
      say(cleaned);
      setText("");
    }
  };

  return (
    <section className="talk" aria-labelledby="chat">
      <h2 id="chat">
        <Fold {...fold}>Chat {unseen > 0 && <em>{unseen} new</em>}</Fold>
      </h2>
      <ol
        className="chat"
        hidden={!fold.isOpen}
        ref={list}
        role="log"
        aria-labelledby="chat"
        tabIndex={0}
        onScroll={onScroll}
      >
        {messages.length === 0 && <li className="hush">Nobody has said anything yet. Go first?</li>}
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
        hidden={!fold.isOpen}
        onSubmit={(event) => {
          event.preventDefault();
          send();
        }}
      >
        {isBehind && (
          <button type="button" className="newer" onClick={toEnd}>
            New messages
          </button>
        )}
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
