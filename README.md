# Wildlands

Watch a video file from your computer in sync with friends, straight from browser to browser. The full plan is in
[SPEC.md](SPEC.md), and choices made along the way are in [DECISIONS.md](DECISIONS.md).

**Status: milestone 5.** Everything in the plan is built. Still to do, with the real group: test on everyone's own devices
and networks, and through a relay.

- The host picks an MP4 or MKV file, and up to four guests join through a link. The host lets each one in.
- Everyone sees the original video, never converted, within about 0.2 seconds of each other.
- Anyone can play, pause and move through the film, and it waits for anyone it's loading for.
- Audio and subtitles follow the host until someone chooses their own. So do the sound's delay, and the delay, size and
  height of subtitles.
- There's chat, and stats that show why a film stalls.
- Everything between people is end-to-end encrypted. The server can't read names, chat, the film's title or the film.

Keys: space plays and pauses, the left and right arrows skip 10 seconds, `M` mutes and `F` is fullscreen.

## Run it on this computer

Needs Node 24.

```bash
npm install
```

```bash
npm run dev
```

Open http://localhost:8787, pick a file, enter a name, and open the link in another window.

If the second window can't connect and this computer uses a VPN, turn it off for this test. Many VPNs drop traffic
between two windows on the same computer.

## Test it

The test films are made with `ffmpeg`.

```bash
npm run fixtures
```

```bash
npx playwright install chromium firefox webkit
```

```bash
npm test
```

```bash
npm run test:e2e
```

One test checks that five people stay together, for 40 seconds. For ten minutes:

```bash
TOGETHER_SECONDS=600 npm run test:e2e -- --project=chrome -g "five people"
```

The memory test is skipped unless its 5 GB film exists: `npm run fixtures -- --large`.

## Deploy

Log in once with `npx wrangler login`, then:

```bash
npm run deploy
```

It goes to https://wildlands.theinhumaneme.workers.dev. To check a deployed site with the browser tests, set `SITE` to its
address: `SITE=https://… npm run test:e2e`.

## Relay

Without a relay, some networks can't connect. Create a TURN key under Realtime in the Cloudflare dashboard, then store it:

```bash
npx wrangler secret put TURN_KEY_ID
```

```bash
npx wrangler secret put TURN_API_TOKEN
```

For local use, put both in a file named `.dev.vars` instead. A guest gets short-lived relay credentials only after the host
has let them in. The relay passes on encrypted data that it can't read.

## Known limits

- **The host's upload speed is the ceiling.** With 50 Mbps, a two-hour film can be about 36 GB for one friend, 18 GB for
  two, 12 GB for three or 9 GB for four. The file check shows how many friends a film suits.
- **Hosting needs a computer.** Guests can watch on phones and tablets.
- **HEVC depends on the browser and device.** Chrome is the safest choice. On Windows it may also need Microsoft's HEVC
  Video Extensions. The app tests this before the film starts, and the host sees who can't watch. Firefox can play most
  HEVC films only from the beginning, without moving through them.
- **Subtitles that are pictures (PGS, VobSub) can't be shown**, and neither can text subtitles inside an MP4. Add an SRT,
  WebVTT or ASS file instead. It's shown as plain text and has to be added again after the host refreshes.
- **Cloudflare can see** IP addresses, when people connect, and how much data goes through the relay.
- **On a direct connection, the host and each guest can find out each other's IP address.** The app doesn't show them.
- **Guests can record or save what they watch.** Nothing can prevent that.
- **Everyone has to trust whoever controls the website**, because it delivers the code that does the encrypting.
- **Only share films you have the right to share.**
