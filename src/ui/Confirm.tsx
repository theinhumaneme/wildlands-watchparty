import { useState, type ReactNode } from "react";

interface ConfirmProps {
  children: string;
  /** Says more than `children` for screen readers, if that's too short on its own. */
  label?: string;
  question: ReactNode;
  yes: string;
  className?: string;
  onYes: () => void;
}

/** A button that asks before it does anything. */
export function Confirm({ children, label, question, yes, className, onYes }: ConfirmProps) {
  const [isAsking, setIsAsking] = useState(false);
  return isAsking ? (
    <div className="card" role="group" aria-label={label ?? children}>
      <span>{question}</span>
      <button
        className={className?.includes("danger") ? "danger" : "main"}
        onClick={() => {
          setIsAsking(false);
          onYes();
        }}
      >
        {yes}
      </button>
      <button autoFocus onClick={() => setIsAsking(false)}>
        Cancel
      </button>
    </div>
  ) : (
    <button className={className} aria-label={label} onClick={() => setIsAsking(true)}>
      {children}
    </button>
  );
}
