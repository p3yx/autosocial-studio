$log = 'D:\video-konten\autosocial\autosocial-boot.log'
function Write-Log($m) { Add-Content -Path $log -Value ("{0} {1}" -f (Get-Date -Format o), $m) }

try {
    $root = 'D:\video-konten\autosocial\AutoSocial'
    $port = 3001

    $listener = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue |
                Select-Object -First 1

    if ($listener) {
        $proc = Get-CimInstance Win32_Process -Filter "ProcessId=$($listener.OwningProcess)" -ErrorAction SilentlyContinue
        if ($proc -and $proc.CommandLine -like '*dashboard-server.js*') {
            Write-Log "Dashboard already running (PID $($listener.OwningProcess))"
            exit 0
        }
        Write-Log "Port $port is used by another process; not touching it"
        exit 0
    }

    $p = Start-Process -FilePath 'node' -ArgumentList 'src/dashboard-server.js' `
        -WorkingDirectory $root -WindowStyle Hidden `
        -RedirectStandardOutput "$root\dashboard.log" `
        -RedirectStandardError "$root\dashboard.err.log" -PassThru

    Start-Sleep -Seconds 3
    $check = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
    if ($check) {
        Write-Log "Dashboard started (PID $($p.Id))"
    } else {
        Write-Log "ERROR dashboard failed to start (PID $($p.Id))"
    }
} catch {
    Write-Log ("ERROR " + $_.Exception.Message)
}
