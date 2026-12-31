import type { Status } from "../net/status";

/** Details of the film and everyone's numbers, for finding out why it stalls. Nobody needs these to watch. */
export function AdvancedInfo({ status: { stats, members = [], film, duration, convertedAudio } }: { status: Status }) {
  if (!stats || !film || !duration) {
    return null;
  }
  return (
    <details className="stats panel">
      <summary>Advanced info</summary>
      <p>
        {film.name}. {convertedAudio && `Audio converted from ${convertedAudio.toUpperCase()}. `}Video untouched.
      </p>
      <div className="wide">
        <table>
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col">Loaded ahead</th>
              <th scope="col">From the room</th>
              <th scope="col">Download</th>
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
    </details>
  );
}

const megabits = (bytesPerSecond: number): string => `${((bytesPerSecond * 8) / 1e6).toFixed(1)} Mbps`;
