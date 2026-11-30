const path = require("path");
const fs = require("fs/promises");
const { chromium } = require("playwright");
const { config } = require("./config");
const { getSelectedPage, composerUrl } = require("./facebook-page-store");
const {
  getActiveAccount,
  getPlatformProfileDir,
  hasSavedPlatformSession,
} = require("./account-manager");

let loginSessionContext = null;
let loginSessionAccountId = null;

async function openPersistentContext(accountId) {
  const profileDir = await getPlatformProfileDir("facebook", accountId);
  await fs.mkdir(profileDir, { recursive: true });
  return chromium.launchPersistentContext(profileDir, {
    executablePath: config.browserExecutablePath || undefined,
    headless: config.headless,
    viewport: { width: 1400, height: 1000 },
    locale: config.browserLocale,
    timezoneId: config.timezone,
    args: ["--disable-blink-features=AutomationControlled"],
  });
}

async function clickFirstVisibleEnabledLocator(page, locator) {
  const total = await locator.count();
  for (let i = 0; i < total; i += 1) {
    const candidate = locator.nth(i);
    const visible = await candidate.isVisible().catch(() => false);
    if (!visible) continue;
    const disabled = await candidate.isDisabled().catch(() => false);
    if (disabled) continue;
    try {
      await candidate.scrollIntoViewIfNeeded({ timeout: 3000 });
      await candidate.click({ timeout: 5000 });
      return true;
    } catch {
      try {
        await candidate.click({ timeout: 5000, force: true });
        return true;
      } catch {
        // continue
      }
    }
  }
  return false;
}

async function selectTargetPage(page) {
  const name = config.facebookPageName;
  if (!name) return false;
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`^\\s*${escaped}\\s*$`, "i");
  const targets = [
    page.getByRole("option", { name: pattern }),
    page.getByRole("button", { name: pattern }),
    page.getByRole("link", { name: pattern }),
    page.locator('[role="menuitem"], [role="option"], button, a').filter({ hasText: pattern }),
  ];
  for (const target of targets) {
    if (await clickFirstVisibleEnabledLocator(page, target)) {
      await page.waitForTimeout(1200);
      console.log(`Facebook page selected: ${name}`);
      return true;
    }
  }
  console.log(`Facebook page "${name}" not found in page switcher.`);
  return false;
}

async function ensureUploadInput(page) {
  const input = page.locator('input[type="file"]').first();
  if ((await input.count()) > 0) return input;

  const reelsEntries = [
    page.getByRole("link", { name: /reels?/i }),
    page.getByRole("button", { name: /reels?/i }),
    page.locator('a[href*="reels"], button').filter({ hasText: /reels?/i }),
    page.getByRole("button", { name: /create|upload/i }),
    page.getByText(/create reel|upload video/i, { exact: true }),
  ];
  for (const entry of reelsEntries) {
    if (!(await clickFirstVisibleEnabledLocator(page, entry))) continue;
    await page.waitForTimeout(1200);
    if ((await input.count()) > 0) return input;
  }
  return input;
}

async function setCaption(page, caption) {
  if (!caption) return false;
  const candidates = [
    page.locator('textarea[placeholder*="caption" i]').first(),
    page.locator('div[contenteditable="true"]').first(),
    page.getByRole("textbox", { name: /caption|description/i }).first(),
    page.locator("textarea").first(),
  ];
  for (const target of candidates) {
    if ((await target.count()) === 0) continue;
    try {
      await target.click({ timeout: 5000 });
      await page.keyboard.press("Control+A");
      await page.keyboard.press("Backspace");
      await page.keyboard.insertText(caption);
      await page.waitForTimeout(300);
      const current = ((await target.innerText().catch(() => "")) || "").trim();
      if (current === caption.trim()) {
        return true;
      }
      await target.fill("");
      await target.fill(caption, { timeout: 10000 });
      return true;
    } catch {
      // try next
    }
  }
  return false;
}

