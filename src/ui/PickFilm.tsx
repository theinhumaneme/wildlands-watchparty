import { useState, type DragEvent } from "react";
import { isPhoneOrTablet } from "../device";
import type { Status } from "../net/status";
import { FileField } from "./FileField";
import { Icon } from "./Icon";
import { clockText } from "./Player";

/** Where the film will be, until the host picks one. */
export function PickFilm({ lastFilm, onPick }: { lastFilm: Status["lastFilm"]; onPick: (file: File) => void }) {
  const [isOver, setIsOver] = useState(false);

  if (isPhoneOrTablet()) {
    return (
      <p>
        Films play from a computer. To watch one, make someone who's on a computer the host. Until then, you can chat
        and let people in from here.
      </p>
    );
  }
  const onDrag = (event: DragEvent) => {
    event.preventDefault(); // Otherwise the browser opens the file
    setIsOver(event.type === "dragover");
  };
  return (
    <div
      className={isOver ? "pick over" : "pick"}
      onDragOver={onDrag}
      onDragLeave={onDrag}
      onDrop={(event) => {
        onDrag(event);
        const [file] = event.dataTransfer.files;
        if (file) {
          onPick(file);
        }
      }}
    >
      <p className="sign">What are we watching tonight?</p>
      <FileField className="drop" onPick={onPick}>
        <strong>
          <Icon name="film" />
          Choose a film
        </strong>
        <span>or drop it here. MP4 or MKV file.</span>
      </FileField>
      {lastFilm && (
        <p>
          Choose your copy of <bdi>{lastFilm.name}</bdi> to go on from {clockText(lastFilm.position)}. Any other film
          starts from the beginning.
        </p>
      )}
    </div>
  );
}
