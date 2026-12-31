. "$PSScriptRoot\env.ps1"
$TesseractHash = 'f3fc4236425b690c8be756f35793f77394ee004be0a6460a440c754d892f68bc'
$Languages = @{ ara = 'e3206d3dc87fd50c24a0fb9f01838615911d25168f4e64415244b67d2bb3e729'; eng = '7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2' }

function Step([string]$Text) { Write-Host "`n== $Text" -ForegroundColor Cyan }
function Get-Download([string]$Url, [string]$To, [string]$Hash) {
    Invoke-Checked "$env:SystemRoot\System32\curl.exe" @('-fL', '--retry', '3', '--silent', '--show-error', '-o', $To, $Url)
    if ($Hash -and (Get-FileHash $To -Algorithm SHA256).Hash -ne $Hash) { Remove-Item $To; throw "The download from $Url is damaged. Open windows-start.cmd again." }
}
function Expand-Zip([string]$Zip, [string]$To) {
    New-Item -ItemType Directory -Force $To | Out-Null
    Invoke-Checked "$env:SystemRoot\System32\tar.exe" @('-xf', $Zip, '-C', $To)
    Remove-Item $Zip
}
# Asks Windows for permission (one question on the screen), because this program is installed for the whole computer.
function Install-Program([string]$Setup, [string]$Arguments) {
    $p = Start-Process $Setup -ArgumentList $Arguments -Verb RunAs -Wait -PassThru
    if ($p.ExitCode -notin 0, 1638, 3010) { throw "$(Split-Path $Setup -Leaf) failed ($($p.ExitCode))" }
    Remove-Item $Setup
}

