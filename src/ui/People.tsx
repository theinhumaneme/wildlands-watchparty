import { NAME_MAX } from "../../shared/constants";
import { HOST_ID } from "../../shared/signaling";
import type { Status } from "../net/status";

export function NameField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <>
      <label htmlFor="name">Your name</label>
      <input
        id="name"
        value={value}
        maxLength={NAME_MAX}
        autoComplete="nickname"
        onChange={({ target }) => onChange(target.value)}
      />
    </>
  );
}

/** Everyone in the room. Only the host passes `remove`. */
export function People({ status: { members, you }, remove }: { status: Status; remove?: (id: string) => void }) {
  if (!members) {
    return null;
  }
  return (
    <section aria-labelledby="people">
      <h2 id="people">In the room</h2>
      <ul className="people">
        {members.map(({ id, name, status }) => (
          <li key={id}>
            <span>
              <bdi>{name}</bdi>
              {id === HOST_ID && " (host)"}
              {id === you && " (you)"}
              {status !== "ready" && <em> {status}</em>}
            </span>
            {remove && id !== you && (
              <button aria-label={`Remove ${name}`} onClick={() => remove(id)}>
                Remove
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
