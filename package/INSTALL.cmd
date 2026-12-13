@echo off
setlocal DisableDelayedExpansion
title Toolbelt
if not exist "%~dp0host\install.ps1" goto zip
if not exist "%~dp0extension\manifest.json" goto zip
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0host\install.ps1"
exit /b %errorlevel%

:zip
rem Opened straight from the .zip: Windows copied only this file to a temporary folder named after
rem the .zip (%TEMP%\Temp1_Toolbelt-Setup.zip). The PowerShell part below finds that .zip in Downloads,
rem Desktop or Documents, extracts it to a new temporary folder and runs the installer from there.
set "TOOLBELT_INSTALL_CMD=%~f0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$t = [IO.File]::ReadAllText($env:TOOLBELT_INSTALL_CMD, [Text.Encoding]::UTF8); & ([scriptblock]::Create($t.Substring($t.LastIndexOf('#' + '#ZIP#'))))"
exit /b %errorlevel%

##ZIP## PowerShell from here on: cmd never reads past the exit above. No line may start with a colon (cmd labels).
$ErrorActionPreference = 'Stop'

# Messages follow the Windows display language: Portuguese when it is Portuguese, English otherwise.
# English text is the key, as in the extension's translations.js; T fills in {0}, {1}.
function Test-Portuguese([Globalization.CultureInfo]$Culture = [Globalization.CultureInfo]::CurrentUICulture) { return $Culture.TwoLetterISOLanguageName -eq 'pt' }
$Portuguese = Test-Portuguese
$PtText = @{
    'Toolbelt - installer' = 'Toolbelt - instalador'
    'Extracting {0}...' = 'Extraindo {0}...'
    'Windows opened only this file, without the rest of the .zip.' = 'O Windows abriu só este arquivo, sem o resto do .zip.'
    'Could not extract {0}: {1}' = 'Não deu para extrair {0}: {1}'
    'Extract the .zip first:' = 'Extraia o .zip primeiro:'
    '1. Right-click the .zip file and choose "Extract All".' = '1. Clique com o botão direito no arquivo .zip e escolha "Extrair Tudo".'
    '2. Open INSTALL.cmd in the folder that appears.' = '2. Abra o INSTALL.cmd na pasta que aparecer.'
    'Press Enter to close' = 'Aperte Enter para fechar'
}
function T([string]$Text) {
    $value = $Text
    if ($Portuguese -and $PtText.ContainsKey($Text)) { $value = $PtText[$Text] }
    if ($args.Count) { return $value -f $args }
    return $value
}

function Exit-WithHelp([string]$Problem) {
    Write-Host ''
    Write-Host ('  ' + $Problem) -ForegroundColor Yellow
    Write-Host ''
    Write-Host ('  ' + (T 'Extract the .zip first:'))
    Write-Host ('  ' + (T '1. Right-click the .zip file and choose "Extract All".'))
    Write-Host ('  ' + (T '2. Open INSTALL.cmd in the folder that appears.'))
    Write-Host ''
    Read-Host ('  ' + (T 'Press Enter to close')) | Out-Null
    exit 1
}

# A real Toolbelt package has the installer, the bridge installer and the extension at its root.
function Test-Package([string]$Zip) {
    try {
        $archive = [IO.Compression.ZipFile]::OpenRead($Zip)
        try { $names = @($archive.Entries | ForEach-Object { $_.FullName.Replace('\', '/') }) } finally { $archive.Dispose() }
    } catch { return $false }
    foreach ($need in 'INSTALL.cmd', 'host/install.ps1', 'extension/manifest.json') { if ($names -notcontains $need) { return $false } }
    return $true
}

try { $Host.UI.RawUI.WindowTitle = T 'Toolbelt - installer' } catch {}
Add-Type -AssemblyName System.IO.Compression.FileSystem

# Windows names the temporary folder after the .zip: Temp1_Toolbelt-Setup.zip, Temp2_Toolbelt-Setup (1).zip...
# Other zip programs use other names; then any Toolbelt*.zip will do.
$zipName = 'Toolbelt*.zip'
$tempCopy = [IO.Path]::GetDirectoryName($env:TOOLBELT_INSTALL_CMD)
if ([IO.Path]::GetFileName($tempCopy) -match '^Temp\d+_(.+\.zip)$') { $zipName = $Matches[1] } else { $tempCopy = '' }

# Look for it where browsers and people save it (OneDrive-redirected folders included); the newest valid copy wins.
$downloads = ''
try {
    $value = (Get-ItemProperty -LiteralPath 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders').'{374DE290-123F-4565-9164-39C4925E467B}'
    if ($value) { $downloads = [Environment]::ExpandEnvironmentVariables($value) }
} catch {}
$folders = @($downloads, (Join-Path $env:USERPROFILE 'Downloads'), [Environment]::GetFolderPath('Desktop'),
    [Environment]::GetFolderPath('MyDocuments'), $(if ($tempCopy) { [IO.Path]::GetDirectoryName($tempCopy) }))
$found = @($folders | Where-Object { $_ -and (Test-Path -LiteralPath $_ -PathType Container) } | Select-Object -Unique |
    ForEach-Object { Get-ChildItem -LiteralPath $_ -Filter $zipName -File -ErrorAction SilentlyContinue } |
    Sort-Object LastWriteTime -Descending | Where-Object { Test-Package $_.FullName })[0]
if (-not $found) { Exit-WithHelp (T 'Windows opened only this file, without the rest of the .zip.') }

$target = Join-Path ([IO.Path]::GetTempPath()) ('Toolbelt-Setup-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
Write-Host ''
Write-Host ('  ' + (T 'Extracting {0}...' $found.FullName)) -ForegroundColor Green
try { [IO.Compression.ZipFile]::ExtractToDirectory($found.FullName, $target) }
catch {
    Remove-Item -LiteralPath $target -Recurse -Force -ErrorAction SilentlyContinue
    Exit-WithHelp (T 'Could not extract {0}: {1}' $found.Name $_.Exception.Message)
}
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $target 'host\install.ps1')
$code = $LASTEXITCODE
# The installer copied everything it needs to the program folder; the extracted copy can go.
Remove-Item -LiteralPath $target -Recurse -Force -ErrorAction SilentlyContinue
exit $code
