import type { FromServer, ToServer } from "../../shared/signaling";

/** The WebSocket to the room server. */
export class Signaling {
  private readonly socket: WebSocket;

  constructor(roomId: string, hello: ToServer, onMessage: (message: FromServer) => void, onClose: () => void) {
    const url = new URL(`/api/rooms/${roomId}`, location.href);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    this.socket = new WebSocket(url);
    this.socket.onopen = () => this.send(hello);
    this.socket.onmessage = (event) => onMessage(JSON.parse(event.data as string) as FromServer);
    this.socket.onclose = onClose;
  }

  send(message: ToServer): void {
    if (this.socket.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify(message));
    }
  }

  close(): void {
    this.socket.onclose = null;
    this.socket.close();
  }
}
