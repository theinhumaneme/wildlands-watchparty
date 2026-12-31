import { isPhoneOrTablet } from "../device";
import type { GuestSession, Status } from "../net/status";

/** Next to each value on small screens, where the table doesn't fit. */
const COLUMNS = [
  "Loaded ahead",
  "From the room",
  "Download",
  "Film comes from",
  "Passes on",
  "Connection",
  "Delay",
  "Dropped frames",
];

/** Details of the film and everyone's numbers, for finding out why it stalls. Nobody needs these to watch. */
export function AdvancedInfo({
  status: { stats, members = [], film, duration, convertedAudio, report, sharing },
  share,
}: {
  status: Status;
  /** Only guests have this. */
  share: GuestSession["share"] | undefined;
}) {
  if (!stats || !film || !duration) {
    return null;
  }
  return (
    <details className="stats panel">
      <summary>Advanced info</summary>
      <h3>The film</h3>
      <p>
        {film.name}. {convertedAudio && `Audio converted from ${convertedAudio.toUpperCase()}. `}Video untouched.
      </p>
      {report && (
        <dl>
          <dt>Video</dt>
          <dd>
            {report.video}, {(report.bitrate / 1e6).toFixed(1)} mbps
          </dd>
          <dt>Audio</dt>
          <dd>{report.audio.join(", ") || "None"}</dd>
          <dt>Subtitles</dt>
          <dd>
            {report.subtitles
              .map(({ label, isSupported }) => (isSupported ? label : `${label} – not supported`))
              .join(", ") || "None inside"}
          </dd>
          <dt>Suits</dt>
          <dd>{report.friends === 1 ? "1 friend" : `${report.friends} friends`}, with an upload speed of 50 mbps</dd>
        </dl>
      )}
      <h3>Everyone's connection</h3>
      <div className="wide">
        <table>
          <thead>
            <tr>
              {["Name", ...COLUMNS].map((column) => (
                <th key={column} scope="col">
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {members.map(({ id, name }) => {
              const own = stats.people.find((person) => person.id === id);
              return (
                own && (
                  <tr key={id}>
                    <th scope="row">
                      <bdi>{name}</bdi>
                    </th>
                    {[
                      `${own.ahead.toFixed(0)} s`,
                      `${(own.distance * 1000).toFixed(0)} ms`,
                      own.speed === null ? "–" : megabits(own.speed),
                      <bdi>{members.find((member) => member.id === own.from)?.name ?? "–"}</bdi>,
                      own.upload === null ? "–" : megabits(own.upload),
                      own.isRelayed === null ? "–" : own.isRelayed ? "Relayed" : "Direct",
                      own.roundTrip === null ? "–" : `${own.roundTrip.toFixed(0)} ms`,
                      own.droppedFrames,
                    ].map((value, i) => (
                      <td key={COLUMNS[i]} data-label={COLUMNS[i]}>
                        {value}
                      </td>
                    ))}
                  </tr>
                )
              );
            })}
          </tbody>
        </table>
      </div>
      <p>
        The film needs {megabits(film.size / duration)} per person. The host is sending {megabits(stats.upload)} in
        total.
      </p>
      {share && sharing && (
        <div className="choices">
          <label>
            <input
              type="checkbox"
              checked={sharing.wantsHost}
              onChange={({ target }) => share({ wantsHost: target.checked })}
            />
            Get the film straight from the host
          </label>
          {!isPhoneOrTablet() && (
            <label>
              <input
                type="checkbox"
                checked={sharing.canHelp}
                onChange={({ target }) => share({ canHelp: target.checked })}
              />
              Help send the film to others
            </label>
          )}
        </div>
      )}
    </details>
  );
}

const megabits = (bytesPerSecond: number): string => `${((bytesPerSecond * 8) / 1e6).toFixed(1)} mbps`;
