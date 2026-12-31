<p align="center">
  <a href="https://wildlands.theinhumaneme.workers.dev">
    <img src="docs/hero.svg" alt="Wildlands Watchparty. Ten friends on a hill at night, watching a film on a huge screen between the mountains." width="100%">
  </a>
</p>

<h3 align="center">You have the film. They have a browser. That's enough.</h3>

<p align="center">
  <a href="https://wildlands.theinhumaneme.workers.dev"><b>Open Wildlands Watchparty</b></a> ·
  <a href="#how-a-room-works">How it works</a> ·
  <a href="#nobody-else-can-look-in">Privacy</a> ·
  <a href="#run-it-on-your-computer">Run it</a> ·
  <a href="#good-to-know">Limits</a>
</p>

Screen sharing turns a beautiful film into a blurry slideshow, and "3, 2, 1, play" falls apart at the first bathroom break.
Wildlands Watchparty plays the **original file** from your computer in up to nine other browsers at once, and keeps everyone on the same
moment. There's nothing to install, no account, and no upload to wait for.

![A film playing in Wildlands Watchparty, with five people in the room and a chat next to it](docs/screenshot.png)

| | |
|---|---|
| **The real picture** | 1080p, 4K, HEVC, 10-bit: the video is never converted, only sent. |
| **Really together** | In our tests on one computer, ten people stayed within 0.2 seconds of each other. |
| **Room for everyone's taste** | Each person can pick their own subtitles and sound track, and adjust timing, size and position. |
| **One room, many films** | Change the film or the host. The link stays the same. |
| **Easy on your upload** | Guests pass the film on, so the host sends three copies instead of nine. |
| **Private** | The server can't see the film, its title, your names or your chat. |

## How a room works

<img src="docs/room.svg" alt="The film goes from the host's computer straight to each guest. The server only passes on sealed messages while people connect." width="100%">

1. **The host opens a room and picks a film.** The file stays where it is. The browser reads the parts it needs, when it
   needs them.
2. **Guests open the link and ask to join.** The host lets each of them in. Until then they learn nothing about the room.
3. **The server introduces them.** It passes on sealed messages until the browsers have found each other. The film and
   everything people do then go directly from browser to browser, over WebRTC.

If a direct connection isn't possible, an optional [relay](#relay) can pass on the encrypted data.

## Everyone sees the same moment

<img src="docs/together.svg" alt="Small differences are left alone, medium ones are made up by playing slightly faster or slower, and large ones by jumping. If someone has to load, everyone waits." width="100%">

The host's clock is the truth. Every guest measures how far they are from it and closes the gap in the gentlest way that
works:

| Distance | What happens |
|---|---|
| Under 0.08 s | Nothing. Nobody can tell. |
| Up to 1 s | The film plays up to 5% faster or slower until it fits. |
| More than 1 s | It jumps. |

Anyone can play, pause or skip. The host decides the order, so two people pressing at once can't split the room. If
someone's connection hiccups, the film waits, says who it's waiting for, and offers **Keep playing**.

## The flame gets passed on

<img src="docs/sharing.svg" alt="Without help, the host sends nine copies of the film. When guests pass it on, the host sends three." width="100%">

Sending a film to nine people takes nine times the upload, and home connections are bad at that. So the host lights the
first few fires, and guests light the rest.

- **The host plans it.** Three guests get the film from the host, and pass it on to up to two others each. Who helps depends
  on how fast they really are.
- **Everyone has backups.** Up to two other guests, and always the host. When a helper left in the middle of our test, the film
  didn't stop.
- **Nobody is overloaded.** A guest starts by helping one person, and gets a second only if that goes well. Phones never help.
- **Nobody can tamper with it.** The film travels in pieces of 256 KB, and each piece from a guest must match the host's
  SHA-256 fingerprint. Whoever sends something else is never asked again.
- **You can opt out.** Under "Advanced info", anyone can get the film straight from the host, or stop helping.

With ten people, the host limited to 8 mbps and each guest to 4 mbps:

| | Straight from the host | Passed on |
|---|---|---|
| Copies the host sends | 9 | **about 3** |
| Until everyone plays on after a skip | 26 s | **12–14 s** |

That was on one computer with simulated speeds. It hasn't been measured between real homes yet.

## From file to picture

<img src="docs/film.svg" alt="The file is sent in pieces, each checked. The picture is never converted, and sound only if the browser can't play it." width="100%">

Browsers can't open an MKV by themselves. Wildlands Watchparty unpacks it with [Mediabunny](https://mediabunny.dev) and hands the
picture to the browser's own player, frame for frame. One test compares every frame that reaches a guest with the original
file, byte for byte. Only sound that a browser can't play, such as DTS, is converted, by each person's own device.

