const fs = require("fs");
const os = require("os");
const path = require("path");
const { config } = require("./config");

const BASE = config.opencodeApiUrl.replace(/\/$/, "");

function authHeader() {
  const password =
    process.env.OPENCODE_PASSWORD ||
    (() => {
      try {
        const file = path.join(os.homedir(), ".config", "opencode", "service.json");
        return JSON.parse(fs.readFileSync(file, "utf8")).password || "";
      } catch {
        return "";
      }
    })();
  if (!password) return {};
  const token = Buffer.from(`opencode:${password}`).toString("base64");
  return { Authorization: `Basic ${token}` };
}

async function request(method, targetPath, body, timeoutMs = 120000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${BASE}${targetPath}`, {
      method,
      headers: { ...authHeader(), ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    const raw = await response.text();
    let data;
    try {
      data = JSON.parse(raw);
    } catch {
      data = raw;
    }
    if (!response.ok) {
      throw new Error(`${response.status}: ${JSON.stringify(data).slice(0, 400)}`);
    }
    return data;
  } finally {
    clearTimeout(timer);
  }
}

async function sendReviewNote(text) {
  if (!config.reviewSessionId) {
    throw new Error("REVIEW_SESSION_ID is not configured.");
  }
  return request("POST", `/api/session/${encodeURIComponent(config.reviewSessionId)}/prompt`, {
    text,
    delivery: "queue",
  });
}

module.exports = { request, sendReviewNote };
