import { useId, type ReactNode } from "react";

const FILMS = ".mp4,.mkv,.m4v,video/mp4,video/x-matroska";

interface FileFieldProps {
  children: ReactNode;
  accept?: string;
  className?: string;
  onPick: (file: File) => void;
}

/** A file input that looks like a button, or like whatever `className` says. */
export function FileField({ children, accept = FILMS, className = "button", onPick }: FileFieldProps) {
  const id = useId();
  return (
    <label htmlFor={id} className={`file ${className}`}>
      {children}
      <input
        id={id}
        type="file"
        className="hidden-label"
        accept={accept}
        onChange={({ target }) => {
          const file = target.files?.[0];
          if (file) {
            onPick(file);
            target.value = ""; // So that picking the same file again counts
          }
        }}
      />
    </label>
  );
}
