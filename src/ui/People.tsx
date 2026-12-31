import type { ReactNode } from "react";
import { NAME_MAX } from "../../shared/constants";
import { HOST_ID } from "../../shared/signaling";
import type { Status } from "../net/status";

export function NameField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <div className="field">
      <label htmlFor="name">Your name</label>
      <input
        id="name"
        value={value}
        maxLength={NAME_MAX}
        autoComplete="nickname"
        onChange={({ target }) => onChange(target.value)}
      />
    </div>
  );
}

/** Each person's own color, or a quiet one for someone who has left. */
export function colorOf(name: string, members: Status["members"] = []): string {
  const index = members.findIndex((member) => member.name === name);
  return index === -1 ? "var(--quiet)" : `var(--person-${index})`;
}

const STATUS_TEXT = {
  checking: "checking the film",
  loading: "loading",
  away: "away",
  blocked: "can't play this film",
};

const Role = ({ isHost }: { isHost: boolean }) => (
  <span className={isHost ? "role host" : "role"}>{isHost ? "Host" : "Member"}</span>
);

/** Says at the top of the page who you are here. */
export function YourRole({ name, isHost }: { name: string | undefined; isHost: boolean }) {
  return (
    <p className="your-role">
      <bdi>{name}</bdi> <Role isHost={isHost} />
    </p>
  );
}

/** Everyone in the room. Only the host passes `remove`. */
export function People({
  status: { members, you },
  remove,
  children,
}: {
  status: Status;
  remove?: (id: string) => void;
  children?: ReactNode;
}) {
  if (!members) {
    return null;
  }
  return (
    <section aria-labelledby="people">
      <div className="people-head">
        <h2 id="people">In the room</h2>
        {children}
      </div>
      <ul className="people">
        {members.map(({ id, name, status }) => (
          <li key={id}>
            <i
              className="face"
              style={{ background: colorOf(name, members) }}
              data-initial={[...name][0]}
              aria-hidden="true"
            />
            <span>
              <bdi>{name}</bdi>
              {id === you && " (you)"} <Role isHost={id === HOST_ID} />
              {status !== "ready" && <em> {STATUS_TEXT[status]}</em>}
            </span>
            {remove && id !== you && (
              <button className="plain" aria-label={`Remove ${name}`} onClick={() => remove(id)}>
                Remove
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
