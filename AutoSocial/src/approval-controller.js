const fs = require("fs/promises");
const path = require("path");
const crypto = require("crypto");
const { config } = require("./config");
const { sendReviewNote } = require("./opencode-client");
const {
  getActiveAccount,
  getAllAccounts,
  getAccountQueueDirs,
  PLATFORMS,
} = require("./account-manager");
const {
  getCaptionPaths,
  readCaption,
  listQueueVideos,
  VIDEO_EXTENSIONS,
} = require("./queue");

function safeName(name) {
  if (typeof name !== "string" || !name || name !== path.basename(name)) {
    throw new Error("Invalid file name.");
  }
  if (!VIDEO_EXTENSIONS.has(path.extname(name).toLowerCase())) {
    throw new Error("Unsupported video file.");
  }
  return name;
}

function videoRefPath(ref, dir) {
  if (typeof ref !== "string" || !ref) {
    throw new Error("Invalid video reference.");
  }
  const normalized = ref.replace(/\\/g, "/");
  const full = path.resolve(dir, normalized);
  if (!full.startsWith(dir + path.sep)) {
    throw new Error("Invalid video reference.");
  }
  if (!VIDEO_EXTENSIONS.has(path.extname(full).toLowerCase())) {
    throw new Error("Unsupported video file.");
  }
  return full;
}

const STATE_FILE = path.resolve(config.projectRoot, "approval-state.json");

function timestamp() {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

async function hashFile(filePath) {
  const data = await fs.readFile(filePath);
  return crypto.createHash("sha256").update(data).digest("hex");
}

async function copyFileSafe(source, targetDir) {
  const name = path.basename(source);
  let target = path.join(targetDir, name);
  try {
    await fs.access(target);
    target = path.join(targetDir, `${timestamp()}_${name}`);
  } catch {
    // target does not exist yet
  }
  await fs.copyFile(source, target);
  return target;
}

async function moveFile(source, targetDir, prefix = "") {
  const name = `${prefix}${path.basename(source)}`;
  const target = path.join(targetDir, name);
  try {
    await fs.rename(source, target);
  } catch (error) {
    if (error.code === "EEXIST") {
      const fallback = path.join(targetDir, `${timestamp()}_${name}`);
      await fs.rename(source, fallback);
      return fallback;
    }
    if (["EPERM", "EACCES"].includes(error.code)) {
      await fs.copyFile(source, target);
      await fs.unlink(source);
      return target;
    }
    throw error;
  }
  return target;
}

async function readFolderCaption(videoPath) {
  const direct = await readCaption(videoPath);
  if (direct) return direct;

  const dir = path.dirname(videoPath);
  let entries = [];
  try {
    entries = await fs.readdir(dir);
  } catch {
    return "";
  }
  for (const name of entries) {
    if (!/\.(txt|description)$/i.test(name)) continue;
    try {
      const text = (await fs.readFile(path.join(dir, name), "utf8")).trim();
      if (text) return text;
    } catch {
      // skip unreadable caption files
    }
  }
  return "";
}

async function listVideosRecursive(dir) {
  const found = [];
  async function walk(current) {
    let entries;
    try {
      entries = await fs.readdir(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === ".frames" || entry.name === "rejected") continue;
        await walk(full);
        continue;
      }
      if (entry.isFile() && VIDEO_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
        found.push(full);
      }
    }
  }
  await walk(dir);
  found.sort((a, b) => a.localeCompare(b));
  return found;
}

class ApprovalController {
  constructor() {
    this.dir = config.approvalDir;
  }

  async getConfig() {
    return { dir: this.dir };
  }

  async setConfig(value) {
    const trimmed = String(value || "").trim();
    const resolved = path.resolve(config.projectRoot, trimmed || config.approvalDir);
    if (!resolved.startsWith(config.projectRoot + path.sep)) {
      throw new Error("Folder must be inside the AutoSocial project directory.");
    }
    await fs.mkdir(resolved, { recursive: true });
    this.dir = resolved;
    return { dir: resolved };
  }

  async ensureDir() {
    await fs.mkdir(this.dir, { recursive: true });
    return this.dir;
  }

  async loadState() {
    try {
      const parsed = JSON.parse(await fs.readFile(STATE_FILE, "utf8"));
      return parsed && typeof parsed === "object" && parsed.videos && typeof parsed.videos === "object"
        ? parsed
        : { videos: {} };
    } catch {
      return { videos: {} };
    }
  }

  async saveState(state) {
    await fs.writeFile(STATE_FILE, JSON.stringify(state, null, 2), "utf8");
  }

