# Watch party app: build spec

You are building a web app where one person (the host) plays a video file from their own computer and up to four friends (guests) watch it in sync. Guests join from a link with no install and no account. The film goes directly from the host's browser to each guest's browser at original quality, and everything in the room is end-to-end encrypted.

"Must" is a requirement. "Should" is a strong default: if you depart from it, record why in `DECISIONS.md`.

## 1. How to work

1. Build the milestones in section 13 in order. Each has checks that must pass before you start the next.
2. **Stop and hand over to the human at the end of milestones 1 and 5.** They need real devices and networks you can't reach. Say exactly what to test and how.
3. Don't build anything listed in section 2 under "Out of scope", even if it looks easy.
4. If this spec is wrong, contradictory or impossible, stop and ask. Don't quietly pick a different behavior.
5. Items marked **[verify]** are believed true but untested. Check them early and record what you find in `DECISIONS.md`.
6. Never report something as working unless you ran it. List what you couldn't test.
7. Pin exact dependency versions, and choose releases at least 14 days old. Ask before adding a runtime dependency not named here.

## 2. Scope

**In scope**
- Web app for current Chrome, Edge, Firefox and Safari
- Hosting from computers only. Watching from computers, phones and tablets
- Rooms of up to 5 people, including the host
- MP4 and MKV files with H.264 or HEVC video
- Original quality, never re-encoding the video
- Play, pause, skip and rewind, for everyone
- Text chat
- Per-person audio track and subtitle choice, defaulting to the host's
- Text subtitles: SRT and ASS inside MKV, and .srt, .vtt and .ass files added by the host
- Stats for everyone, visible to everyone
- Join by link and name, with host approval

**Out of scope**
- Desktop app, accounts, passcodes
- Voice or video chat
- Hosting from phones or tablets
- Lower-quality stream, or converting video a browser can't play
- Image-based subtitles (PGS, VobSub), and ASS fonts, colors or positioning
- Emoji reactions, episode queue, chat over the film in fullscreen
- Guests passing film data to each other

## 3. Architecture

```
            Room server (Cloudflare Worker + Durable Object)
             serves the page, relays sealed setup messages
                 /                                  \
   sealed setup /                                    \ sealed setup
               /                                      \
        Host browser  <== WebRTC: film + room data ==>  Guest browser (x4)
               \                                      /
                `---- Cloudflare TURN, only if ------'
                      a direct link is blocked
```

- It's a star: each guest connects only to the host. Guests never connect to each other.
- The **host's browser is the authority** for playback position, membership, chat order and stats, and forwards them to everyone.
- The **server knows nothing about the content.** It must never receive the room secret, names, chat, film title, playback actions or stats in readable form.
- Film bytes must never pass through the Worker or a Cloudflare Tunnel.

### Stack

| Part | Choice |
|---|---|
| Language | TypeScript, `strict` |
| Client | React and Vite, single-page app |
| Server | One Cloudflare Worker with static assets, plus one SQLite-backed Durable Object class, `Room` |
| Media | `mediabunny` 1.66.8 with `@mediabunny/ac3`, `@mediabunny/dts` and `@mediabunny/truehd` at the same version |
| Encryption | WebCrypto only, no crypto libraries |
| Tests | Vitest and Playwright |

### Layout

```
shared/     message types, constants, validators
worker/     index.ts (routing, headers), room.ts (Durable Object)
src/crypto/ keys, sealing, signing
src/net/    signaling, peer connections, film channel, control channel
src/media/  file check, player pipeline, subtitles, codec test clips
src/room/   host authority, guest follower, clock, stats
src/ui/     screens and components
test/       unit, e2e, fixtures (made by a script, not committed)
```

Keep `src/room/` free of DOM and WebRTC so its logic can be unit tested with a fake clock.

### Reference

[howardchung/watchparty](https://github.com/howardchung/watchparty) (MIT) solves related problems. Useful files: `src/utils/p2pRangeShare.ts` (file ranges over a data channel) and `src/utils/clientTranscode.ts` (Mediabunny into MediaSource). If you copy code, keep its license notice. It doesn't have this spec's encryption or host authority.

## 4. Links, keys and encryption

### Link

`https://<site>/r/<roomId>#<fragment>`

