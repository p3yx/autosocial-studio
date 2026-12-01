const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { ApprovalController } = require("../src/approval-controller");

test("download imports preserve folder layout and captions without duplicating videos", async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "autosocial-approval-import-"));
  try {
    const sourceRoot = path.join(tempDir, "profile-downloads");
    const sourceDir = path.join(sourceRoot, "creator", "video-1");
    const approvalDir = path.join(tempDir, "approval");
    fs.mkdirSync(sourceDir, { recursive: true });
    const sourceVideo = path.join(sourceDir, "clip.mp4");
    fs.writeFileSync(sourceVideo, "video content");
    fs.writeFileSync(path.join(sourceDir, "clip.description"), "Caption from TikTok");

    const approval = new ApprovalController();
    approval.dir = approvalDir;
    const options = {
      source: "profile-download",
      sourceRoot,
    };

    const first = await approval.saveDownloadedVideo(sourceVideo, options);
    const second = await approval.saveDownloadedVideo(sourceVideo, options);
    const stagedVideo = path.join(
      approvalDir,
      "Profile Download",
      "creator",
      "video-1",
      "clip.mp4"
    );

    assert.equal(first.path, "Profile Download/creator/video-1/clip.mp4");
    assert.equal(first.alreadyExists, false);
    assert.equal(second.alreadyExists, true);
    assert.equal(fs.readFileSync(stagedVideo, "utf8"), "video content");
    assert.equal(
      fs.readFileSync(path.join(path.dirname(stagedVideo), "clip.description"), "utf8"),
      "Caption from TikTok"
    );
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test("download imports reject paths outside the source folder", async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "autosocial-approval-path-"));
  try {
    const approval = new ApprovalController();
    approval.dir = path.join(tempDir, "approval");
    const outsideVideo = path.join(tempDir, "outside.mp4");
    fs.writeFileSync(outsideVideo, "video content");

    await assert.rejects(
      approval.saveDownloadedVideo(outsideVideo, {
        source: "auto-download",
        sourceRoot: path.join(tempDir, "downloads"),
      }),
      /inside its download folder/
    );
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
