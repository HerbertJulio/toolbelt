# Toolbelt: removes the local bridge from Windows and, if you want, deletes the program folder. Downloaded videos stay.
# Exits with 10 when the folder should be deleted: UNINSTALL.cmd deletes it after this script closes.
$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}
$HostName = 'app.toolbelt.bridge'
$Origin = 'chrome-extension://bjpgfhbhlnjhnffkajdionbkcgilelaa/'
$Folder = [IO.Path]::GetFullPath((Split-Path -Parent $PSScriptRoot)).TrimEnd('\')
$Programs = [IO.Path]::GetFullPath((Join-Path $env:LOCALAPPDATA 'Programs')).TrimEnd('\') + '\'

Write-Host ''
Write-Host '  Toolbelt - uninstall' -ForegroundColor Green
# The bridge registration, plus any registration of this extension's bridge under an older name.
foreach ($base in 'Software\Google\Chrome', 'Software\Microsoft\Edge', 'Software\BraveSoftware\Brave-Browser', 'Software\Chromium') {
    $hosts = "HKCU:\$base\NativeMessagingHosts"
    foreach ($key in @(Get-ChildItem -LiteralPath $hosts -ErrorAction SilentlyContinue)) {
        $ours = $key.PSChildName -eq $HostName
        if (-not $ours) {
            try {
                $manifest = Get-Content -LiteralPath ([string]$key.GetValue('')) -Raw -ErrorAction Stop | ConvertFrom-Json
                $ours = @($manifest.allowed_origins) -contains $Origin
            } catch {}
        }
        if ($ours) { Remove-Item -LiteralPath $key.PSPath -Recurse -Force }
    }
}
# Settings > Apps entries that point to this folder.
foreach ($key in @(Get-ChildItem -LiteralPath 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall' -ErrorAction SilentlyContinue)) {
    $location = [string]$key.GetValue('InstallLocation')
    if ($key.PSChildName -eq 'Toolbelt' -or ($location -and [IO.Path]::GetFullPath($location).TrimEnd('\') -ieq $Folder)) {
        Remove-Item -LiteralPath $key.PSPath -Recurse -Force
    }
}
Write-Host '     The bridge was removed from Windows.'
try { Set-Clipboard -Value 'chrome://extensions' } catch {}
Write-Host '     One step left in the browser: paste chrome://extensions into a new tab (already copied)'
Write-Host '     and click Remove on Toolbelt.'

$code = 0
# Only a folder under %LOCALAPPDATA%\Programs is offered for deletion.
if (($Folder + '\').StartsWith($Programs, [StringComparison]::OrdinalIgnoreCase) -and ($Folder + '\').Length -gt $Programs.Length) {
    Write-Host ''
    $answer = Read-Host '  Also delete the program folder (yt-dlp, FFmpeg, Python)? Your videos are not deleted. [Y/N]'
    if ($answer -match '^\s*[yY]') {
        $inUse = @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith($Folder + '\', [StringComparison]::OrdinalIgnoreCase) })
        if ($inUse.Count) {
            Write-Host '     A download is running. Close Chrome and run UNINSTALL again.' -ForegroundColor Yellow
            $code = 1
        } else {
            # The extension's download history (just the list; the files stay on disk).
            Remove-Item -LiteralPath (Join-Path $env:LOCALAPPDATA 'ClipSaver') -Recurse -Force -ErrorAction SilentlyContinue
            $code = 10
        }
    }
}
exit $code