try {
    # The image library cannot open files below a folder with Arabic letters in its name.
    if ($Root -match '[^\x20-\x7e]') { throw "Move the project to a folder whose path has only English letters, such as C:\tools. Now: $Root" }
    if (-not [Environment]::Is64BitOperatingSystem) { throw 'A 64-bit Windows is needed.' }
    New-Item -ItemType Directory -Force "$Runtime\tessdata", "$Root\worker\models" | Out-Null

    if (-not ((Test-Path "$env:SystemRoot\System32\vcruntime140_1.dll") -and (Test-Path "$env:SystemRoot\System32\msvcp140.dll"))) {
        Step 'Microsoft Visual C++ runtime (Windows will ask for permission)'
        Get-Download 'https://aka.ms/vs/17/release/vc_redist.x64.exe' "$Runtime\vc_redist.exe"
        Install-Program "$Runtime\vc_redist.exe" '/install /quiet /norestart'
    }
    if (-not $Tesseract) {
        Step 'Tesseract, which reads text in pictures (Windows will ask for permission)'
        Get-Download 'https://github.com/tesseract-ocr/tesseract/releases/download/5.5.0/tesseract-ocr-w64-setup-5.5.0.20241111.exe' "$Runtime\tesseract.exe" $TesseractHash
        Install-Program "$Runtime\tesseract.exe" '/S'
        . "$PSScriptRoot\env.ps1"
        if (-not $Tesseract) { throw 'Tesseract was not installed. Open windows-start.cmd again and allow it.' }
    }
    foreach ($l in $Languages.Keys) {
        if (-not (Test-Path "$Runtime\tessdata\$l.traineddata")) { Get-Download "https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/4.1.0/$l.traineddata" "$Runtime\tessdata\$l.traineddata" $Languages[$l] }
    }
    if (-not (Test-Path "$Runtime\cacert.pem")) { Get-Download 'https://curl.se/ca/cacert.pem' "$Runtime\cacert.pem" }

    if (-not (Test-Path "$Runtime\php\php.exe")) {
        Step 'PHP 8.3'
        Get-Download 'https://windows.php.net/downloads/releases/latest/php-8.3-nts-Win32-vs16-x64-latest.zip' "$Runtime\php.zip"
        Expand-Zip "$Runtime\php.zip" "$Runtime\php"
    }
    Write-PhpSettings
    if (-not (Test-Path "$Runtime\composer.phar")) {
        Get-Download 'https://getcomposer.org/download/latest-stable/composer.phar.sha256sum' "$Runtime\composer.sum"
        Get-Download 'https://getcomposer.org/download/latest-stable/composer.phar' "$Runtime\composer.phar" ((Get-Content "$Runtime\composer.sum" -Raw) -split '\s+')[0]
    }

    if (-not (Test-Path "$Runtime\node\node.exe")) {
        Step 'Node 22'
        Get-Download 'https://nodejs.org/dist/latest-v22.x/SHASUMS256.txt' "$Runtime\node.sum"
        $hash, $file = (Get-Content "$Runtime\node.sum" | Where-Object { $_ -match 'win-x64\.zip$' }) -split '\s+'
        Get-Download "https://nodejs.org/dist/latest-v22.x/$file" "$Runtime\node.zip" $hash
        Expand-Zip "$Runtime\node.zip" "$Runtime\unpacked"
        Move-Item "$Runtime\unpacked\*" "$Runtime\node"
        Remove-Item "$Runtime\unpacked"
    }
    if (-not (Test-Path "$Runtime\uv\uv.exe")) {
        Step 'Python'
        Get-Download 'https://github.com/astral-sh/uv/releases/latest/download/uv-x86_64-pc-windows-msvc.zip' "$Runtime\uv.zip"
        Expand-Zip "$Runtime\uv.zip" "$Runtime\uv"
    }
    $env:UV_PYTHON_INSTALL_DIR = "$Runtime\python"
    if (-not (Test-Path "$Root\worker\.venv\Scripts\python.exe")) { Invoke-Checked uv.exe @('venv', '--quiet', '--clear', '--managed-python', '--python', '3.12', "$Root\worker\.venv") }
    Invoke-Checked uv.exe @('pip', 'install', '--quiet', '--python', "$Root\worker\.venv\Scripts\python.exe", '-r', "$Root\worker\requirements.txt")

    Step 'The tool'
    Invoke-Checked php.exe @("$Runtime\composer.phar", 'install', '--no-interaction', '--no-dev', '--optimize-autoloader')
    Invoke-Checked npm.cmd @('ci')
    Invoke-Checked node.exe @("$Root\node_modules\playwright\cli.js", 'install', 'chromium')
    Invoke-Checked npm.cmd @('run', 'build')

    Step 'Models that read Arabic'
    $models = @{
        'rec.onnx' = 'arabic_PP-OCRv5_mobile_rec_onnx/resolve/main/inference.onnx'
        'rec.yml'  = 'arabic_PP-OCRv5_mobile_rec_onnx/resolve/main/inference.yml'
        'det.onnx' = 'PP-OCRv5_mobile_det_onnx/resolve/main/inference.onnx'
    }
    foreach ($line in Get-Content "$Root\worker\models.sha256") {
        $hash, $name = $line -split '\s+'
        $file = "$Root\worker\models\$name"
        if (-not (Test-Path $file) -or (Get-FileHash $file -Algorithm SHA256).Hash -ne $hash) { Get-Download "https://huggingface.co/PaddlePaddle/$($models[$name])" $file $hash }
    }
    # The Arabic word list inside Tesseract helps to choose between two readings. The tool also works without it.
    if (-not (Test-Path "$Root\worker\models\ara.words") -and (Test-Path "$Tesseract\combine_tessdata.exe") -and (Test-Path "$Tesseract\dawg2wordlist.exe")) {
        New-Item -ItemType Directory -Force "$Runtime\words" | Out-Null
        cmd /c "combine_tessdata.exe -u ""$Runtime\tessdata\ara.traineddata"" ""$Runtime\words\ara."" >nul 2>&1 && dawg2wordlist.exe ""$Runtime\words\ara.lstm-unicharset"" ""$Runtime\words\ara.lstm-word-dawg"" ""$Runtime\words\list"" >nul 2>&1"
        if ($LASTEXITCODE -eq 0) { Move-Item "$Runtime\words\list" "$Root\worker\models\ara.words" }
        Remove-Item -Recurse "$Runtime\words"
    }

    if (-not (Test-Path .env)) { Copy-Item .env.example .env }
    if (-not (Select-String -Path .env -Pattern '^APP_KEY=base64' -Quiet)) { Invoke-Checked php.exe @('artisan', 'key:generate', '--force') }
    if (-not (Test-Path database\database.sqlite)) { New-Item -ItemType File database\database.sqlite | Out-Null }
    Invoke-Checked php.exe @('artisan', 'migrate', '--force')

    # One icon on the desktop. It is made only once, so it stays away if the user removes it.
    if (-not (Test-Path "$Runtime\shortcut.txt")) {
        $link = (New-Object -ComObject WScript.Shell).CreateShortcut("$Runtime\tool.lnk")
        $link.TargetPath = "$Root\windows-start.cmd"
        $link.WorkingDirectory = $Root
        $link.IconLocation = "$Root\tools\windows\app.ico"
        $link.Save()
        # The Arabic name, spelled by code because this file holds only ASCII.
        $name = -join [char[]](0x645,0x639,0x64a,0x62f,0x20,0x628,0x646,0x627,0x621,0x20,0x627,0x644,0x645,0x633,0x62a,0x646,0x62f,0x627,0x62a)
        Move-Item -Force "$Runtime\tool.lnk" (Join-Path ([Environment]::GetFolderPath('Desktop')) "$name.lnk")
        Set-Content "$Runtime\shortcut.txt" 'made'
    }
    Write-Host "`nReady." -ForegroundColor Green
} catch {
    Write-Host "`nNot finished: $($_.Exception.Message)" -ForegroundColor Red
    exit 1
}
