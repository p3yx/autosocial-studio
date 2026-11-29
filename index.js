import path from "node:path";
import { mkdir, writeFile } from "node:fs/promises";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const BASE = process.env.AUTOSOCIAL_URL || "http://127.0.0.1:3000";
const PLATFORM = z.enum(["tiktok", "instagram", "youtube"]);

async function api(method, route, body) {
  const res = await fetch(BASE + route, {
    method,
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const raw = await res.text();
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    data = raw;
  }
  if (!res.ok) throw new Error(`${res.status}: ${JSON.stringify(data)}`);
  return data;
}

const text = (value) => ({
  content: [{ type: "text", text: JSON.stringify(value, null, 2) }],
});

// TikTok memakai route tanpa prefix, Instagram/YouTube memakai /api/<platform>/...
const route = (platform, suffix) =>
  platform === "tiktok" ? `/api/${suffix}` : `/api/${platform}/${suffix}`;

const server = new McpServer({ name: "autosocial", version: "0.1.0" });

// --- read-only ---
server.registerTool("overview", {
  description: "Status semua akun dan platform dari AutoSocial",
}, async () => text(await api("GET", "/api/overview")));

server.registerTool("status", {
  description: "Status daemon satu platform untuk akun aktif",
  inputSchema: { platform: PLATFORM },
}, async ({ platform }) => text(await api("GET", route(platform, "status"))));

server.registerTool("accounts", {
  description: "Daftar akun beserta akun aktif",
}, async () => text(await api("GET", "/api/accounts")));

server.registerTool("setup_health", {
  description: "Cek dependency, sesi login, dan folder queue",
}, async () => text(await api("GET", "/api/setup/health")));

// --- kontrol ---
server.registerTool("account_select", {
  description: "Ganti akun aktif berdasarkan accountId",
  inputSchema: { accountId: z.string() },
}, async ({ accountId }) => text(await api("POST", "/api/accounts/select", { accountId })));

server.registerTool("daemon", {
  description: "Mulai atau hentikan scheduler auto-post untuk platform tertentu",
  inputSchema: {
    platform: PLATFORM,
    action: z.enum(["start", "stop"]),
  },
}, async ({ platform, action }) => text(await api("POST", route(platform, action))));

server.registerTool("run_once", {
  description: "Jalankan satu siklus upload sekarang untuk platform tertentu",
  inputSchema: { platform: PLATFORM },
}, async ({ platform }) => text(await api("POST", route(platform, "run-once"))));

server.registerTool("schedule", {
  description: "Atur jadwal cron untuk platform tertentu",
  inputSchema: { platform: PLATFORM, expression: z.string() },
}, async ({ platform, expression }) =>
  text(await api("POST", route(platform, "schedule"), { expression })));

server.registerTool("instant_post", {
  description: "Aktif/nonaktifkan mode posting instan",
  inputSchema: { platform: PLATFORM, enabled: z.boolean() },
}, async ({ platform, enabled }) =>
  text(await api("POST", route(platform, "instant-post"), { enabled })));

server.registerTool("uniquify", {
  description: "Mulai, hentikan, atau cek status FFmpeg video uniquifier",
  inputSchema: { action: z.enum(["start", "stop", "status"]) },
}, async ({ action }) =>
  action === "status"
    ? text(await api("GET", "/api/uniquifier/status"))
    : text(await api("POST", `/api/uniquifier/${action}`, {})));

server.registerTool("autodownload", {
  description: "Kontrol yt-dlp auto-downloader",
  inputSchema: {
    action: z.enum(["start", "stop", "status", "configure"]),
    channel: z.string().optional(),
    maxVideos: z.number().optional(),
    minViews: z.number().optional(),
  },
}, async ({ action, ...payload }) =>
  action === "status"
    ? text(await api("GET", "/api/autodownload/status"))
    : text(await api("POST", `/api/autodownload/${action}`, payload)));

server.registerTool("login", {
  description: "Kelola sesi login platform: start membuka jendela browser, status, close",
  inputSchema: {
    platform: PLATFORM,
    action: z.enum(["start", "status", "close"]),
  },
}, async ({ platform, action }) => {
  const suffix =
    action === "status"
      ? `/api/${platform}/login/status`
      : `/api/${platform}/login${action === "close" ? "/close" : ""}`;
  return text(await api(action === "status" ? "GET" : "POST", suffix));
});

// --- approval konten ---
server.registerTool("approval_list", {
  description: "Daftar video di folder approval beserta status sudah dipost atau belum",
}, async () => text(await api("GET", "/api/approval/list")));

server.registerTool("approval_set_dir", {
  description: "Ganti folder approval; daftar video otomatis memakai path baru",
  inputSchema: { dir: z.string().min(1) },
}, async ({ dir }) => text(await api("POST", "/api/approval/config", { dir })));

server.registerTool("approval_set_caption", {
  description: "Tulis caption hasil OpenCode untuk video di folder approval",
  inputSchema: { name: z.string().min(1), caption: z.string() },
}, async ({ name, caption }) =>
  text(await api("POST", "/api/approval/caption", { name, caption })));

server.registerTool("approval_mark_posted", {
  description: "Tandai video sudah dipost ke platform tertentu (tiktok/instagram/youtube)",
  inputSchema: { name: z.string().min(1), platform: PLATFORM },
}, async ({ name, platform }) =>
  text(await api("POST", "/api/approval/mark-posted", { name, platform })));

server.registerTool("approval_mark_rejected", {
  description: "Tandai video ditolak untuk platform tertentu",
  inputSchema: { name: z.string().min(1), platform: PLATFORM },
}, async ({ name, platform }) =>
  text(await api("POST", "/api/approval/mark-rejected", { name, platform })));

server.registerTool("approval_unmark_posted", {
  description: "Hapus tanda sudah dipost untuk platform tertentu",
  inputSchema: { name: z.string().min(1), platform: PLATFORM },
}, async ({ name, platform }) =>
  text(await api("POST", "/api/approval/unmark-posted", { name, platform })));

server.registerTool("approval_approve", {
  description: "Setujui video di folder approval dan pindahkan ke queue platform",
  inputSchema: {
    name: z.string().min(1),
    platform: PLATFORM,
    caption: z.string().optional(),
  },
}, async ({ name, platform, caption }) =>
  text(await api("POST", "/api/approval/approve", { name, platform, caption })));

server.registerTool("approval_generate", {
  description: "Baca frame video dengan OpenCode lalu isi judul, caption, dan hashtag otomatis",
  inputSchema: { name: z.string().min(1) },
}, async ({ name }) => text(await api("POST", "/api/approval/generate", { name })));

server.registerTool("approval_send_review", {
  description: "Kirim alasan revisi ke session OpenCode khusus review",
  inputSchema: {
    name: z.string().min(1),
    platform: PLATFORM,
    reason: z.string().min(1),
  },
}, async ({ name, platform, reason }) =>
  text(await api("POST", "/api/approval/send-review", { name, platform, reason })));

server.registerTool("approval_delete_pending", {
  description: "Hapus video beserta caption-nya dari queue pending platform",
  inputSchema: { platform: PLATFORM, name: z.string().min(1) },
}, async ({ platform, name }) =>
  text(await api("POST", "/api/approval/delete-pending", { platform, name })));

server.registerTool("approval_reset_all", {
  description: "Reset semua status platform untuk satu video, atau semua video jika nama tidak diisi",
  inputSchema: { name: z.string().min(1).optional() },
}, async ({ name }) => text(await api("POST", "/api/approval/reset-all", { name })));

server.registerTool("approval_regenerate_caption", {
  description: "Buat ulang judul, caption, dan hashtag dari frame video",
  inputSchema: { name: z.string().min(1) },
}, async ({ name }) => text(await api("POST", "/api/approval/generate", { name })));

// --- jembatan konten: caption hasil agen ditulis ke queue ---
server.registerTool("write_caption", {
  description: "Tulis sidecar .description untuk video di queue AutoSocial",
  inputSchema: {
    account: z.string().regex(/^[A-Za-z0-9_-]+$/),
    platform: PLATFORM,
    video: z.string().regex(/^[^\\/]+\.(mp4|mov|webm|avi|mkv)$/i),
    caption: z.string().min(1),
  },
}, async ({ account, platform, video, caption }) => {
  const root = process.env.AUTOSOCIAL_ROOT;
  if (!root) throw new Error("AUTOSOCIAL_ROOT belum di-set");
  const queueRoot = path.resolve(root, "queue");
  const dir = path.resolve(queueRoot, account, platform, "pending");
  const target = path.join(dir, video.replace(/\.[^.]+$/, "") + ".description");
  if (!target.startsWith(queueRoot + path.sep)) throw new Error("Path di luar queue ditolak");
  await mkdir(dir, { recursive: true });
  await writeFile(target, caption, "utf8");
  return text({ ok: true, path: target });
});

await server.connect(new StdioServerTransport());
