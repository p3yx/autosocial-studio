const fs = require("fs/promises");
const path = require("path");
const { config } = require("./config");

const STATE_PATH = path.resolve(config.projectRoot, "facebook-page-state.json");

const DEFAULT_PAGE = {
  pageId: "61596693733815",
  pageName: "Netmart",
};

async function getSelectedPage() {
  try {
    const parsed = JSON.parse(await fs.readFile(STATE_PATH, "utf8"));
    const pageId = String(parsed.pageId || "").trim();
    const pageName = String(parsed.pageName || "").trim();
    if (pageId) {
      return { pageId, pageName: pageName || pageId };
    }
  } catch {
    // Missing or unreadable state: use the default page.
  }
  return { ...DEFAULT_PAGE };
}

async function setSelectedPage(pageId, pageName) {
  const id = String(pageId || "").trim();
  if (!/^\d{5,}$/.test(id)) {
    throw new Error("Page ID must be a numeric Facebook page ID.");
  }
  const name = String(pageName || "").trim() || id;
  const record = { pageId: id, pageName: name };
  await fs.writeFile(STATE_PATH, JSON.stringify(record, null, 2), "utf8");
  return record;
}

function composerUrl(pageId) {
  return `https://www.facebook.com/reels/create/?asset_id=${encodeURIComponent(pageId)}`;
}

module.exports = { getSelectedPage, setSelectedPage, composerUrl, DEFAULT_PAGE };
