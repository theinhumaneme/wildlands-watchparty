import { defineConfig } from "@playwright/test";

const port = 8799;

export default defineConfig({
  testDir: "test/e2e",
  timeout: 90_000,
  workers: 5,
  fullyParallel: true,
  use: {
    baseURL: `http://localhost:${port}`,
    // The app never asks for these. Without them Chrome connects only through the default route, which is a dead end
    // between two pages on one computer when that route is a VPN.
    permissions: ["microphone", "camera"],
    // Chrome for Testing, which has H.264, AAC and (with a GPU) HEVC. Set CHANNEL=chrome to use installed Chrome.
    channel: process.env.CHANNEL ?? "chromium",
    launchOptions: { args: ["--autoplay-policy=no-user-gesture-required"] },
  },
  webServer: {
    command: `npx vite build && npx wrangler dev --port ${port}`,
    port,
    reuseExistingServer: true,
  },
});
