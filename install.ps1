# Toolbelt one-command installer for Windows. Paste into PowerShell:
#
#   irm https://raw.githubusercontent.com/HerbertJulio/toolbelt/main/install.ps1 | iex
#
# Or into cmd, or the Run box (Win+R):
#
#   powershell -NoProfile -ExecutionPolicy Bypass -Command "irm https://raw.githubusercontent.com/HerbertJulio/toolbelt/main/install.ps1 | iex"
#
# It downloads Toolbelt-Setup.zip from the latest GitHub Release, checks its SHA-256 against the digest
# GitHub publishes for the asset, extracts it to a temporary folder and runs the regular installer
# (package/host/install.ps1). Same result as downloading the .zip and opening INSTALL.cmd.
#
# Options of the regular installer pass through:
#
#   & ([scriptblock]::Create((irm https://raw.githubusercontent.com/HerbertJulio/toolbelt/main/install.ps1))) -NoBrowser
#
# This file runs inside the caller's PowerShell session: it never calls exit (that would close the window)
# and keeps its work inside a function so no variables are left behind.
param(
    [string]$Destination = '',
    [switch]$NoBrowser,
    [switch]$NoUpdate
)

function Install-Toolbelt([string]$Destination, [switch]$NoBrowser, [switch]$NoUpdate) {
    $ErrorActionPreference = 'Stop'
    $ProgressPreference = 'SilentlyContinue'
    try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch {}

    $repository = 'HerbertJulio/toolbelt'
    $assetName = 'Toolbelt-Setup.zip'

    # Messages follow the Windows display language: Portuguese when it is Portuguese, English otherwise.
    $portuguese = [Globalization.CultureInfo]::CurrentUICulture.TwoLetterISOLanguageName -eq 'pt'
    $ptText = @{
        'Toolbelt - installer' = 'Toolbelt - instalador'
        'Toolbelt needs 64-bit Windows.' = 'O Toolbelt precisa do Windows de 64 bits.'
        'Toolbelt runs on Windows only.' = 'O Toolbelt só funciona no Windows.'
        'Looking for the latest version...' = 'Procurando a versão mais recente...'
        'Downloading Toolbelt {0} (about {1} MB)...' = 'Baixando o Toolbelt {0} (cerca de {1} MB)...'
        'Downloading Toolbelt...' = 'Baixando o Toolbelt...'
        'Could not read the published checksum; relied on the secure connection (HTTPS).' = 'Não deu para ler o checksum publicado; confiei na conexão segura (HTTPS).'
        'The download does not match the published checksum, so it was not used. Try again later.' = 'O download não bate com o checksum publicado, então não foi usado. Tente de novo mais tarde.'
        'The download is not a Toolbelt package.' = 'O download não é um pacote do Toolbelt.'
        'Extracting...' = 'Extraindo...'
        'The installation could not finish.' = 'A instalação não terminou.'
        'Run the command again. If the error comes back, download Toolbelt-Setup.zip by hand: {0}' = 'Rode o comando de novo. Se o erro voltar, baixe o Toolbelt-Setup.zip manualmente: {0}'
    }
    function T([string]$Text) {
        $value = $Text
        if ($portuguese -and $ptText.ContainsKey($Text)) { $value = $ptText[$Text] }
        if ($args.Count) { return $value -f $args }
        return $value
    }

    $fallbackUrl = "https://github.com/$repository/releases/latest/download/$assetName"
    $temp = Join-Path ([IO.Path]::GetTempPath()) ('Toolbelt-Setup-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
    Write-Host ''
    Write-Host ('  ' + (T 'Toolbelt - installer')) -ForegroundColor Green
    try {
        if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT) { throw (T 'Toolbelt runs on Windows only.') }
        if (-not [Environment]::Is64BitOperatingSystem) { throw (T 'Toolbelt needs 64-bit Windows.') }
        New-Item -ItemType Directory -Force -Path $temp | Out-Null
        $zip = Join-Path $temp $assetName

        # The release API gives the exact asset of the latest version and its SHA-256.
        # It allows 60 anonymous calls an hour per address; without it, the fixed download link still works.
        Write-Host ('  ' + (T 'Looking for the latest version...'))
        $url = $fallbackUrl; $expected = ''; $version = ''; $size = 0
        try {
            $release = Invoke-RestMethod -Uri "https://api.github.com/repos/$repository/releases/latest" -Headers @{ 'User-Agent' = 'toolbelt-installer'; 'Accept' = 'application/vnd.github+json' } -UseBasicParsing
            $asset = @($release.assets | Where-Object { $_.name -eq $assetName })[0]
            if ($asset) {
                $url = [string]$asset.browser_download_url
                $version = ([string]$release.tag_name).TrimStart('v')
                $size = [int64]$asset.size
                if ([string]$asset.digest -match '^sha256:([0-9a-fA-F]{64})$') { $expected = $Matches[1].ToLowerInvariant() }
            }
        } catch {}

        if ($version -and $size) { Write-Host ('  ' + (T 'Downloading Toolbelt {0} (about {1} MB)...' $version ([math]::Round($size / 1MB)))) }
        else { Write-Host ('  ' + (T 'Downloading Toolbelt...')) }
        $curl = Join-Path $env:SystemRoot 'System32\curl.exe'
        $downloaded = $false
        if (Test-Path -LiteralPath $curl) {
            & $curl -L --fail --retry 3 --retry-delay 2 --connect-timeout 30 --progress-bar -o $zip $url
            $downloaded = ($LASTEXITCODE -eq 0) -and (Test-Path -LiteralPath $zip)
        }
        # No curl.exe, or a proxy configured only in Windows.
        if (-not $downloaded) { Invoke-WebRequest -Uri $url -OutFile $zip -UseBasicParsing | Out-Null }

        if ($expected) {
            # .NET directly: Get-FileHash lives in a module that some sessions cannot load.
            $stream = [IO.File]::OpenRead($zip)
            try { $actual = -join ([Security.Cryptography.SHA256]::Create().ComputeHash($stream) | ForEach-Object { $_.ToString('x2') }) }
            finally { $stream.Dispose() }
            if ($actual -ne $expected) {
                throw (T 'The download does not match the published checksum, so it was not used. Try again later.')
            }
        } else {
            Write-Host ('  ! ' + (T 'Could not read the published checksum; relied on the secure connection (HTTPS).')) -ForegroundColor Yellow
        }

        Write-Host ('  ' + (T 'Extracting...'))
        Add-Type -AssemblyName System.IO.Compression.FileSystem
        $package = Join-Path $temp 'package'
        [IO.Compression.ZipFile]::ExtractToDirectory($zip, $package)
        $installer = Join-Path $package 'host\install.ps1'
        if (-not (Test-Path -LiteralPath $installer) -or -not (Test-Path -LiteralPath (Join-Path $package 'extension\manifest.json'))) {
            throw (T 'The download is not a Toolbelt package.')
        }

        # The regular installer runs in its own process, as INSTALL.cmd starts it, and copies what it needs
        # to %LOCALAPPDATA%\Programs\Toolbelt; the temporary folder goes away afterwards.
        $arguments = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $installer)
        if ($Destination) { $arguments += @('-Destination', $Destination) }
        if ($NoBrowser) { $arguments += '-NoBrowser' }
        if ($NoUpdate) { $arguments += '-NoUpdate' }
        & (Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe') @arguments
    } catch {
        Write-Host ''
        Write-Host ('  ' + (T 'The installation could not finish.')) -ForegroundColor Red
        Write-Host "  $($_.Exception.Message)" -ForegroundColor Red
        Write-Host ('  ' + (T 'Run the command again. If the error comes back, download Toolbelt-Setup.zip by hand: {0}' $fallbackUrl))
    } finally {
        Remove-Item -LiteralPath $temp -Recurse -Force -ErrorAction SilentlyContinue
    }
}

Install-Toolbelt -Destination $Destination -NoBrowser:$NoBrowser -NoUpdate:$NoUpdate
