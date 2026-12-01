const path = require("path");

const VIDEO_EXTENSIONS = new Set([".mp4", ".mov", ".webm", ".avi", ".mkv"]);

function extractYtDlpVideoPaths(output) {
    const text = String(output || "");
    const merged = Array.from(
        text.matchAll(/^\[Merger\] Merging formats into "(.+)"\s*$/gm),
        (match) => match[1].trim()
    );
    const destinations = Array.from(
        text.matchAll(/^\[download\] Destination: (.+)\s*$/gm),
        (match) => match[1].trim()
    );
    const candidates = merged.length
        ? merged
        : destinations.filter((filePath) => !/\.f\d+(?=\.[^.]+$)/i.test(filePath));

    return Array.from(new Set(candidates)).filter((filePath) =>
        VIDEO_EXTENSIONS.has(path.extname(filePath).toLowerCase())
    );
}

module.exports = { extractYtDlpVideoPaths };