async function advanceToPublish(page) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const publishVisible = await page.getByRole("button", {
      name: /^(publish|terbitkan|bagikan|share|bagi sekarang)$/i,
    }).count();
    if (publishVisible > 0) return;
    const next = page.getByRole("button", { name: /^(berikutnya|next)$/i }).first();
    if ((await next.count()) === 0) return;
    await next.click({ timeout: 5000 }).catch(() => { });
    await page.waitForTimeout(1500);
  }
}

async function dismissUnexpectedDialogs(page) {
  const dialog = page.locator('[role="dialog"]').filter({
    hasText: /bagikan ke grup|share to groups/i,
  }).first();
  if ((await dialog.count()) === 0) return;
  const done = dialog.getByRole("button", { name: /^(selesai|done|close|tutup)$/i }).first();
  if ((await done.count()) > 0) {
    await done.click({ timeout: 5000 }).catch(() => { });
  } else {
    const close = dialog.locator('[aria-label*="close" i], [aria-label*="tutup" i]').first();
    if ((await close.count()) > 0) await close.click({ timeout: 5000 }).catch(() => { });
  }
  await page.waitForTimeout(1000);
}

async function publish(page) {
  const exact = /^\s*(bagikan|publish|terbitkan|posting|share|post)\s*$/i;
  const buttons = [
    page.getByRole("button", { name: exact }),
    page.locator("button, [role='button']").filter({ hasText: exact }),
  ];
  for (let attempt = 0; attempt < 4; attempt += 1) {
    await dismissUnexpectedDialogs(page);
    for (const button of buttons) {
      if (await clickFirstVisibleEnabledLocator(page, button)) {
        await page.waitForTimeout(1200);
        const confirm = page
          .locator('[role="dialog"] button, [role="alertdialog"] button')
          .filter({ hasText: exact })
          .first();
        if ((await confirm.count()) > 0) {
          await confirm.click({ timeout: 5000 }).catch(() => { });
          await page.waitForTimeout(1500);
        }
        return true;
      }
    }
    await page.waitForTimeout(1500);
  }
  return false;
}

async function waitForConfirmation(page) {
  for (let i = 0; i < 60; i += 1) {
    const text = ((await page.locator("body").innerText().catch(() => "")) || "").toLowerCase();
    if (/aman untuk dipublikasikan|safe to publish/.test(text)) {
      // This is a pre-publish hint in the composer, not a success message.
      await page.waitForTimeout(1500);
      continue;
    }
    if (
      /reel.*(telah|sudah|berhasil) (diterbitkan|dibagikan)|your reel has been (published|shared)|reel published successfully|reel anda telah diterbitkan/.test(text)
    ) {
      return { ok: true };
    }
    // Facebook closes the composer and returns to the feed after publishing,
    // often without showing any explicit success text.
    if (!/\/reels\/(create|composer)/.test(page.url())) {
      return { ok: true };
    }
    if (/error|gagal|couldn't/.test(text) && !/no errors/.test(text)) {
      return { ok: false, reason: "Facebook reported an error while publishing." };
    }
    await page.waitForTimeout(1500);
  }
  return { ok: false, reason: "No reliable Facebook publish confirmation within timeout." };
}

async function uploadVideo({ videoPath, caption, accountId }) {
  const absoluteVideoPath = path.resolve(videoPath);
  const context = await openPersistentContext(accountId);
  const page = context.pages()[0] || (await context.newPage());
  let closeHoldMs = 0;

  try {
    const selectedPage = await getSelectedPage();
    const uploadUrl =
      process.env.FACEBOOK_UPLOAD_URL || composerUrl(selectedPage.pageId);
    await page.goto(uploadUrl, { waitUntil: "domcontentloaded", timeout: 30000 });
    await page.waitForTimeout(3000);
    const input = await ensureUploadInput(page);
    if ((await input.count()) === 0) {
      throw new Error("Could not find Facebook upload input.");
    }
    await input.setInputFiles(absoluteVideoPath);
    await page.waitForTimeout(Math.max(config.postDelayMs, 5000));
    await setCaption(page, caption);
    await advanceToPublish(page);
    if (!(await publish(page))) {
      throw new Error("Could not find Facebook publish button.");
    }
    const confirmation = await waitForConfirmation(page);
    if (!confirmation.ok) {
      throw new Error(confirmation.reason);
    }
    const successScreenshotPath = path.resolve(config.projectRoot, "last-facebook-upload-success.png");
    await page.screenshot({ path: successScreenshotPath, fullPage: true }).catch(() => { });
    closeHoldMs = Math.max(config.postPublishHoldMs, 15000);
    return { ok: true };
  } catch (error) {
    const screenshotPath = path.resolve(config.projectRoot, "last-facebook-upload-error.png");
    await page.screenshot({ path: screenshotPath, fullPage: true }).catch(() => {});
    closeHoldMs = Math.max(config.failureHoldMs, 0);
    return { ok: false, error: error.message, screenshotPath };
  } finally {
    if (closeHoldMs > 0) {
      await page.waitForTimeout(closeHoldMs).catch(() => {});
    }
    await context.close();
  }
}

