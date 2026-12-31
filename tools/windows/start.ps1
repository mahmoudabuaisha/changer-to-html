. "$PSScriptRoot\env.ps1"
$Port = if ($env:PORT) { $env:PORT } else { '8000' }
if (-not (Test-Path .env) -or -not (Test-Path public\build) -or -not (Test-Path "$Runtime\php\php.exe")) { Write-Host 'Run windows-install.cmd first.'; exit 1 }
if (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue) { Write-Host "Port $Port is already in use. Is the tool open in another window?"; exit 1 }
Write-PhpSettings
Invoke-Checked php.exe @('artisan', 'migrate', '--force', '--quiet')
New-Item -ItemType Directory -Force storage\logs | Out-Null

function Start-Worker { Start-Process "$Runtime\php\php.exe" -ArgumentList 'artisan queue:work --sleep=1 --tries=1 --timeout=3600 --max-jobs=50 --quiet' -WorkingDirectory $Root -NoNewWindow -PassThru }
$server = Start-Process "$Runtime\php\php.exe" -ArgumentList "-S 127.0.0.1:$Port ../vendor/laravel/framework/src/Illuminate/Foundation/resources/server.php" -WorkingDirectory "$Root\public" -NoNewWindow -PassThru -RedirectStandardError "$Root\storage\logs\server.log" -RedirectStandardOutput "$Root\storage\logs\server.out.log"
$worker = Start-Worker
try {
    Start-Sleep 2
    if ($server.HasExited) { Get-Content storage\logs\server.log -Tail 3; exit 1 }
    Write-Host "`nhttp://127.0.0.1:$Port`nKeep this window open. Close it to stop the tool." -ForegroundColor Green
    if (-not $env:CI) { Start-Process "http://127.0.0.1:$Port" }
    while (-not $server.HasExited) {
        # Starts the worker again after its 50 documents, or if it ever stops.
        if ($worker.HasExited) { $worker = Start-Worker }
        Start-Sleep 1
    }
} finally {
    $server, $worker | Where-Object { -not $_.HasExited } | Stop-Process -Force
}