- `roomId`: 16 random bytes, base64url
- `fragment`: base64url of `roomSecret` (32 random bytes) followed by `hostKeyHash` (SHA-256 of the host's public key in SPKI form)

The fragment never goes to the server. Never log it, store it on a server or put it in an error message.

### Keys

- **Host key:** ECDSA P-256 pair, made for each room. Guests check it against `hostKeyHash`, so nobody else holding the link can pose as the host.
- **Guest key:** ECDSA P-256 pair, made per room in each guest's browser. The host remembers approved public keys, which is how an approved guest returns without asking.
- **Signaling key:** AES-256-GCM key from HKDF-SHA-256 over `roomSecret`, with `roomId` as salt and info `watchparty/v1/signaling`.
- **Host token:** 32 random bytes that prove to the server which socket is the host. The server stores only its SHA-256.

Private keys must be non-extractable `CryptoKey` objects in IndexedDB.

### Sealed messages

Everything two browsers exchange through the server is sealed:

```ts
interface Sealed { v: 1; iv: string; ct: string }           // base64url
interface Inner  { seq: number; body: string; pub: string; sig: string }
```

- `body` is JSON text. `sig` is ECDSA with SHA-256 over the UTF-8 of `watchparty/v1|roomId|from|to|seq|body`.
- `Inner` is encrypted with the signaling key, a fresh random 96-bit IV, and `v|roomId|from|to` as additional data.
- `from` and `to` are the peer IDs assigned by the server.
- The receiver must drop a message that fails decryption, has a bad signature, comes from an unexpected key, or whose `seq` isn't higher than the last one from that peer.

Signing the WebRTC offer and answer protects the DTLS fingerprints inside them, so the server can't place itself in the middle.

The film and room data use WebRTC's built-in DTLS encryption. Don't add a second layer.

### Page security

- Load no third-party scripts, fonts, analytics or error reporting.
- Send these headers on every page. Loosen the policy only if a named feature fails without it, and record why. **[verify]** the audio decoder workers run under it.

```
Content-Security-Policy: default-src 'none'; script-src 'self' 'wasm-unsafe-eval';
  worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; font-src 'self';
  img-src 'self' data:; media-src 'self' blob:; connect-src 'self';
  base-uri 'none'; form-action 'none'; frame-ancestors 'none'
Referrer-Policy: no-referrer
X-Content-Type-Options: nosniff
```

- Treat all peer data as hostile: validate its shape, cap its size, and render names, chat and subtitles as text, never HTML.

## 5. Room server

One WebSocket route, `GET /api/rooms/:roomId`. Reject other origins. Use the WebSocket Hibernation API.

```ts
type ToServer =
  | { t: "host"; token: string }                 // first valid claim creates the room
  | { t: "guest" }
  | { t: "relay"; to: string; msg: Sealed }      // `to` is a peer ID or "host"
  | { t: "ice" };                                // host only

type FromServer =
  | { t: "ready"; peerId: string; hostOnline: boolean }
  | { t: "relay"; from: string; msg: Sealed }
  | { t: "host-online" } | { t: "host-offline" }
  | { t: "peer-gone"; peerId: string }           // host only
  | { t: "ice"; iceServers: RTCIceServer[] }
  | { t: "error"; code: "not-found" | "busy" | "bad-token" | "too-large" | "rate-limited" };
```

- The host always has peer ID `host`. A new socket with the right token replaces the old one.
- Guests may relay only to the host, and the host to any guest.
- Limits: 20 sockets per room, 64 KB per message, 50 messages per second per socket.
- Store only the host token hash and timestamps. Delete the room 24 hours after its last socket closes.
- Never log message bodies.

**Relay credentials.** For `ice`, call Cloudflare's TURN credentials endpoint with the secrets `TURN_KEY_ID` and `TURN_API_TOKEN` and a 12-hour lifetime. Drop URLs on port 53, which browsers block. Without the secrets, return STUN only (`stun:stun.cloudflare.com:3478`). The host passes credentials to a guest **only after approval**.

## 6. Hosting and joining

### Host

1. Pick a file by button or drag and drop. On a phone or tablet, explain that hosting needs a computer.
2. Check the file (section 8) and show the results: format, tracks, unsupported subtitles, and how many friends it suits.
3. Create the room and show the link with a copy button.
4. Warn before the tab closes while a room is open. Hold a screen wake lock, and request it again when the tab becomes visible.

### Guest

1. Open the link, type a name (1 to 40 characters), press Join.
2. Send a sealed join request: `{ kind: "join", name, nonce }`.
3. Wait, seeing only "Waiting for the host to let you in".
4. On approval, connect, run the codec test (section 8), load in the background, then join at the room's position.

### Approval rules

- The host sees the name with **Let in** and **Turn away**, over the film and in fullscreen, without pausing. Requests are listed in order.
- Before approval, the host's browser must not create a peer connection or reveal anything about the film, people or chat. This also keeps IP addresses private.
- Replies are sealed and signed, and include the guest's `nonce`: `{ kind: "decision", nonce, result: "approved" | "denied" | "full" }`.
- If the room has 5 people, reply `full` without asking the host.
- If the host is offline, the guest keeps waiting and resends when `host-online` arrives.
- A guest whose key is already approved is let in automatically, if there's space.
- A denied guest must wait 60 seconds before asking again. The host ignores earlier requests from the same key.
- The host can remove anyone. This closes their connection and withdraws approval.
- Only the host can approve or remove. Names aren't verified, and two people may share one.

### Peer connections

- The host makes the offer. Each guest has two reliable, ordered data channels: `control` and `film`.
- Offers, answers and ICE candidates are sealed messages tagged with a connection number. Ignore old numbers.
- On `failed`, or `disconnected` for more than 5 seconds, the host starts a new connection. The guest keeps its buffer and re-requests unfinished ranges.

## 7. Playback

### The room clock

```ts
interface RoomState {
  rev: number;             // increases with every change
  filmId: string;
  wantPlaying: boolean;    // what people asked for
  waitingFor: string[];    // member IDs holding the film
  running: boolean;        // wantPlaying && waitingFor.length === 0 && host is present
  position: number;        // seconds, at hostTime
  hostTime: number;        // host's performance.now(), ms
}
```

Current position is `position + (hostNow - hostTime) / 1000` while `running`, else `position`, clamped to the film's length. Guests estimate `hostNow` from pings, using the sample with the lowest round trip of the last 5. Ping 5 times on joining, then every 10 seconds.

### Constants (`shared/constants.ts`)

| Name | Value | Meaning |
|---|---|---|
| `STALL_DELAY` | 500 ms | How long a stall lasts before it's reported |
| `RESUME_BUFFER` | 5 s | Loaded ahead before someone is ready again, or up to the end |
| `DRIFT_IGNORE` | 80 ms | Do nothing below this |
| `DRIFT_JUMP` | 1 s | Jump above this. Between the two, change speed by up to 5% |
| `BUFFER_AHEAD` | 30 s or 80 MB | Whichever comes first |
| `BUFFER_BEHIND` | 30 s | Older data is removed |
| `SKIP_STEP` | 10 s | Skip and rewind buttons |
| `SKIP_MERGE` | 300 ms | Quick repeated skips become one action |

### Rules

- Anyone can play, pause or skip. The action goes to the host, which applies actions in the order they arrive, so the last one wins. The room shows who did it.
- Send a seek only when the seek bar is released. A seek doesn't change `wantPlaying`.
- **Stall:** the member reports `loading`, the host adds them to `waitingFor`, and everyone sees "Waiting for Sam". When they report `ready`, the film continues.
- **Keep playing:** anyone can press it. Members now in `waitingFor` are ignored until they are next `ready`, then count as normal.
- **Joining late:** a guest can't hold up the film until they've been `ready` once.
- **Away:** if a guest's page is hidden and their video has stopped advancing, they are `away` and nobody waits for them. A hidden desktop tab that's still playing isn't away.
- **Host's own video** follows the same clock and can also be waited for.
- **Host disconnects:** guests pause and hold their place, showing "Waiting for the host to come back".
- **Host returns:** load saved state, ask for the file again if needed, and stay paused until someone presses play. Treat a file with the same name and size as the same film. A different file starts at 0.
- **Changing films:** the host can pick another file. It gets a new `filmId` and starts paused at 0.
- If the browser blocks playback with sound, show a "Start watching" button.

### Saved on the host's computer

IndexedDB holds the keys, room ID and fragment, film name and size, position (saved every 5 seconds and on each change), the last 200 chat messages, and approved guest keys. Delete it when the host ends the room, or after 24 hours.

## 8. Film

### Checking a file

Use Mediabunny to read the container, duration, video codec, resolution, bit depth, and audio tracks with language and title.

- Average bitrate = file size × 8 ÷ duration
- Friends it suits = `min(4, floor(40 Mbps ÷ average bitrate))`, which assumes 50 Mbps of upload with 20% spare
- If that's 0, warn but allow it. Reject files whose video isn't H.264 or HEVC, with a clear reason.

### Codec test

`MediaSource.isTypeSupported()` can be wrong: Firefox on Windows may claim HEVC support it lacks. So actually play something.

- Ship three clips of about one second: H.264 8-bit, HEVC Main and HEVC Main 10, as fragmented MP4 with `hvc1` tags. Generate them with a script.
- Play the one matching the film, muted and hidden, through MediaSource. Pass if a frame is shown and time advances within 4 seconds.
- Run it on the host after picking a file, and on each guest after approval.
- If it fails, name a fix: open the link in Chrome, or on Windows install Microsoft's HEVC Video Extensions. Tell the host who can't watch.

### Film channel

Requests are JSON text and responses are binary.

```ts
type FilmRequest =
  | { r: number; film: string; start: number; end: number }   // end is exclusive
  | { cancel: number };
// Response frame: uint32 request ID, uint32 flags (1 = last, 2 = error), then up to 60 KiB
```

- Read with `File.slice()`. Never load the whole file into memory.
- Pause sending above 1 MiB of `bufferedAmount` and resume below 256 KiB.
- Clamp ranges to the file, cap one request at 8 MiB, and allow 8 open requests per guest.
- Guests wrap this in a Mediabunny `CustomSource` with `prefetchProfile: "network"`. Return a stream so data is used as it arrives, and cancel requests made useless by a seek.

### Player pipeline

The same pipeline runs for everyone. The host reads the `File` and guests read the film channel.

1. Read MP4 or MKV with Mediabunny.
2. **Copy** the video track without re-encoding, and the chosen audio track if the browser can play it.
3. Otherwise convert only the audio to stereo AAC, or Opus if AAC encoding is unavailable, at 48 kHz. Load the AC-3, DTS and TrueHD decoders only when needed.
4. Write fragmented MP4 into a `MediaSource`.

- iPhone has no `MediaSource`. Use `ManagedMediaSource` with `disableRemotePlayback = true` on the video element.
- On a seek outside the buffer, restart from the last video keyframe at or before the target. **[verify]** that Mediabunny then copies the video rather than re-encoding it, and that audio stays in sync.
- Changing the audio track restarts the pipeline at the current position.
- Handle `QuotaExceededError` by removing old data and retrying.
- Don't use `captureStream()`, because it re-encodes the video and doesn't work in Safari.

## 9. Audio and subtitles

### Following the host

Audio and subtitles each have their own setting: follow the host (default) or a personal choice.

- When the host changes a track, everyone following changes too.
- Picking a track makes it personal. "Use host's choice" goes back to following.
- "Off" is a valid subtitle choice, for the host or an individual.
- If a guest's browser can't play the host's audio track, use the first one it can and say so.

### Subtitle sources

- **Inside MKV:** Mediabunny 1.66.8 doesn't read subtitle tracks, so write a small Matroska reader that runs in a Web Worker on the host. Support `S_TEXT/UTF8`, `S_TEXT/ASS` and `S_TEXT/SSA`, zlib and header-stripping compression, unknown-size clusters, and both `SimpleBlock` and `BlockGroup`.
- **Files added by the host:** .srt, .vtt and .ass. Try UTF-8 first, then Windows-1252.
- **Unsupported tracks** such as PGS and VobSub are listed as unsupported, never hidden.
- Subtitles are spread through the file, so scan in the background, starting near the current position. Send lines to guests in batches under 48 KB as they're found, and show scan progress.
- For ASS, remove `{...}` codes, turn `\N` into a line break and show plain text.

### Display

- Draw subtitles over the video, above the controls when those are visible, and keep them in fullscreen by making the whole player fullscreen.
- iPhone fullscreen uses Apple's player, so copy the lines into a native text track there.
- Each person can shift their timing in 0.1-second steps, up to 60 seconds either way.

## 10. Control channel

Every message is JSON with a `t` field, at most 64 KB. Validate all of them.

| Direction | Messages |
|---|---|
| Guest to host | `ping`, `action` (play, pause, seek), `status` (checking, loading, ready, away), `keep-playing`, `chat`, `stats`, `leave` |
| Host to guest | `pong`, `welcome` (members, film, state, tracks, recent chat), `members`, `film`, `state`, `notice` (who did what), `chat`, `stats`, `tracks` (list and host's choice), `cues`, `removed`, `ended` |

- The host stamps the sender on forwarded messages. Never trust a sender name or ID supplied by a guest.
- Chat: 1 to 1,000 characters, at most 5 messages in 5 seconds per person.
- Ignore a `state` whose `rev` isn't newer than the last one.

## 11. Stats

Each guest sends stats every 2 seconds, and the host forwards everyone's together.

| Stat | Source |
|---|---|
| Status | Room logic |
| Seconds loaded ahead | `video.buffered` |
| Distance from the room's position | Local position compared with the room clock |
| Download speed, against the film's bitrate | Film channel bytes over the last 5 seconds |
| Direct or relayed, and round-trip delay | `getStats()`, selected candidate pair |
| Dropped frames | `getVideoPlaybackQuality()` |
| Host's total upload | Sum of bytes sent on all connections |

Show status beside each name, with the rest on request. Never show or send IP addresses.

## 12. Screens

1. **Start:** pick a file, enter a name.
2. **File check:** results and warnings, then create the room.
3. **Join:** name and Join.
4. **Waiting:** waiting, turned away with a countdown, full, room not found.
5. **Room:** player, people with status, chat, requests for the host, link button.
6. **Problem:** can't play this format, connection failed, removed, room ended. Each says what to do next.

- The player has play and pause, skip and rewind, seek bar, time, volume, audio, subtitles and fullscreen.
- Shortcuts when not typing: space, left and right arrows, `F`, `M`.
- It must work at 360 px wide, with chat below the video, and be fully usable by keyboard with visible focus.
- Announce waiting states and join requests to screen readers.
- The app's name and visual style aren't decided. Use "Watch Party" and a plain dark layout, with colors and fonts in one file so they're easy to change.

## 13. Milestones

### 1. Prove the film path, then stop
Smallest version: host picks a file, one guest opens a link, the film plays from the data channel. Play, pause and seek work. Encryption, approvals and styling can wait, but keep this build off public URLs.

- [ ] MP4 and MKV with H.264 and AAC play on both sides
- [ ] MKV with AC-3 plays with sound, and the video isn't re-encoded
- [ ] Ten random seeks each resume, with audio and video within 100 ms
- [ ] Memory stays bounded through a 4 GB or larger file
- [ ] All **[verify]** items about media are answered in `DECISIONS.md`

**Hand over.** The human tests typical MKVs including HEVC, the largest file near the bitrate limit, different networks including campus or office, and an iPhone. Wait for their results.

### 2. Encryption, server and approvals
- [ ] Captured server traffic and storage contain no name, title, chat, SDP or secret
- [ ] Altered, replayed, wrongly signed and wrong-host messages are all rejected
- [ ] No peer connection exists before approval
- [ ] Every approval rule in section 6 has a test

### 3. Room behavior
- [ ] With 5 people, everyone is within 200 ms of the room after 10 minutes
- [ ] Stalls, keep playing, late joining and away behave as in section 7
- [ ] The host can refresh, pick the file again, and carry on from the same place, paused
- [ ] Two people acting at once end in the same state for everyone

### 4. Tracks, subtitles, stats and chat
- [ ] Following and personal choices work separately for audio and subtitles
- [ ] Text subtitles inside MKV match those `ffmpeg` extracts from the same file
- [ ] Stats match what network throttling is set to, within 20%

### 5. Finish, then stop
- [ ] All screens, keyboard use, small screens and error states
- [ ] Security headers in place, with no third-party requests
- [ ] `README.md` covers setup, deployment, relay secrets and known limits

**Hand over.** The human deploys it and repeats the device and network tests with the full group.

## 14. Testing

- **Unit:** clock, drift, waiting rules, ordering, sealing and signing, validators, Matroska reader, subtitle parsers.
- **End to end:** Playwright with one host and up to four guests. Its bundled Chromium lacks H.264, AAC and HEVC, so run media tests in installed Chrome (`channel: "chrome"`).
- **Fixtures**, made with `ffmpeg` by a script: H.264 with AAC in MP4 and MKV, H.264 with AC-3 in MKV, H.264 with DTS in MKV, HEVC Main 10 in MKV, two audio languages, SRT and ASS subtitles, and a file with keyframes 10 seconds apart.
- Test unsupported subtitle tracks with a hand-made track header.
- Test the relay by allowing only relayed connections (`iceTransportPolicy: "relay"`).
- You can't test real iPhones, real networks or every HEVC device. Say so at each handover.

## 15. Known limits to put in the README

- The host's upload is the ceiling. At 50 Mbps, a two-hour film can be about 36 GB for 1 friend, 18 GB for 2, 12 GB for 3 or 9 GB for 4.
- HEVC depends on each person's browser and device.
- Cloudflare can see IP addresses, connection times and how much data the relay carries.
- On direct connections, the host and each guest can discover each other's IP address.
- Guests can record or save what they watch.
- Everyone must trust whoever controls the website, because they could change its code.
- Only share films you have the right to share.