async function startLoginSession() {
  const activeAccount = await getActiveAccount();
  if (loginSessionContext && loginSessionAccountId !== activeAccount.id) {
    const previous = loginSessionContext;
    loginSessionContext = null;
    loginSessionAccountId = null;
    await previous.close().catch(() => {});
  }
  if (loginSessionContext) {
    return { ok: true, alreadyOpen: true };
  }
  let context;
  try {
    context = await openPersistentContext(activeAccount.id);
  } catch (error) {
    return {
      ok: true,
      alreadyOpen: true,
      message: "Chrome Facebook sudah terbuka. Silakan login di jendela itu, lalu tutup jendelanya. Jangan klik Login Session lagi.",
    };
  }
  const page = context.pages()[0] || (await context.newPage());
  loginSessionContext = context;
  loginSessionAccountId = activeAccount.id;
  context.on("close", () => {
    if (loginSessionContext === context) {
      loginSessionContext = null;
      loginSessionAccountId = null;
    }
  });
  await page.goto("https://www.facebook.com/", { waitUntil: "domcontentloaded" });
  return { ok: true, alreadyOpen: false, url: page.url() };
}

async function getLoginSessionStatus() {
  const activeAccount = await getActiveAccount();
  return {
    open: Boolean(loginSessionContext) && loginSessionAccountId === activeAccount.id,
    saved: await hasSavedPlatformSession("facebook", activeAccount.id),
  };
}

async function closeLoginSession() {
  if (!loginSessionContext) return { ok: true, alreadyClosed: true };
  const context = loginSessionContext;
  loginSessionContext = null;
  loginSessionAccountId = null;
  await context.close().catch(() => {});
  return { ok: true, alreadyClosed: false };
}

async function listFacebookPages() {
  const activeAccount = await getActiveAccount();
  const context = await openPersistentContext(activeAccount.id);
  try {
    const page = context.pages()[0] || (await context.newPage());
    // The home feed only shows shortcuts and suggested pages. This URL lists
    // the pages actually managed by the logged-in account.
    await page.goto("https://www.facebook.com/pages/?category=your_pages", {
      waitUntil: "domcontentloaded",
      timeout: 30000,
    });
    await page.waitForTimeout(3500);
    const found = await page.evaluate(() => {
      const results = [];
      const seen = new Set();
      for (const link of Array.from(document.querySelectorAll("a[href]"))) {
        const href = link.getAttribute("href") || "";
        const match = href.match(/(?:profile\.php\?id=|^\/)([0-9]{5,})(?:[/?#]|$)/);
        if (!match) continue;
        const name = (link.innerText || "").trim().split("\n")[0];
        if (!name || name.length > 60) continue;
        if (seen.has(match[1])) continue;
        seen.add(match[1]);
        results.push({ id: match[1], name });
      }
      return results;
    });
    return {
      ok: true,
      pages: [{ id: "", name: "Akun pribadi (tanpa Page)" }, ...found],
    };
  } finally {
    await context.close().catch(() => { });
  }
}

module.exports = {
  uploadVideo,
  startLoginSession,
  getLoginSessionStatus,
  closeLoginSession,
  listFacebookPages,
};
