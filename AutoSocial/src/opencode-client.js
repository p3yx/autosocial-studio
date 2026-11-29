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

function fileUri(filePath) {
  return `file:///${filePath.replace(/\\/g, "/").replace(/^\/+/, "")}`;
}

async function sendReviewNote(text, files = []) {
  if (!config.reviewSessionId) {
    throw new Error("REVIEW_SESSION_ID is not configured.");
  }
  return request("POST", `/api/session/${encodeURIComponent(config.reviewSessionId)}/prompt`, {
    text,
    files,
    delivery: "queue",
  });
}

async function generateWithFrame(prompt, framePath) {
  const created = await request("POST", "/api/session", {
    title: "AutoSocial caption",
    model: {
      id: config.captionModel,
      providerID: "opencode",
      modelID: config.captionModel,
    },
  });
  const sessionID = created?.data?.id || created?.id;
  if (!sessionID) {
    throw new Error("Could not create an OpenCode caption session.");
  }

  await request(
    "POST",
    `/api/session/${encodeURIComponent(sessionID)}/prompt`,
    {
      text: prompt,
      files: [{ uri: fileUri(framePath), name: "frame.jpg" }],
    },
    60000
  );
  await request(
    "POST",
    `/api/experimental/session/${encodeURIComponent(sessionID)}/wait`,
    {},
    240000
  );
  const messages = await request("GET", `/api/session/${encodeURIComponent(sessionID)}/message`, null, 60000);
  const list = Array.isArray(messages?.data) ? messages.data : [];
  const last = [...list]
    .reverse()
    .find((item) => item.type === "assistant" && Array.isArray(item.content));
  const text = last
    ? last.content
        .filter((part) => part.type === "text")
        .map((part) => part.text)
        .join("\n")
    : "";
  return text.trim();
}

module.exports = { request, sendReviewNote, generateWithFrame, fileUri };
