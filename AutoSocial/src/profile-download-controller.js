/**
 * ProfileDownloadController
 *
 * One-off downloader allowing the user to scrape a specific TikTok channel
 * with filters (like min-views), preserving originals in autodownload/profile_downloads/
 * and copying completed videos to the Approval folder.
 */

const fsSync = require("fs");
const path = require("path");
const { execFile } = require("child_process");
const { config } = require("./config");
const { enrichRecentSlideshowDownloads } = require("./tiktok-slideshow-downloader");
const { extractYtDlpVideoPaths } = require("./download-utils");

function nowIso() {
    return new Date().toISOString();
}

function ensureDir(dir) {
    if (!fsSync.existsSync(dir)) fsSync.mkdirSync(dir, { recursive: true });
}

class ProfileDownloadController {
    constructor({ saveToApproval } = {}) {
        this.running = false;
        this.logs = [];
        this.saveToApproval = saveToApproval;

        this.baseDir = path.resolve(config.projectRoot, "autodownload");
        const bundled = path.join(this.baseDir, "yt-dlp.exe");
        this.ytDlp = fsSync.existsSync(bundled) ? bundled : "yt-dlp";
        this.downloadsDir = path.join(this.baseDir, "profile_downloads");

        ensureDir(this.downloadsDir);
    }

    log(message, level = "info") {
        const entry = { at: nowIso(), level, message };
        this.logs.unshift(entry);
        this.logs = this.logs.slice(0, 120);
        const prefix = `[${entry.at}] [profile-download]`;
        if (level === "error") {
            console.error(`${prefix} ${message}`);
        } else {
            console.log(`${prefix} ${message}`);
        }
    }

    _channelUrl(channel) {
        let ch = String(channel).trim();
        if (ch.startsWith("http")) return ch;
        if (!ch.startsWith("@")) ch = "@" + ch;
        return `https://www.tiktok.com/${ch}`;
    }

    async start({ channel, minViews, maxVideos, scanOnly }) {
        if (this.running) {
            return { ok: false, error: "A profile download is already in progress." };
        }
        if (!channel) {
            return { ok: false, error: "No channel provided." };
        }

        const max = parseInt(maxVideos, 10) || 0;
        const min = parseInt(minViews, 10) || 0;
        const isScan = Boolean(scanOnly);
        const url = this._channelUrl(channel);

        this.running = true;
        this.logs = [];

        this.log(`Starting Profile ${isScan ? "Scan" : "Download"} - Target: ${url}`);
        this.log(`Parameters - Max loop: ${max > 0 ? max : "All"} videos, Minimum views: ${min > 0 ? min : "None"}`);

        this._runYtDlp(url, min, max, isScan)
            .then(() => {
                this.log("Profile download session finished.");
                this.running = false;
            })
            .catch((err) => {
                this.log(`Profile download error: ${err.message}`, "error");
                this.running = false;
            });

        return { ok: true };
    }

    _runYtDlp(url, minViews, maxVideos, scanOnly) {
        return new Promise((resolve) => {
            const startedAtMs = Date.now();
            const dlArgs = [
                "--no-warnings",
                "-S", "vcodec:h264,res,acodec"
            ];

            if (maxVideos > 0) {
                dlArgs.push("--playlist-items", `1:${maxVideos}`);
            }

            if (scanOnly) {
                dlArgs.push("--simulate");
                dlArgs.push("--print", "Found Video - ID: %(id)s | Views: %(view_count)s");
            } else {
                dlArgs.push("-o", path.join(this.downloadsDir, "%(uploader)s", "%(upload_date)s_%(id)s.%(ext)s"));
                dlArgs.push("--write-description");
                dlArgs.push("--write-info-json");
            }

            if (minViews > 0) {
                dlArgs.push("--match-filter", `view_count >= ${minViews}`);
            }

            dlArgs.push(url);

            this.log(`Checking ${url} for videos matching criteria...`);

            execFile(this.ytDlp, dlArgs, { timeout: 300_000 }, async (err, stdout, stderr) => {
                if (stdout) {
                    const lines = stdout.trim().split("\n").filter(Boolean);
                    lines.forEach((line) => this.log(`  yt-dlp: ${line}`));
                }
                if (stderr) {
                    const lines = stderr.trim().split("\n").filter(Boolean);
                    lines.forEach((line) => this.log(`  yt-dlp: ${line}`));
                }
                if (!scanOnly && !err) {
                    try {
                        const summary = await enrichRecentSlideshowDownloads(
                            this.downloadsDir,
                            startedAtMs,
                            (message, level = "info") => this.log(message, level)
                        );

                        if (summary.processed > 0) {
                            this.log(
                                `Slideshow enrichment complete - processed ${summary.processed} post(s), saved ${summary.images} image(s).`
                            );
                        }
                    } catch (slideshowError) {
                        this.log(`Slideshow enrichment failed: ${slideshowError.message}`, "error");
                    }
                }

                if (!scanOnly) {
                    await this._saveDownloadedVideos(extractYtDlpVideoPaths(stdout));
                }

                if (err) {
                    if (err.code === 101) {
                        this.log("Search criteria likely returned no videos.");
                    } else {
                        this.log(`yt-dlp error: ${err.message}`, "error");
                    }
                }

                resolve();
            });
        });
    }

    async _saveDownloadedVideos(videoPaths) {
        if (typeof this.saveToApproval !== "function") {
            if (videoPaths.length) {
                this.log("Approval folder integration is not configured.", "error");
            }
            return;
        }

        for (const videoPath of videoPaths) {
            let isFile = false;
            try {
                isFile = fsSync.statSync(videoPath).isFile();
            } catch {
                continue;
            }
            if (!isFile) {
                continue;
            }
            try {
                const result = await this.saveToApproval({
                    videoPath,
                    source: "profile-download",
                    sourceRoot: this.downloadsDir,
                });
                this.log(
                    `${result.alreadyExists ? "Already in" : "Saved to"} Approval: ${result.path}`
                );
            } catch (error) {
                this.log(
                    `Could not save ${path.basename(videoPath)} to Approval: ${error.message}`,
                    "error"
                );
            }
        }
    }

    getStatus() {
        return {
            running: this.running,
            logs: this.logs,
            downloadsDir: this.downloadsDir
        };
    }
}

module.exports = { ProfileDownloadController };
