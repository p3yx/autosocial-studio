const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { AutoDownloadController } = require("../src/autodownload-controller");
const { ApprovalController } = require("../src/approval-controller");

test("auto-download saves new videos and captions to Approval instead of platform queues", async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "autosocial-autodownload-"));
  try {
    const downloadsDir = path.join(tempDir, "downloads");
    const sourceDir = path.join(downloadsDir, "creator", "20261201_video");
    const approvalDir = path.join(tempDir, "approval");
    fs.mkdirSync(sourceDir, { recursive: true });
    const videoPath = path.join(sourceDir, "clip.mp4");
    fs.writeFileSync(videoPath, "video content");
    fs.writeFileSync(path.join(sourceDir, "clip.description"), "Original caption");

    const approval = new ApprovalController();
    approval.dir = approvalDir;
    const controller = Object.create(AutoDownloadController.prototype);
    Object.assign(controller, {
      accountId: "test-account",
      isDownloading: false,
      running: false,
      totalDownloaded: 0,
      interval: 10,
      downloadsDir,
      _approvalQueue: Promise.resolve(),
      log() {},
      saveToApproval: (options) =>
        approval.saveDownloadedVideo(options.videoPath, options),
      _runYtDlp: async () => [videoPath],
    });

    await controller._poll();

    const stagedVideo = path.join(
      approvalDir,
      "Auto Download",
      "creator",
      "20261201_video",
      "clip.mp4"
    );
    assert.equal(fs.readFileSync(stagedVideo, "utf8"), "video content");
    assert.equal(
      fs.readFileSync(path.join(path.dirname(stagedVideo), "clip.description"), "utf8"),
      "Original caption"
    );
    assert.equal(controller.totalDownloaded, 1);
    assert.equal(fs.existsSync(path.join(tempDir, "queues")), false);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test("saving Auto Download settings stages existing videos in Approval", async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "autosocial-autodownload-backfill-"));
  try {
    const downloadsDir = path.join(tempDir, "downloads");
    const sourceDir = path.join(downloadsDir, "creator");
    const approvalDir = path.join(tempDir, "approval");
    fs.mkdirSync(sourceDir, { recursive: true });
    const videoPath = path.join(sourceDir, "older.mp4");
    fs.writeFileSync(videoPath, "old video");
    fs.writeFileSync(path.join(sourceDir, "older.description"), "Old caption");

    const approval = new ApprovalController();
    approval.dir = approvalDir;
    const controller = Object.create(AutoDownloadController.prototype);
    Object.assign(controller, {
      channel: "",
      interval: 10,
      maxVideos: 5,
      minViews: 0,
      maxViews: 0,
      accountId: "test-backfill",
      running: false,
      downloadsDir,
      _approvalQueue: Promise.resolve(),
      _saveState: async () => {},
      saveToApproval: (options) =>
        approval.saveDownloadedVideo(options.videoPath, options),
      log() {},
    });

    await controller.configure({ interval: 5 });
    await controller._backfillPromise;

    assert.equal(
      fs.readFileSync(
        path.join(approvalDir, "Auto Download", "creator", "older.mp4"),
        "utf8"
      ),
      "old video"
    );
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
