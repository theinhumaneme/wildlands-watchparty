import { useId, type ReactNode } from "react";
import { chosen, type AudioTrack, type Choice, type SubtitleTrack } from "../../shared/tracks";
import type { Session, Status } from "../net/status";
import { TuningPanel } from "./TuningPanel";

interface TrackChoiceProps {
  status: Status;
  session: Session;
  isHost: boolean;
}

export function TrackChoice({ status, session, isHost }: TrackChoiceProps) {
  const { tracks, audioPlaying, audioChoice = "host", subtitleChoice = "host", scanned = 0 } = status;
  if (!tracks) {
    return null;
  }
  const { audio, subtitles, hostAudio, hostSubtitles, hostTuning } = tracks;
  const wantedAudio = chosen(audioChoice, hostAudio);
  const playing = audio.find(({ id }) => id === audioPlaying);
  const isFallback = playing !== undefined && wantedAudio !== null && audioPlaying !== wantedAudio;
  const hasUnsupported = subtitles.some(({ isSupported }) => !isSupported);

  const tuning = { isHost, host: hostTuning, own: status.ownTuning ?? {}, tune: session.tune };

  return (
    <div className="tracks">
      {audio.length > 0 && (
        <TrackSelect
          label="Audio"
          tracks={audio}
          value={isHost ? hostAudio : audioChoice}
          hostValue={isHost ? undefined : hostAudio}
          onChange={session.chooseAudio}
        >
          <TuningPanel title="Audio delay" names={["audioDelay"]} {...tuning} />
        </TrackSelect>
      )}
      <TrackSelect
        label="Subtitles"
        tracks={subtitles}
        value={isHost ? hostSubtitles : subtitleChoice}
        hostValue={isHost ? undefined : hostSubtitles}
        canBeOff
        onChange={session.chooseSubtitles}
      >
        {subtitles.some(({ isSupported }) => isSupported) && (
          <TuningPanel
            title="Subtitle settings"
            names={["subtitleDelay", "subtitleSize", "subtitlePosition"]}
            {...tuning}
          />
        )}
      </TrackSelect>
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
  children: ReactNode;
}

function TrackSelect({ label, tracks, value, hostValue, canBeOff = false, onChange, children }: TrackSelectProps) {
  const hostLabel = tracks.find(({ id }) => id === hostValue)?.label ?? "Off";
  const id = useId();
  return (
    <div className="track">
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
      {children}
    </div>
  );
}
