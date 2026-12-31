import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { expectPlaying, fixture, openRoom } from "./room";

/** Hashes of each video frame's compressed bytes, in the order they're stored. */
function videoFrames(path: string): string[] {
  const args = ["-v", "error", "-select_streams", "v", "-show_packets", "-show_data_hash", "md5"];
  const output = execFileSync("ffprobe", [...args, "-show_entries", "packet=data_hash", "-of", "csv=p=0", path], {
    encoding: "utf8",
  });
  return output.trim().split("\n");
}

for (const file of ["h264-ac3.mkv", "hevc10-aac.mkv"]) {
  test(`the video in ${file} reaches the guest's player byte for byte`, async ({ browser }, info) => {
    const { host, guest } = await openRoom(browser, file, (page) =>
      page.addInitScript(() => {
        const store = window as unknown as { appended: Uint8Array[] };
        store.appended = [];
        const append = SourceBuffer.prototype.appendBuffer;
        SourceBuffer.prototype.appendBuffer = function (data) {
          // The short test clip that comes before the film isn't part of it
          if (!document.querySelector(".codec-test")) {
            store.appended.push(new Uint8Array(data as Uint8Array<ArrayBuffer>));
          }
          append.call(this, data);
        };
      }),
    );
    await host.getByRole("button", { name: "Play" }).click();
    await expectPlaying(guest);
    const base64 = await guest.evaluate(async () => {
      const { appended } = window as unknown as { appended: Uint8Array<ArrayBuffer>[] };
      const reader = new FileReader();
      reader.readAsDataURL(new Blob(appended));
      await new Promise((resolve) => (reader.onload = resolve));
      return (reader.result as string).split(",")[1]!;
    });
    const received = info.outputPath("received.mp4");
    writeFileSync(received, Buffer.from(base64, "base64"));

    const played = videoFrames(received);
    expect(played.length).toBeGreaterThan(24 * 20);
    expect(played.length).toBeLessThan(24 * 40); // It shouldn't load much more than 30 seconds ahead
    expect(played).toEqual(videoFrames(fixture(file)).slice(0, played.length));
    console.log(`${file}: ${played.length} frames identical to the original`);
  });
}
