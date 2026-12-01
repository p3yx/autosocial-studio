const test = require("node:test");
const assert = require("node:assert/strict");

const { extractYtDlpVideoPaths } = require("../src/download-utils");

test("yt-dlp output prefers merged video files over temporary format downloads", () => {
  const output = [
    "[download] Destination: D:\\downloads\\clip.f137.mp4",
    '[Merger] Merging formats into "D:\\downloads\\clip.mp4"',
  ].join("\n");

  assert.deepEqual(extractYtDlpVideoPaths(output), ["D:\\downloads\\clip.mp4"]);
});

test("yt-dlp output ignores non-video destinations and duplicate paths", () => {
  const output = [
    "[download] Destination: D:\\downloads\\clip.mp4",
    "[download] Destination: D:\\downloads\\clip.mp4",
    "[download] Destination: D:\\downloads\\clip.info.json",
  ].join("\n");

  assert.deepEqual(extractYtDlpVideoPaths(output), ["D:\\downloads\\clip.mp4"]);
});
