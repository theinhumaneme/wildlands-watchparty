# Wildlands

Watch a video file from your computer in sync with friends, straight from browser to browser. The full plan is in
[SPEC.md](SPEC.md), and choices made along the way are in [DECISIONS.md](DECISIONS.md).

**Status: milestone 3.** Up to four guests watch in sync. Each one asks to join and the host lets them in. Setup messages
are end-to-end encrypted, so the server can't read names, the film's title or connection details. The film waits for
anyone it's loading for, and the host can refresh, pick the file again and carry on. Subtitles, audio tracks, stats and
chat are still to come.

## Run it on this computer

Needs Node 24.

```bash
npm install
```

```bash
npm run dev
```

Open http://localhost:8787, enter a name, pick a file, and open the link in another window.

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

For local use, put both in a file named `.dev.vars` instead.