  async postedPlatforms() {
    const found = new Map();
    const accounts = await getAllAccounts();
    for (const account of accounts) {
      const dirs = getAccountQueueDirs(account.id);
      for (const platform of PLATFORMS) {
        const postedDir = dirs[platform].posted;
        let entries;
        try {
          entries = await fs.readdir(postedDir, { withFileTypes: true });
        } catch {
          continue;
        }
        for (const entry of entries) {
          if (!entry.isFile() || !VIDEO_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
            continue;
          }
          try {
            const hash = await hashFile(path.join(postedDir, entry.name));
            const platforms = found.get(hash) || [];
            if (!platforms.includes(platform)) platforms.push(platform);
            found.set(hash, platforms);
          } catch {
            // ignore unreadable files
          }
        }
      }
    }
    return found;
  }

  async sendReview(name, platform, reason) {
    if (!PLATFORMS.includes(platform)) {
      throw new Error("Unsupported platform.");
    }
    const text = [
      "Permintaan revisi konten AutoSocial:",
      `Video: ${name}`,
      `Platform: ${platform}`,
      `Alasan: ${String(reason || "").trim() || "(tidak diisi)"}`,
      "Silakan revisi video/caption sesuai alasan tersebut.",
    ].join("\n");
    await sendReviewNote(text);
    return { ok: true, sessionID: config.reviewSessionId };
  }

  async setCaption(name, caption) {
    const source = await this.videoPath(name);
    const [descriptionPath] = getCaptionPaths(source);
    await fs.writeFile(descriptionPath, String(caption || "").trim(), "utf8");
    return { ok: true, path: descriptionPath };
  }

  async markPosted(name, platform) {
    if (!PLATFORMS.includes(platform)) {
      throw new Error("Unsupported platform.");
    }
    const source = await this.videoPath(name);
    const hash = await hashFile(source);
    const state = await this.loadState();
    const record = state.videos[hash] || { name: path.basename(source) };
    record.name = path.basename(source);
    record.postedPlatforms = Array.isArray(record.postedPlatforms) ? record.postedPlatforms : [];
    if (!record.postedPlatforms.includes(platform)) {
      record.postedPlatforms.push(platform);
    }
    record.postedAt = new Date().toISOString();
    state.videos[hash] = record;
    await this.saveState(state);
    return { ok: true, hash, postedPlatforms: record.postedPlatforms };
  }

  async markRejected(name, platform) {
    if (!PLATFORMS.includes(platform)) {
      throw new Error("Unsupported platform.");
    }
    const source = await this.videoPath(name);
    const hash = await hashFile(source);
    const state = await this.loadState();
    const record = state.videos[hash] || { name: path.basename(source) };
    record.name = path.basename(source);
    record.rejectedPlatforms = Array.isArray(record.rejectedPlatforms) ? record.rejectedPlatforms : [];
    if (!record.rejectedPlatforms.includes(platform)) {
      record.rejectedPlatforms.push(platform);
    }
    record.approvedPlatforms = (record.approvedPlatforms || []).filter((p) => p !== platform);
    state.videos[hash] = record;
    await this.saveState(state);
    return { ok: true, rejectedPlatforms: record.rejectedPlatforms };
  }

  async deletePending(platform, name) {
    if (!PLATFORMS.includes(platform)) {
      throw new Error("Unsupported platform.");
    }
    const active = await getActiveAccount();
    const pendingDir = getAccountQueueDirs(active.id)[platform].pending;
    const target = path.resolve(pendingDir, safeName(name));
    if (!target.startsWith(pendingDir + path.sep)) {
      throw new Error("Invalid path.");
    }
    for (const candidate of [target, ...getCaptionPaths(target)]) {
      try {
        await fs.unlink(candidate);
      } catch {
        // file did not exist
      }
    }
    return { ok: true, name };
  }

  async resetAll(name) {
    if (name) {
      const source = await this.videoPath(name);
      const hash = await hashFile(source);
      const state = await this.loadState();
      delete state.videos[hash];
      await this.saveState(state);
      return { ok: true, scope: "video", name };
    }
    await this.saveState({ videos: {} });
    return { ok: true, scope: "all" };
  }

  async unmarkPosted(name, platform) {
    if (!PLATFORMS.includes(platform)) {
      throw new Error("Unsupported platform.");
    }
    const source = await this.videoPath(name);
    const hash = await hashFile(source);
    const state = await this.loadState();
    const record = state.videos[hash];
    if (record) {
      record.postedPlatforms = (record.postedPlatforms || []).filter((p) => p !== platform);
      record.approvedPlatforms = (record.approvedPlatforms || []).filter((p) => p !== platform);
      record.rejectedPlatforms = (record.rejectedPlatforms || []).filter((p) => p !== platform);
      if (record.postedPlatforms.length === 0) delete record.postedAt;
      const remaining =
        record.postedPlatforms.length +
        record.approvedPlatforms.length +
        record.rejectedPlatforms.length;
      if (remaining === 0) {
        delete state.videos[hash];
      } else {
        state.videos[hash] = record;
      }
      await this.saveState(state);
    }
    return { ok: true };
  }

