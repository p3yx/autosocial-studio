const fs = require("fs/promises");
const path = require("path");
const {
  getActiveAccount,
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

function timestamp() {
  return new Date().toISOString().replace(/[:.]/g, "-");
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
  async dirsFor(platform) {
    if (!PLATFORMS.includes(platform)) {
      throw new Error("Unsupported platform.");
    }
    const active = await getActiveAccount();
    const dirs = getAccountQueueDirs(active.id)[platform];
    await Promise.all([
      fs.mkdir(dirs.approval, { recursive: true }),
      fs.mkdir(dirs.rejected, { recursive: true }),
    ]);
    return dirs;
  }

  async list() {
    const result = {};
    for (const platform of PLATFORMS) {
      const dirs = await this.dirsFor(platform);
      const videos = await listQueueVideos(dirs.approval);
      const items = [];
      for (const video of videos) {
        const stat = await fs.stat(video);
        items.push({
          name: path.basename(video),
          size: stat.size,
          modifiedAt: stat.mtime.toISOString(),
          caption: await readCaption(video),
        });
      }
      result[platform] = items;
    }
    return result;
  }

  async videoPath(platform, name) {
    const dirs = await this.dirsFor(platform);
    const target = path.resolve(dirs.approval, safeName(name));
    if (!target.startsWith(dirs.approval + path.sep)) {
      throw new Error("Invalid path.");
    }
    try {
      await fs.access(target);
    } catch {
      throw new Error("Video not found.");
    }
    return target;
  }

  async approve(platform, name, caption) {
    const dirs = await this.dirsFor(platform);
    const source = await this.videoPath(platform, name);
    if (typeof caption === "string") {
      const [descriptionPath] = getCaptionPaths(source);
      await fs.writeFile(descriptionPath, caption.trim(), "utf8");
    }
    const moved = [];
    for (const candidate of [source, ...getCaptionPaths(source)]) {
      try {
        await fs.access(candidate);
      } catch {
        continue;
      }
      moved.push(path.basename(await moveFile(candidate, dirs.pending)));
    }
    return { ok: true, moved };
  }

  async reject(platform, name) {
    const dirs = await this.dirsFor(platform);
    const source = await this.videoPath(platform, name);
    const stamp = timestamp();
    for (const candidate of [source, ...getCaptionPaths(source)]) {
      try {
        await fs.access(candidate);
      } catch {
        continue;
      }
      await moveFile(candidate, dirs.rejected, `${stamp}_`);
    }
    return { ok: true };
  }

  async pullFromPending(platform) {
    const dirs = await this.dirsFor(platform);
    const videos = await listQueueVideos(dirs.pending);
    let moved = 0;
    for (const video of videos) {
      for (const candidate of [video, ...getCaptionPaths(video)]) {
        try {
          await fs.access(candidate);
        } catch {
          continue;
        }
        await moveFile(candidate, dirs.approval);
      }
      moved += 1;
    }
    return { ok: true, moved };
  }
}

module.exports = { ApprovalController };
