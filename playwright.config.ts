import { defineConfig, devices } from "@playwright/test";

const port = 8799;
/** A server that forgets empty rooms after a second. */
const forgetfulPort = 8798;
/** Set SITE to test a deployed address instead of this code. */
const site = process.env.SITE;

export default defineConfig({
  testDir: "test/e2e",
  timeout: 90_000,
  workers: 4,
  fullyParallel: true,
  use: { baseURL: site ?? `http://localhost:${port}`, actionTimeout: 25_000 },
  projects: [
    {
      name: "chrome",
      use: {
        // Chrome for Testing, which has H.264, AAC and HEVC. Set CHANNEL=chrome to use an installed Chrome.
        channel: process.env.CHANNEL ?? "chromium",
        // The fake device flag keeps this browser away from the real microphone and camera
        launchOptions: { args: ["--autoplay-policy=no-user-gesture-required", "--use-fake-device-for-media-stream"] },
        // Neither the app nor the tests use these. Without them Chrome connects only through the default route, which is
        // a dead end between two pages on one computer when that route is a VPN.
        permissions: ["microphone", "camera"],
      },
    },
    // These two can't be made to connect past a VPN, so only what doesn't need a connection is tested in them
    {
      name: "firefox",
      testMatch: "player.spec.ts",
      use: {
        ...devices["Desktop Firefox"],
        launchOptions: {
          firefoxUserPrefs: { "media.autoplay.default": 0 },
        },
      },
    },
    { name: "webkit", testMatch: "player.spec.ts", use: devices["Desktop Safari"] },
  ],
  webServer: site
    ? undefined
    : [
        { command: `npx vite build && npx wrangler dev --port ${port}`, port, reuseExistingServer: true },
        {
          command: `mkdir -p dist && npx wrangler dev --port ${forgetfulPort} --var ROOM_LIFETIME:1000 --persist-to .wrangler/forgetful`,
          port: forgetfulPort,
          reuseExistingServer: true,
        },
      ],
});
