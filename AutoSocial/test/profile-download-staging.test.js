const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { ProfileDownloadController } = require("../src/profile-download-controller");

test("profile downloads are copied into Approval with their source folder", async () => {
  const downloadsDir = fs.mkdtempSync(path.join(os.tmpdir(), "autosocial-profile-download-"));
  try {
    const sourceDir = path.join(downloadsDir, "creator");
    fs.mkdirSync(sourceDir, { recursive: true });
    const videoPath = path.join(sourceDir, "clip.mp4");
    fs.writeFileSync(videoPath, "profile video");
    const saved = [];
    const controller = Object.create(ProfileDownloadController.prototype);
    Object.assign(controller, {
      downloadsDir,
      saveToApproval: async (item) => {
        saved.push(item);
        return { path: "Profile Download/creator/clip.mp4" };
      },
      log() {},
    });

    await controller._saveDownloadedVideos([videoPath]);

    assert.equal(saved.length, 1);
    assert.equal(saved[0].videoPath, videoPath);
    assert.equal(saved[0].source, "profile-download");
    assert.equal(saved[0].sourceRoot, downloadsDir);
  } finally {
    fs.rmSync(downloadsDir, { recursive: true, force: true });
  }
});
