import type { ToHost } from "../../shared/control";
import type { PeerSignal } from "../../shared/entry";
import { serveFilm, type Servable } from "./film";
import { Peer } from "./peer";
import type { Source } from "./pieces";

interface Link {
  number: number;
  peer: Peer;
  channel?: RTCDataChannel;
}

export interface LinksOptions {
  /** For finding a way to each other. Never a relay: then the film can come from the host just as well. */
  iceServers: RTCIceServer[];
  send: (message: ToHost) => void;
  /** The film this guest is getting, to pass on. */
  current: () => { film: { filmId: string }; source: Servable } | undefined;
  onSent: (bytes: number) => void;
}

/**
 * A guest's connections to other guests, as the host arranged them. The host passes on what's needed to connect, so
 * guests only ever connect to people the host let in.
 */
export class Links {
  /** Whom to get the film from, best first. */
  private from: readonly string[] = [];
  /** Who may get it from here. */
  private to: readonly string[] = [];
  private readonly sourceLinks = new Map<string, Link>();
  private readonly helpedLinks = new Map<string, Link>();

  constructor(private readonly options: LinksOptions) {}

  get sources(): readonly Source[] {
    return this.from.flatMap((id) => {
      const channel = this.sourceLinks.get(id)?.channel;
      return channel?.readyState === "open" ? [{ id, channel }] : [];
    });
  }

  get isHelping(): boolean {
    return [...this.helpedLinks.values()].some(({ channel }) => channel?.readyState === "open");
  }

  arrange(from: readonly string[], to: readonly string[]): void {
    this.from = from;
    this.to = to;
    drop(this.sourceLinks, from);
    drop(this.helpedLinks, to);
    from.filter((id) => !this.sourceLinks.has(id)).forEach((id) => this.connect(id));
  }

  signal(id: string, number: number, signal: PeerSignal): void {
    const own = this.sourceLinks.get(id);
    if (own?.number === number) {
      own.peer.handleSignal(signal);
      return;
    }
    if (!this.to.includes(id)) {
      return;
    }
    let link = this.helpedLinks.get(id);
    if (!link || link.number < number) {
      link?.peer.close();
      link = this.answer(id, number);
    }
    if (link.number === number) {
      link.peer.handleSignal(signal);
    }
  }

  close(): void {
    this.arrange([], []);
  }

  private connect(id: string): void {
    const number = Date.now();
    const link: Link = { number, peer: this.peer(id, number, () => failed()) };
    let hasWorked = false;
    const failed = () => {
      if (this.sourceLinks.get(id) === link) {
        this.sourceLinks.delete(id);
        link.peer.close();
        if (hasWorked) {
          this.connect(id); // If they left, the host is about to say so
        } else {
          this.options.send({ t: "apart", id, isBad: false });
        }
      }
    };
    this.sourceLinks.set(id, link);
    link.channel = link.peer.pc.createDataChannel("film");
    link.channel.onopen = () => (hasWorked = true);
    link.channel.onclose = failed;
    link.peer.offer();
  }

  private answer(id: string, number: number): Link {
    const ended = () => {
      if (this.helpedLinks.get(id) === link) {
        this.helpedLinks.delete(id);
        link.peer.close();
      }
    };
    const link: Link = { number, peer: this.peer(id, number, ended) };
    link.peer.pc.ondatachannel = ({ channel }) => {
      if (!link.channel) {
        link.channel = channel;
        channel.onclose = ended;
        serveFilm(channel, this.options.current, this.options.onSent);
      }
    };
    this.helpedLinks.set(id, link);
    return link;
  }

  private peer(id: string, number: number, onFailed: () => void): Peer {
    const { iceServers, send } = this.options;
    return new Peer(iceServers, (signal) => send({ t: "peer", to: id, link: number, signal }), onFailed);
  }
}

function drop(links: Map<string, Link>, except: readonly string[]): void {
  for (const [id, { peer }] of [...links]) {
    if (!except.includes(id)) {
      links.delete(id);
      peer.close();
    }
  }
}
