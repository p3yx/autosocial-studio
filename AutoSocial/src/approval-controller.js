const fs = require("fs/promises");
const path = require("path");
const crypto = require("crypto");
const { config } = require("./config");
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

const STATE_FILE = path.resolve(config.projectRoot, "approval-state.json");

function timestamp() {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

async function hashFile(filePath) {
  const data = await fs.readFile(filePath);
  return crypto.createHash("sha256").update(data).digest("hex");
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

  async postedHashes() {
    const hashes = new Set();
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
            hashes.add(await hashFile(path.join(postedDir, entry.name)));
          } catch {
            // ignore unreadable files
          }
        }
      }
    }
    return hashes;
  }

  async setCaption(name, caption) {
    const source = await this.videoPath(name);
    const [descriptionPath] = getCaptionPaths(source);
    await fs.writeFile(descriptionPath, String(caption || "").trim(), "utf8");
    return { ok: true, path: descriptionPath };
  }

  async markPosted(name) {
    const source = await this.videoPath(name);
    const hash = await hashFile(source);
    const state = await this.loadState();
    const record = state.videos[hash] || { name };
    record.name = path.basename(source);
    record.postedAt = new Date().toISOString();
    state.videos[hash] = record;
    await this.saveState(state);
    return { ok: true, hash, postedAt: record.postedAt };
  }

  async unmarkPosted(name) {
    const source = await this.videoPath(name);
    const hash = await hashFile(source);
    const state = await this.loadState();
    const record = state.videos[hash];
    if (record) {
      delete record.postedAt;
      if (!record.approvedAt && !record.platform) {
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
    const videos = await listQueueVideos(dir);
    const state = await this.loadState();
    const postedHashes = await this.postedHashes();
    const items = [];
    let stateChanged = false;

    for (const video of videos) {
      const stat = await fs.stat(video);
      const hash = await hashFile(video);
      const record = state.videos[hash];
      const postedByQueue = postedHashes.has(hash);
      if (postedByQueue && record && !record.postedAt) {
        record.postedAt = new Date().toISOString();
        state.videos[hash] = record;
        stateChanged = true;
      }
      items.push({
        name: path.basename(video),
        size: stat.size,
        modifiedAt: stat.mtime.toISOString(),
        caption: await readCaption(video),
        hash,
        posted: Boolean(postedByQueue || record?.postedAt),
        postedAt: record?.postedAt || null,
        platform: record?.platform || null,
      });
    }
    if (stateChanged) {
      await this.saveState(state);
    }
    return { dir, videos: items };
  }

  async videoPath(name) {
    const dir = await this.ensureDir();
    const target = path.resolve(dir, safeName(name));
    if (!target.startsWith(dir + path.sep)) {
      throw new Error("Invalid path.");
    }
    try {
      await fs.access(target);
    } catch {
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
    if (record.postedAt) {
      throw new Error("This video is already marked as posted.");
    }
    record.name = path.basename(source);
    record.platform = platform;
    record.approvedAt = new Date().toISOString();
    state.videos[hash] = record;
    await this.saveState(state);

    const active = await getActiveAccount();
    const pendingDir = getAccountQueueDirs(active.id)[platform].pending;
    await fs.mkdir(pendingDir, { recursive: true });

    const moved = [];
    for (const candidate of [source, ...getCaptionPaths(source)]) {
      try {
        await fs.access(candidate);
      } catch {
        continue;
      }
      moved.push(path.basename(await moveFile(candidate, pendingDir)));
    }
    return { ok: true, moved, platform };
  }

  async reject(name) {
    const source = await this.videoPath(name);
    const archiveDir = path.join(await this.ensureDir(), "rejected");
    await fs.mkdir(archiveDir, { recursive: true });
    const stamp = timestamp();
    for (const candidate of [source, ...getCaptionPaths(source)]) {
      try {
        await fs.access(candidate);
      } catch {
        continue;
      }
      await moveFile(candidate, archiveDir, `${stamp}_`);
    }
    return { ok: true };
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
