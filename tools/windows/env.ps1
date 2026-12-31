# Shared by install.ps1 and start.ps1: where the programs are, and the PHP settings. ASCII only, for Windows PowerShell 5.1.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$Root = (Resolve-Path "$PSScriptRoot\..\..").Path
$Runtime = "$Root\runtime"
$Tesseract = @("$env:ProgramFiles\Tesseract-OCR", "$env:LOCALAPPDATA\Programs\Tesseract-OCR") | Where-Object { Test-Path "$_\tesseract.exe" } | Select-Object -First 1
$env:Path = "$Runtime\php;$Runtime\node;$Runtime\uv;$Tesseract;$env:Path"
$env:TESSDATA_PREFIX = "$Runtime\tessdata"
$env:PYTHONUTF8 = '1'
$env:NODE_BIN = "$Runtime\node\node.exe"
$env:PHPRC = "$Runtime\php"
Remove-Item Env:PHP_INI_SCAN_DIR -ErrorAction SilentlyContinue
Set-Location $Root

# Written every time, so the project folder can be moved.
function Write-PhpSettings {
    $lines = @("extension_dir=""$Runtime\php\ext""", "curl.cainfo=""$Runtime\cacert.pem""", "openssl.cafile=""$Runtime\cacert.pem""")
    $lines += 'curl', 'fileinfo', 'mbstring', 'openssl', 'pdo_sqlite', 'sqlite3', 'zip' | ForEach-Object { "extension=$_" }
    $lines += Get-Content "$Root\config\php\local.ini"
    [IO.File]::WriteAllLines("$Runtime\php\php.ini", [string[]]$lines)
}

function Invoke-Checked([string]$Program, [string[]]$Arguments) {
    & $Program @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$(Split-Path $Program -Leaf) failed: $($Arguments -join ' ')" }
}
