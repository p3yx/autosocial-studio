const fs = require("fs/promises");
const path = require("path");
const { config } = require("./config");

const CACHE_PATH = path.resolve(config.projectRoot, "facebook-pages-cache.json");
const TTL_MS = 30 * 60 * 1000;

async function readCache() {
  try {
    const parsed = JSON.parse(await fs.readFile(CACHE_PATH, "utf8"));
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

async function getCachedPages(accountId) {
  const cache = await readCache();
  const entry = cache[accountId];
  if (!entry || !Array.isArray(entry.pages)) return null;
  if (Date.now() - Number(entry.scannedAt || 0) > TTL_MS) return null;
  return entry.pages;
}

async function setCachedPages(accountId, pages) {
  const cache = await readCache();
  cache[accountId] = { pages, scannedAt: Date.now() };
  await fs.writeFile(CACHE_PATH, JSON.stringify(cache, null, 2), "utf8");
}

module.exports = { getCachedPages, setCachedPages, TTL_MS };
