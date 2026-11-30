$requestPath = "D:\video-konten\autosocial\login-request.json"
if (-not (Test-Path $requestPath)) { exit 1 }

$request = Get-Content $requestPath -Raw | ConvertFrom-Json
$profileDir = [string]$request.profileDir
$url = [string]$request.url
if (-not $profileDir) { exit 1 }

Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" |
  Where-Object { $_.CommandLine -like "*$profileDir*" } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }

Start-Sleep -Seconds 2

$chrome = "C:\Program Files\Google\Chrome\Application\chrome.exe"
Start-Process -FilePath $chrome -ArgumentList @(
  "--new-window",
  "--user-data-dir=`"$profileDir`"",
  $url
)
