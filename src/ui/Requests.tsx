import { useState } from "react";
import type { HostSession, Status } from "../net/status";

/** Who's at the door: one ticket at a time, because each of them covers a part of the film. */
export function Requests({ status: { requests = [] }, host }: { status: Status; host: HostSession }) {
  const [isOpen, setIsOpen] = useState(false);
  const others = requests.length - 1;
  return (
    <div className="door" aria-live="polite">
      <ul className="requests" aria-label="Requests to join">
        {(isOpen ? requests : requests.slice(0, 1)).map(({ key, name }) => (
          <li key={key} className="card">
            <span>
              <bdi>{name}</bdi> wants to join
            </span>
            <button className="main" onClick={() => host.letIn(key)}>
              Let in
            </button>
            <button onClick={() => host.turnAway(key)}>Turn away</button>
          </li>
        ))}
      </ul>
      {others > 0 && (
        <button className="fold more" aria-expanded={isOpen} onClick={() => setIsOpen(!isOpen)}>
          {isOpen ? "Show only the first" : `${others} more at the door`}
        </button>
      )}
    </div>
  );
}