  async list() {
    const dir = await this.ensureDir();
    const videos = await listVideosRecursive(dir);
    const state = await this.loadState();
    const items = [];
    const seenHashes = new Set();

    for (const video of videos) {
      const hash = await hashFile(video);
      if (seenHashes.has(hash)) {
        continue;
      }
      seenHashes.add(hash);
      const stat = await fs.stat(video);
      const record = state.videos[hash] || { name: path.basename(video) };
      const posted = Array.isArray(record.postedPlatforms) ? [...record.postedPlatforms] : [];
      const relative = path.relative(dir, video).split(path.sep).join("/");
      items.push({
        name: relative,
        fileName: path.basename(video),
        folder: path.basename(path.dirname(video)) || "",
        size: stat.size,
        modifiedAt: stat.mtime.toISOString(),
        caption: await readFolderCaption(video),
        title: record.title || "",
        hash,
        posted: posted.length > 0,
        postedPlatforms: posted,
        postedAt: record.postedAt || null,
        approvedPlatforms: Array.isArray(record.approvedPlatforms) ? record.approvedPlatforms : [],
        rejectedPlatforms: Array.isArray(record.rejectedPlatforms) ? record.rejectedPlatforms : [],
      });
    }
    return { dir, videos: items };
  }

  async videoPath(ref) {
    const dir = await this.ensureDir();
    // Folder-scoped reference (e.g. "restyle-gemini/video.mp4") takes priority
    // so identically named files in different folders stay distinct.
    if (typeof ref === "string" && /[\\/]/.test(ref)) {
      const full = videoRefPath(ref, dir);
      try {
        await fs.access(full);
        return full;
      } catch {
        throw new Error("Video not found.");
      }
    }
    const wanted = safeName(ref);
    const videos = await listVideosRecursive(dir);
    const target = videos.find((video) => path.basename(video) === wanted);
    if (!target) {
      throw new Error("Video not found.");
    }
    return target;
  }

  async approve(name, platform, caption) {
    if (!PLATFORMS.includes(platform)) {
      throw new Error("Unsupported platform.");
    }
    const source = await this.videoPath(name);
    if (typeof caption === "string") {
      const [descriptionPath] = getCaptionPaths(source);
      await fs.writeFile(descriptionPath, caption.trim(), "utf8");
    }

    const hash = await hashFile(source);
    const state = await this.loadState();
    const record = state.videos[hash] || { name: path.basename(source) };
    const postedPlatforms = Array.isArray(record.postedPlatforms) ? record.postedPlatforms : [];
    const approvedPlatforms = Array.isArray(record.approvedPlatforms) ? record.approvedPlatforms : [];
    const rejectedPlatforms = Array.isArray(record.rejectedPlatforms) ? record.rejectedPlatforms : [];
    if (postedPlatforms.includes(platform)) {
      throw new Error(`Already posted to ${platform}.`);
    }
    record.name = path.basename(source);
    record.approvedPlatforms = approvedPlatforms.includes(platform)
      ? approvedPlatforms
      : [...approvedPlatforms, platform];
    record.rejectedPlatforms = rejectedPlatforms.filter((p) => p !== platform);
    record.approvedAt = new Date().toISOString();
    state.videos[hash] = record;
    await this.saveState(state);

    const active = await getActiveAccount();
    const pendingDir = getAccountQueueDirs(active.id)[platform].pending;
    await fs.mkdir(pendingDir, { recursive: true });

    const copied = [];
    for (const candidate of [source, ...getCaptionPaths(source)]) {
      try {
        await fs.access(candidate);
      } catch {
        continue;
      }
      copied.push(path.basename(await copyFileSafe(candidate, pendingDir)));
    }
    return { ok: true, copied, platform };
  }

  async reject(name, platform) {
    return this.markRejected(name, platform);
  }

  async pullFromPending(platform) {
    if (!PLATFORMS.includes(platform)) {
      throw new Error("Unsupported platform.");
    }
    const active = await getActiveAccount();
    const pendingDir = getAccountQueueDirs(active.id)[platform].pending;
    const videos = await listQueueVideos(pendingDir);
    const targetDir = await this.ensureDir();
    let moved = 0;
    for (const video of videos) {
      for (const candidate of [video, ...getCaptionPaths(video)]) {
        try {
          await fs.access(candidate);
        } catch {
          continue;
        }
        await moveFile(candidate, targetDir);
      }
      moved += 1;
    }
    return { ok: true, moved };
  }
}

module.exports = { ApprovalController };
