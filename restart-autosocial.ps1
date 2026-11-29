$root = "D:\video-konten\autosocial\AutoSocial"

# Hanya hentikan proses dashboard AutoSocial. Jangan pernah menyentuh
# `opencode service` atau proses OpenCode lainnya.
Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
  Where-Object { $_.CommandLine -like '*dashboard-server.js*' } |
  ForEach-Object {
    Write-Output "Stopping AutoSocial dashboard PID $($_.ProcessId)"
    Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
  }

Start-Sleep -Milliseconds 800

$p = Start-Process -FilePath "node" -ArgumentList "src/dashboard-server.js" `
  -WorkingDirectory $root -WindowStyle Hidden `
  -RedirectStandardOutput "$root\dashboard.log" `
  -RedirectStandardError "$root\dashboard.err.log" -PassThru

Start-Sleep -Seconds 2
Write-Output "AutoSocial dashboard running at http://127.0.0.1:3001 (PID $($p.Id))."
Write-Output "OpenCode service was NOT touched."
