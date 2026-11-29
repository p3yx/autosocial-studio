# AutoSocial + OpenCode MCP bridge

Jembatan MCP dari OpenCode ke dashboard lokal AutoSocial.

## Struktur

- `index.js` — MCP server (stdio), 12 tool
- `AutoSocial/` — repo upstream AutoSocial Studio
- `.opencode/opencode.jsonc` — config MCP lokal (dipakai kalau OpenCode dibuka dari folder ini)
- `~/.config/opencode/opencode.jsonc` — entry `autosocial` juga didaftarkan secara global

## Menjalankan

Dashboard sudah berjalan sebagai proses detached di `http://127.0.0.1:3001`.

Akses publik: `https://autosocial.animexid.web.id` — route "Published application" pada tunnel Cloudflare `apkspy-pc` (ID `ea65450c-10c6-4e21-b2cf-4345aa0412eb`), service `http://127.0.0.1:3001`. DNS CNAME dibuat otomatis oleh Cloudflare. Sama seperti `opencode.animexid.web.id`, hostname ini belum memakai Cloudflare Access.

Kalau perlu start ulang:

```powershell
D:\video-konten\autosocial\start-dashboard.ps1
```

Atau dari folder `AutoSocial`: `npm run dashboard`. Script di atas menjalankan dashboard sebagai proses detached dan otomatis mengecek port 3001.

Catatan: `opencode service restart` kadang ikut mematikan proses dashboard. Kalau itu terjadi, jalankan script di atas lagi (MCP server sendiri akan otomatis tersambung kembali).

## Konfigurasi penting (`AutoSocial/.env`)

```
DASHBOARD_HOST=127.0.0.1
DASHBOARD_PORT=3001
CHROME_PATH=C:/Program Files/Google/Chrome/Application/chrome.exe
```

`CHROME_PATH` membuat Playwright memakai Chrome lokal, jadi tidak perlu mengunduh Chromium bawaan. Kosongkan untuk kembali ke Chromium Playwright.

## Tool MCP

`overview`, `status`, `accounts`, `setup_health`, `account_select`, `login`, `run_once`, `schedule`, `instant_post`, `uniquify`, `autodownload`, `write_caption`.

Contoh di OpenCode:

```text
cek status AutoSocial, lalu tampilkan health check-nya
```

```js
await tools.autosocial.login({ platform: "tiktok", action: "start" });
await tools.autosocial.write_caption({
  account: "default",
  platform: "tiktok",
  video: "clip.mp4",
  caption: "Caption dari OpenCode #shorts",
});
```

Tool `login` dengan `action: "start"` membuka jendela Chrome untuk login manual; sesi disimpan di `AutoSocial/.profiles/<account>/<platform>`.

## Catatan

- Perubahan pada `index.js` butuh reload MCP (`/reload` di TUI atau `opencode service restart`).
- Route TikTok berbeda dari Instagram/YouTube; sudah ditangani helper `route()` di `index.js`.
- Port 3000 sengaja tidak dipakai.
