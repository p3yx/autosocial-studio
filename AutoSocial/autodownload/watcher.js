/**
 * TikTok Auto-Downloader -> Approval Pipeline
 *
 * Polls a TikTok channel on a schedule. When new videos are found,
 * downloads them and saves them to the dashboard's approval folder.
 *
 * Config is read from .env (WATCH_CHANNEL, WATCH_INTERVAL, etc.)
 * CLI flags override env: --channel, --interval, --max
 *
 * Usage:
 *   node autodownload/watcher.js
 *   node autodownload/watcher.js --channel "@someone" --interval 5
 */

const { execFile } = require("child_process");
const path = require("path");
const fs = require("fs");

// Load .env from project root
require("dotenv").config({ path: path.resolve(__dirname, "..", ".env") });

const { config } = require("../src/config");
const { ApprovalController } = require("../src/approval-controller");
const { extractYtDlpVideoPaths } = require("../src/download-utils");
const args = process.argv.slice(2);

function getArg(name, fallback) {
    const idx = args.indexOf(`--${name}`);
    const val = idx !== -1 ? args[idx + 1] : undefined;
    if (!val || val.startsWith("--")) return fallback;
    return val;
}

const CHANNEL = getArg("channel", config.autoDownload.channel);
const INTERVAL = parseInt(getArg("interval", String(config.autoDownload.interval)), 10);
const MAX_VIDEOS = parseInt(getArg("max", String(config.autoDownload.maxVideos)), 10);
const MIN_VIEWS = parseInt(getArg("min-views", String(config.autoDownload.minViews || 0)), 10);
const BASE_DIR = __dirname;
const YT_DLP = path.join(BASE_DIR, "yt-dlp.exe");
const DOWNLOADS = path.join(BASE_DIR, "downloads");
const ARCHIVE = path.join(BASE_DIR, "archive.txt");
const approval = new ApprovalController();

const CHANNEL_URL = CHANNEL.startsWith("http")
    ? CHANNEL
    : `https://www.tiktok.com/${CHANNEL}`;

function log(msg) {
    const ts = new Date().toLocaleTimeString();
    console.log(`[${ts}] ${msg}`);
}

function ensureDir(dir) {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

/**
 * Copy a downloaded video into Approval while preserving its source file.
 */
async function saveToApproval(videoPath) {
    const result = await approval.saveDownloadedVideo(videoPath, {
        source: "auto-download",
        sourceRoot: DOWNLOADS,
    });
    log(`${result.alreadyExists ? "Already in" : "Saved to"} Approval: ${result.path}`);
}

function runYtDlp() {
    return new Promise((resolve) => {
        const dlArgs = [
            "--no-warnings",
            "--write-description",
            "-S", "vcodec:h264,res,acodec",
            "--playlist-items", `1:${MAX_VIDEOS}`,
            "--download-archive", ARCHIVE,
            "-o", path.join(DOWNLOADS, "%(uploader)s", "%(upload_date)s_%(id)s.%(ext)s"),
        ];

        if (MIN_VIEWS > 0) {
            dlArgs.push("--match-filter", `view_count >= ${MIN_VIEWS}`);
        }

        dlArgs.push(CHANNEL_URL);

        log(`Checking ${CHANNEL_URL} for new videos...`);

        execFile(YT_DLP, dlArgs, { timeout: 180_000 }, (err, stdout, stderr) => {
            if (stdout) {
                const lines = stdout.trim().split("\n");
                lines.forEach((line) => log(`  yt-dlp: ${line}`));
            }
            if (err) {
                if (err.code === 101 || (stderr && stderr.includes("has already been recorded"))) {
                    log("No new videos found.");
                    return resolve([]);
                }
                log(`yt-dlp error: ${err.message}`);
                return resolve([]);
            }

            resolve(extractYtDlpVideoPaths(stdout));
        });
    });
}

async function poll() {
    const newFiles = await runYtDlp();

    if (newFiles.length > 0) {
        log(`${newFiles.length} new video(s) downloaded. Saving to Approval...`);
        for (const filePath of newFiles) {
            log(`  Processing: ${path.basename(filePath)}`);
            await saveToApproval(filePath);
        }
        log("Approval import complete.");
    }
}

function listDownloadedVideos(directory = DOWNLOADS) {
    if (!fs.existsSync(directory)) return [];
    const videos = [];
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
        const entryPath = path.join(directory, entry.name);
        if (entry.isDirectory()) {
            videos.push(...listDownloadedVideos(entryPath));
        } else if (entry.isFile() && /\.(mp4|mov|webm|avi|mkv)$/i.test(entry.name)) {
            videos.push(entryPath);
        }
    }
    return videos.sort((a, b) => a.localeCompare(b));
}

async function main() {
    ensureDir(DOWNLOADS);

    log("Auto-Download -> Approval Pipeline");
    log(`Channel:    ${CHANNEL_URL}`);
    log(`Interval:   Every ${INTERVAL} minutes`);
    log(`Max check:  Last ${MAX_VIDEOS} videos per poll`);
    log(`Min views:  ${MIN_VIEWS > 0 ? MIN_VIEWS : "None"}`);
    log("Destination: Approval page");
    log(`Downloads:  ${DOWNLOADS}`);
    log(`Archive:    ${ARCHIVE}`);

    const existingVideos = listDownloadedVideos();
    if (existingVideos.length) {
        log(`Importing ${existingVideos.length} existing download(s) into Approval.`);
        for (const videoPath of existingVideos) {
            await saveToApproval(videoPath);
        }
    }

    await poll();

    setInterval(() => {
        poll().catch((error) => {
            log(`Poll error: ${error.message}`);
        });
    }, INTERVAL * 60 * 1000);

    log(`Next check in ${INTERVAL} minutes. Press Ctrl+C to stop.`);
}

main().catch((error) => {
    log(`Fatal error: ${error.message}`);
    process.exitCode = 1;
});
