import { isPhoneOrTablet } from "../device";
import type { GuestSession, Status } from "../net/status";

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
            {report.video}, {(report.bitrate / 1e6).toFixed(1)} Mbps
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
          <dd>{report.friends === 1 ? "1 friend" : `${report.friends} friends`}, with an upload speed of 50 Mbps</dd>
        </dl>
      )}
      <h3>Everyone's connection</h3>
      <div className="wide">
        <table>
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col">Loaded ahead</th>
              <th scope="col">From the room</th>
              <th scope="col">Download</th>
              <th scope="col">Film comes from</th>
              <th scope="col">Passes on</th>
              <th scope="col">Connection</th>
              <th scope="col">Delay</th>
              <th scope="col">Dropped frames</th>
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
                    <td>{own.ahead.toFixed(0)} s</td>
                    <td>{(own.distance * 1000).toFixed(0)} ms</td>
                    <td>{own.speed === null ? "–" : megabits(own.speed)}</td>
                    <td>
                      <bdi>{members.find((member) => member.id === own.from)?.name ?? "–"}</bdi>
                    </td>
                    <td>{own.upload === null ? "–" : megabits(own.upload)}</td>
                    <td>{own.isRelayed === null ? "–" : own.isRelayed ? "Relayed" : "Direct"}</td>
                    <td>{own.roundTrip === null ? "–" : `${own.roundTrip.toFixed(0)} ms`}</td>
                    <td>{own.droppedFrames}</td>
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

const megabits = (bytesPerSecond: number): string => `${((bytesPerSecond * 8) / 1e6).toFixed(1)} Mbps`;
