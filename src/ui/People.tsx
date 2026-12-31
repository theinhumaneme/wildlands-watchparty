import type { ReactNode } from "react";
import { NAME_MAX } from "../../shared/constants";
import { HOST_ID } from "../../shared/signaling";
import type { HostSession, Status } from "../net/status";
import { Confirm } from "./Confirm";
import { Fold, useFold } from "./Fold";

export function NameField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <div className="field">
      <label htmlFor="name">Your name</label>
      <input
        id="name"
        placeholder="Your name"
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
  stuck: "can't get the film to open",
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

/** Everyone in the room. With `host`, they can be made the host or removed. */
export function People({
  status: { members, you, film },
  host,
  children,
}: {
  status: Status;
  host: HostSession | undefined;
  children?: ReactNode;
}) {
  const fold = useFold();
  if (!members) {
    return null;
  }
  return (
    <section aria-labelledby="people">
      <div className="people-head">
        <h2 id="people">
          <Fold {...fold}>In the room ({members.length})</Fold>
        </h2>
        {children}
      </div>
      <ul className="people" hidden={!fold.isOpen}>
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
            {host && id !== you && (
              <div className="person-actions">
                <Confirm
                  className="plain"
                  label={`Make ${name} the host`}
                  question={film ? "The film stops. Go ahead?" : "Hand over the room?"}
                  yes="Make host"
                  onYes={() => host.makeHost(id)}
                >
                  Make host
                </Confirm>
                <button className="plain danger" aria-label={`Remove ${name}`} onClick={() => host.remove(id)}>
                  Remove
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
