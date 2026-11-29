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

const SESSION_FILE = path.resolve(config.projectRoot, "caption-session-state.json");

function readCaptionSessionID() {
  try {
    return JSON.parse(fs.readFileSync(SESSION_FILE, "utf8")).id || "";
  } catch {
    return "";
  }
}

function writeCaptionSessionID(id) {
  fs.writeFileSync(SESSION_FILE, JSON.stringify({ id }), "utf8");
}

async function ensureCaptionSession() {
  // The video editor session also writes the caption, so there is only one
  // agent handling both revisions and metadata.
  if (config.reviewSessionId) {
    return config.reviewSessionId;
  }

  let id = readCaptionSessionID();
  if (id) {
    try {
      const info = await request("GET", `/api/session/${encodeURIComponent(id)}`, null, 15000);
      if (info?.data?.id) return id;
    } catch {
      id = "";
    }
  }

  const created = await request("POST", "/api/session", {
    title: "AutoSocial caption",
    model: {
      id: config.captionModel,
      providerID: "opencode",
      modelID: config.captionModel,
    },
  });
  id = created?.data?.id || created?.id;
  if (!id) {
    throw new Error("Could not create an OpenCode caption session.");
  }
  writeCaptionSessionID(id);
  return id;
}

async function generateWithFrame(prompt, framePath) {
  const sessionID = await ensureCaptionSession();
  const before = await request(
    "GET",
    `/api/session/${encodeURIComponent(sessionID)}/message`,
    null,
    60000
  );
  const beforeCount = Array.isArray(before?.data) ? before.data.length : 0;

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

  let text = "";
  for (let attempt = 0; attempt < 120; attempt += 1) {
    const messages = await request(
      "GET",
      `/api/session/${encodeURIComponent(sessionID)}/message`,
      null,
      60000
    );
    const fresh = (Array.isArray(messages?.data) ? messages.data : []).slice(beforeCount);
    const last = [...fresh].reverse().find((item) => {
      if (item.type !== "assistant" || !Array.isArray(item.content)) return false;
      return item.content.some(
        (part) => part.type === "text" && String(part.text || "").trim().length > 0
      );
    });
    text = last
      ? last.content
          .filter((part) => part.type === "text")
          .map((part) => part.text)
          .join("\n")
          .trim()
      : "";
    if (text) break;
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  return text;
}

module.exports = { request, sendReviewNote, generateWithFrame, fileUri };
