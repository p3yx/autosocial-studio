$log = 'D:\video-konten\autosocial\autosocial-boot.log'
function Write-Log($m) { Add-Content -Path $log -Value ("{0} {1}" -f (Get-Date -Format o), $m) }

$marker = Join-Path $env:TEMP 'autosocial-watchdog.pid'
if (Test-Path $marker) {
    $oldPid = (Get-Content $marker -Raw).Trim()
    $oldProc = Get-CimInstance Win32_Process -Filter "ProcessId=$oldPid" -ErrorAction SilentlyContinue
    if ($oldProc -and $oldProc.CommandLine -match 'autosocial-watchdog\.ps1') {
        Write-Log "Watchdog already running (PID $oldPid)"
        exit 0
    }
}
Set-Content $marker $PID -NoNewline

$bootScript = 'D:\video-konten\autosocial\autosocial-boot.ps1'
while ($true) {
    try {
        $listener = Get-NetTCPConnection -LocalPort 3001 -State Listen -ErrorAction SilentlyContinue |
                    Select-Object -First 1
        $alive = $false
        if ($listener) {
            $proc = Get-CimInstance Win32_Process -Filter "ProcessId=$($listener.OwningProcess)" -ErrorAction SilentlyContinue
            if ($proc -and $proc.CommandLine -like '*dashboard-server.js*') { $alive = $true }
        }
        if (-not $alive) {
            Write-Log 'Dashboard not listening; starting via boot script'
            & powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File $bootScript
        }
    } catch {
        Write-Log ("WATCHDOG ERROR " + $_.Exception.Message)
    }
    Start-Sleep -Seconds 30
}
