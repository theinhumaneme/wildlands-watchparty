# Wildlands

Watch a video file from your computer in sync with friends, straight from browser to browser. The full plan is in
[SPEC.md](SPEC.md), and choices made along the way are in [DECISIONS.md](DECISIONS.md).

**Status: milestone 5.** Everything in the plan is built. Still to do, with the real group: test on everyone's own devices
and networks, and through a relay.

- Someone opens a room and becomes its host. Up to nine others join through a link, and the host lets each one in.
- The host picks an MP4 or MKV file from their computer, and later another one, in the same room.
- The host can make anyone else the host. If the host is gone for 30 seconds, whoever has been there longest takes over.
- The room and its link last as long as anyone is there, and for 24 hours after. People who were let in come back without
  asking again.
- With three or more guests, they pass the film on to each other, so the host sends two or three copies instead of one each.
- Everyone sees the original video, never converted, within about 0.2 seconds of each other.
- Anyone can play, pause and move through the film, and it waits for anyone it's loading for.
- Audio and subtitles follow the host until someone chooses their own. So do the sound's delay, and the delay, size and
  height of subtitles.
- There's chat, and "Advanced info" shows the file's details and why a film stalls.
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

Open http://localhost:8787, enter a name, create a room, and open its link in another window.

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

Two tests check that five and ten people stay together, for 40 seconds. For ten minutes:

```bash
TOGETHER_SECONDS=600 npm run test:e2e -- --project=chrome -g "ten people"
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

- **Upload speed is the ceiling.** If everyone gets the film straight from the host, then with 50 Mbps, a two-hour film can be about 36 GB for one friend, 18 GB for
  two, 12 GB for three, 9 GB for four or 4 GB for nine. "Advanced info" shows the host how many friends a film suits
  that way. When guests help, the host sends at most three copies, but it only works as well as their upload speeds.
- **Phones, and guests who can't connect to each other, don't pass the film on.** Guests can turn it off for themselves
  under "Advanced info", or get the film straight from the host.
- **Playing a film for everyone needs a computer.** Phones and tablets can watch, chat, and host a room without a film.
- **The film stops when the host changes**, because it comes from the host's computer. If the new host has the same file,
  picking it goes on from the same place.
- **A host whose computer loses power or its connection is noticed later**, after about a minute and a half, because it
  doesn't hang up.
- **HEVC depends on the browser and device.** Chrome is the safest choice. On Windows it may also need Microsoft's HEVC
  Video Extensions. The app tests this before the film starts, and the host sees who can't watch. Firefox can play most
  HEVC films only from the beginning, without moving through them.
- **Subtitles that are pictures (PGS, VobSub) can't be shown**, and neither can text subtitles inside an MP4. Add an SRT,
  WebVTT or ASS file instead. It's shown as plain text.
- **Cloudflare can see** IP addresses, when people connect, and how much data goes through the relay.
- **People who are connected directly can find out each other's IP address.** That's the host and each guest, and guests who
  pass the film on to each other. The app doesn't show them.
- **Guests can record or save what they watch.** Nothing can prevent that.
- **Anyone the host lets in could become the host** if the host is gone. The server can't choose a host by itself.
- **Everyone has to trust whoever controls the website**, because it delivers the code that does the encrypting.
- **Only share films you have the right to share.**