Before the film starts, everyone's browser plays a tiny hidden clip to check that it really can show this kind of video.

## Pass the torch

<img src="docs/torch.svg" alt="The host can hand the room to someone else with a signature. If the host disappears, whoever has been there longest takes over." width="100%">

A room belongs to the people in it, not to a film. It lasts as long as anyone is there, and for 24 hours after.

The host can make anyone else the host, who then picks a film from *their* computer. If the host is gone for 30 seconds,
whoever has been there longest takes over. Each handover is signed, back to whoever opened the room, so neither the server
nor a stranger can make themselves the host. The film stops when the host changes, because it came from their computer.

## Nobody else can look in

<img src="docs/sealed.svg" alt="The part of the link after the hash holds the room's secret. Browsers never send it to the server, so the server can't read anything." width="100%">

Everything after the `#` in a link stays in the browser. That part holds a random secret, which encrypts the setup messages, and the
fingerprint of the key of whoever opened the room, which proves that you reached the right host. The film, chat and
controls are then encrypted by WebRTC between the browsers themselves.

Encryption uses only what browsers have built in. There are no trackers, no analytics, and nothing is loaded from other sites.

> [!NOTE]
> Treat the link like a key to your home: whoever has it can knock, though the host still has to open. And as with any web
> app, you trust whoever runs the site to deliver honest code. If that isn't you, [run your own](#put-it-online).

## Under the hood

| | |
|---|---|
| **App** | TypeScript, React and Vite. The first page is 73 kB, and the player follows while you type your name. |
| **Film** | Mediabunny for MP4 and MKV, Media Source Extensions for playing. |
| **Connections** | WebRTC data channels, one for the film and one for everything else. |
| **Server** | A Cloudflare Worker with one Durable Object per room. |
| **Security** | WebCrypto: AES-GCM, ECDSA P-256, HKDF and SHA-256. Private keys can't be exported. |

```text
src/
  ui/       what you see
  room/     rules without any network: the clock, following it, who gets in, who passes the film on
  net/      connections, sending the film, fetching and checking pieces
  media/    unpacking films, playing them, converting sound, finding subtitles
  crypto/   keys, sealing messages, signing handovers
shared/     messages and limits that both sides agree on
worker/     the server
test/       unit tests, and tests that watch films in real browsers
```

It's light while it runs. Playing keeps the page's main thread 1–4% busy, even for a host with nine guests. A film starts in
about 0.3 seconds, and the subtitles in an 800 MB film are found in about 2.

The full plan is in [SPEC.md](SPEC.md). Every choice made along the way, with its reason and what was measured, is in
[DECISIONS.md](DECISIONS.md).

## Keys

| Key | |
|---|---|
| <kbd>Space</kbd> | Play or pause |
| <kbd>←</kbd> <kbd>→</kbd> | Skip 10 seconds |
| <kbd>M</kbd> | Mute |
| <kbd>F</kbd> | Fullscreen |

## Run it on your computer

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

The drawings on this page come from `node scripts/make-illustrations.mjs`.

## Put it online

Log in once with `npx wrangler login`, then:

```bash
npm run deploy
```

It goes to https://wildlands.theinhumaneme.workers.dev. To check a deployed site with the browser tests, set `SITE` to its
address: `SITE=https://… npm run test:e2e`.

### Relay

Without a relay, some networks can't connect. Create a TURN key under Realtime in the Cloudflare dashboard, then store it:

```bash
npx wrangler secret put TURN_KEY_ID
```

```bash
npx wrangler secret put TURN_API_TOKEN
```

For local use, put both in a file named `.dev.vars` instead. A guest gets short-lived relay credentials only after the host
has let them in. The relay passes on encrypted data that it can't read.

## Good to know

- **Not tried yet:** real phones, Safari as a guest, passing the film on between separate homes, and the relay. Long distances
  have only been simulated: 250 ms there and back, with up to 2% of packets lost.
- **Upload speed is the ceiling.** If everyone gets the film straight from the host, then
  with 50 mbps, a two-hour film can be about 36 GB for one friend, 18 GB for two, 12 GB for three, 9 GB for four or 4 GB for
  nine. "Advanced info" shows the host how many friends a film suits that way. When guests help, the host sends at most three copies, but it only works as well as their upload speeds.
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

## Thanks

The connection, film transfer and player code started from [howardchung/watchparty](https://github.com/howardchung/watchparty)
(MIT, see [licenses](licenses/howardchung-watchparty.txt)).
