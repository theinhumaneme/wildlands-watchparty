import { ROOM_ID_PATTERN } from "../shared/signaling";
import type { Env } from "./room";

export { Room } from "./room";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const roomId = /^\/api\/rooms\/([^/]+)$/.exec(url.pathname)?.[1];
    if (!roomId || !ROOM_ID_PATTERN.test(roomId)) {
      return new Response("Not found", { status: 404 });
    }
    if (request.headers.get("Upgrade") !== "websocket") {
      return new Response("Expected a WebSocket", { status: 426 });
    }
    if (request.headers.get("Origin") !== url.origin) {
      return new Response("Forbidden", { status: 403 });
    }
    return env.ROOM.get(env.ROOM.idFromName(roomId)).fetch(request);
  },
} satisfies ExportedHandler<Env>;
