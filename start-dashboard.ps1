$root = "D:\video-konten\autosocial\AutoSocial"
$existing = Get-NetTCPConnection -LocalPort 3001 -State Listen -ErrorAction SilentlyContinue
if ($existing) {
  Write-Output "Dashboard sudah jalan di port 3001 (PID $($existing.OwningProcess))."
  exit 0
}
$p = Start-Process -FilePath "node" -ArgumentList "src/dashboard-server.js" -WorkingDirectory $root -WindowStyle Hidden -RedirectStandardOutput "$root\dashboard.log" -RedirectStandardError "$root\dashboard.err.log" -PassThru
Start-Sleep -Seconds 2
Write-Output "Dashboard start di http://127.0.0.1:3001 (PID $($p.Id))."
