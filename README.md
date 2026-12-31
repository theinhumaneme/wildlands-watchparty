# Watch Party

Watch a video file from your computer in sync with friends, straight from browser to browser. The full plan is in
[SPEC.md](SPEC.md), and choices made along the way are in [DECISIONS.md](DECISIONS.md).

**Status: milestone 1.** The film plays for one guest, and play, pause and seek work from both sides. There is no
encryption of the setup messages and no approval yet: anyone with the link gets in. Keep it off public addresses.

## Run it on this computer

Needs Node 24.

```bash
npm install
```

```bash
npm run dev
```

Open http://localhost:8787, pick a file, and open the link in another window.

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

The memory test is skipped unless its 5 GB film exists: `npm run fixtures -- --large`.

## Relay

Without a relay, some networks can't connect. Create a TURN key under Realtime in the Cloudflare dashboard, then store it:

```bash
npx wrangler secret put TURN_KEY_ID
```

```bash
npx wrangler secret put TURN_API_TOKEN
```

For local use, put both in a file named `.dev.vars` instead.
