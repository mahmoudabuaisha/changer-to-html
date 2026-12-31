. "$PSScriptRoot\env.ps1"
$Port = if ($env:PORT) { $env:PORT } else { '8000' }
$Url = "http://127.0.0.1:$Port"
$Host.UI.RawUI.WindowTitle = 'Document Rebuilder'

function Test-Tool {
    try { return (Invoke-WebRequest "$Url/api/settings" -UseBasicParsing -TimeoutSec 5).StatusCode -eq 200 } catch { return $false }
}
# Through cmd, because Windows PowerShell treats anything a program writes to its error stream as a failure.
function Invoke-Git([string]$Arguments) { cmd /c "git $Arguments 2>nul" }

if (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue) {
    if (Test-Tool) { Start-Process $Url; exit 0 }  # already open
    Write-Host "Another program uses port $Port. Close it and try again." -ForegroundColor Red
    exit 1
}

$git = (Test-Path "$Root\.git") -and (Get-Command git.exe -ErrorAction SilentlyContinue)
if ($git -and -not $env:TOOL_UPDATED) {
    Write-Host 'Looking for updates...'
    $env:GIT_TERMINAL_PROMPT = '0'
    $before = Invoke-Git 'rev-parse HEAD'
    # Without internet, or with files changed by hand, the present version simply goes on.
    Invoke-Git '-c http.lowSpeedLimit=1000 -c http.lowSpeedTime=10 fetch --quiet origin main' | Out-Null
    if ($LASTEXITCODE -eq 0) { Invoke-Git 'merge --ff-only --quiet FETCH_HEAD' | Out-Null }
    if ((Invoke-Git 'rev-parse HEAD') -ne $before) {
        $env:TOOL_UPDATED = '1'
        & powershell -NoProfile -ExecutionPolicy Bypass -File $PSCommandPath  # this file may be newer now
        exit $LASTEXITCODE
    }
}

# What is installed belongs to one version of the code. Another version is installed again, which is quick after the first time.
$version = if ($git) { Invoke-Git 'rev-parse HEAD' } else { (Get-FileHash composer.lock, package-lock.json, worker\requirements.txt, tools\windows\install.ps1).Hash -join ' ' }
$stamp = "$Runtime\installed.txt"
if (-not (Test-Path $stamp) -or (Get-Content $stamp -Raw).Trim() -ne $version) {
    Write-Host 'Preparing the tool. The first time takes a few minutes; please leave this window open.' -ForegroundColor Cyan
    & powershell -NoProfile -ExecutionPolicy Bypass -File "$PSScriptRoot\install.ps1"
    if ($LASTEXITCODE -ne 0) { exit 1 }
    [IO.File]::WriteAllText($stamp, $version)
}

Write-PhpSettings
Invoke-Checked php.exe @('artisan', 'migrate', '--force', '--quiet')
New-Item -ItemType Directory -Force storage\logs | Out-Null

function Start-Worker { Start-Process "$Runtime\php\php.exe" -ArgumentList 'artisan queue:work --sleep=1 --tries=1 --timeout=3600 --max-jobs=50 --quiet' -WorkingDirectory $Root -NoNewWindow -PassThru }
$server = Start-Process "$Runtime\php\php.exe" -ArgumentList "-S 127.0.0.1:$Port ../vendor/laravel/framework/src/Illuminate/Foundation/resources/server.php" -WorkingDirectory "$Root\public" -NoNewWindow -PassThru -RedirectStandardError "$Root\storage\logs\server.log" -RedirectStandardOutput "$Root\storage\logs\server.out.log"
$worker = Start-Worker
try {
    for ($i = 0; $i -lt 20 -and -not $server.HasExited -and -not (Test-Tool); $i++) { Start-Sleep 1 }
    if ($server.HasExited) { Get-Content storage\logs\server.log -Tail 3; exit 1 }
    Write-Host "`nThe tool is running: $Url`nClose this window to stop it." -ForegroundColor Green
    if (-not $env:CI) {
        Start-Process $Url
        # Out of the way, in the taskbar.
        Add-Type -Namespace Tool -Name Window -MemberDefinition '[DllImport("kernel32.dll")] public static extern IntPtr GetConsoleWindow(); [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr window, int how);'
        [Tool.Window]::ShowWindow([Tool.Window]::GetConsoleWindow(), 6) | Out-Null
    }
    while (-not $server.HasExited) {
        # Starts the worker again after its 50 documents, or if it ever stops.
        if ($worker.HasExited) { $worker = Start-Worker }
        Start-Sleep 1
    }
} finally {
    $server, $worker | Where-Object { -not $_.HasExited } | Stop-Process -Force
}
