import { useId } from "react";
import { SHIFT_MAX, SHIFT_STEP } from "../../shared/constants";
import { chosen, type AudioTrack, type Choice, type SubtitleTrack } from "../../shared/tracks";
import type { Session, Status } from "../net/status";

interface TrackChoiceProps {
  status: Status;
  session: Session;
  isHost: boolean;
  shift: number;
  onShift: (shift: number) => void;
}

export function TrackChoice({ status, session, isHost, shift, onShift }: TrackChoiceProps) {
  const { tracks, audioPlaying, audioChoice = "host", subtitleChoice = "host", scanned = 0 } = status;
  if (!tracks) {
    return null;
  }
  const { audio, subtitles, hostAudio, hostSubtitles } = tracks;
  const wantedAudio = chosen(audioChoice, hostAudio);
  const subtitle = chosen(subtitleChoice, hostSubtitles);
  const playing = audio.find(({ id }) => id === audioPlaying);
  const isFallback = playing !== undefined && wantedAudio !== null && audioPlaying !== wantedAudio;
  const hasUnsupported = subtitles.some(({ isSupported }) => !isSupported);

  return (
    <div className="tracks">
      {audio.length > 0 && (
        <TrackSelect
          label="Audio"
          tracks={audio}
          value={isHost ? hostAudio : audioChoice}
          hostValue={isHost ? undefined : hostAudio}
          onChange={session.chooseAudio}
        />
      )}
      <TrackSelect
        label="Subtitles"
        tracks={subtitles}
        value={isHost ? hostSubtitles : subtitleChoice}
        hostValue={isHost ? undefined : hostSubtitles}
        canBeOff
        onChange={session.chooseSubtitles}
      />
      {subtitle !== null && <Shift shift={shift} onShift={onShift} />}
      {scanned < 1 && subtitles.some(({ isSupported }) => isSupported) && (
        <span>Finding subtitles: {Math.floor(scanned * 100)}%</span>
      )}
      {isFallback && <p>This browser can't play the chosen audio track, so you hear {playing.label}.</p>}
      {hasUnsupported && <p>Subtitles that are pictures can't be shown.</p>}
    </div>
  );
}

interface TrackSelectProps {
  label: string;
  tracks: (AudioTrack & Partial<SubtitleTrack>)[];
  value: Choice;
  /** The host's track, for people who can follow it. */
  hostValue?: number | null;
  canBeOff?: boolean;
  onChange: (choice: Choice) => void;
}

function TrackSelect({ label, tracks, value, hostValue, canBeOff = false, onChange }: TrackSelectProps) {
  const hostLabel = tracks.find(({ id }) => id === hostValue)?.label ?? "Off";
  const id = useId();
  return (
    <span>
      <label htmlFor={id}>{label}</label>{" "}
      <select
        id={id}
        value={String(value)}
        onChange={({ target }) =>
          onChange(target.value === "host" ? "host" : target.value === "null" ? null : Number(target.value))
        }
      >
        {hostValue !== undefined && <option value="host">Use host's choice: {hostLabel}</option>}
        {canBeOff && <option value="null">Off</option>}
        {tracks.map(({ id, label, isSupported = true }) => (
          <option key={id} value={id} disabled={!isSupported}>
            {label}
            {!isSupported && " – not supported"}
          </option>
        ))}
      </select>
    </span>
  );
}

function Shift({ shift, onShift }: { shift: number; onShift: (shift: number) => void }) {
  const move = (step: number) =>
    onShift(Math.max(-SHIFT_MAX, Math.min(SHIFT_MAX, Math.round((shift + step) * 10) / 10)));
  return (
    <span role="group" aria-label="Subtitle timing">
      <span className="quiet">Timing</span>
      <button aria-label="Subtitles earlier" onClick={() => move(-SHIFT_STEP)}>
        −
      </button>{" "}
      <label>
        <span className="hidden-label">Subtitle delay in seconds</span>
        <input
          type="number"
          min={-SHIFT_MAX}
          max={SHIFT_MAX}
          step={SHIFT_STEP}
          value={shift}
          onChange={({ target }) => move((target.valueAsNumber || 0) - shift)}
        />{" "}
        s
      </label>{" "}
      <button aria-label="Subtitles later" onClick={() => move(SHIFT_STEP)}>
        +
      </button>
    </span>
  );
}
