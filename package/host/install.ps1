# Toolbelt installer for Windows. Installs for the current user only and never asks for administrator rights.
# 1. Copies the extension and the local bridge to %LOCALAPPDATA%\Programs\Toolbelt
#    (or into the folder an earlier version was loaded from, so Chrome keeps working without reloading it by hand).
# 2. Uses the portable Python, yt-dlp, FFmpeg and Deno shipped in the package. Anything missing is downloaded
#    and checked against its published SHA-256.
# 3. Registers the bridge with Chrome, and with Edge and Brave when they exist.
# 4. Opens the last-step guide in the browser and waits for the extension to show up.
# Running it again updates: copies the new version and reuses the tools that are already installed.
param(
    [string]$Destination = '',
    [switch]$NoBrowser,
    [switch]$NoUpdate
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}
try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch {}
Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem

$ExtensionId = 'bjpgfhbhlnjhnffkajdionbkcgilelaa'
$HostName = 'app.toolbelt.bridge'
# Python is pinned to a tested version; the checksum comes from python.org's signed (sigstore) release.
$PythonVersion = '3.13.17'
$PythonSha256 = '9e35319bffedab8b36ad44d8f377cb4f1733bcec257a0b6d04d94f01486ddb38'
$Sources = @{
    Python      = "https://www.python.org/ftp/python/$PythonVersion/python-$PythonVersion-embed-amd64.zip"
    YtDlp       = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe'
    YtDlpSums   = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/SHA2-256SUMS'
    FFmpeg      = 'https://github.com/yt-dlp/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl-shared.zip'
    FFmpegSums  = 'https://github.com/yt-dlp/FFmpeg-Builds/releases/download/latest/checksums.sha256'
    Deno        = 'https://github.com/denoland/deno/releases/latest/download/deno-x86_64-pc-windows-msvc.zip'
    DenoSums    = 'https://github.com/denoland/deno/releases/latest/download/deno-x86_64-pc-windows-msvc.zip.sha256sum'
}
$Origin = Split-Path -Parent $PSScriptRoot
$ProgramsDir = Join-Path $env:LOCALAPPDATA 'Programs'
$DefaultRoot = Join-Path $ProgramsDir 'Toolbelt'
$Temp = Join-Path ([IO.Path]::GetTempPath()) ('toolbelt-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
# Set by Resolve-Target.
$Root = ''; $ExtensionDirName = 'extension'; $Tools = ''; $UpgradedInPlace = $false

# ---------- Language ----------
# Messages follow the Windows display language: Portuguese when it is Portuguese, English otherwise.
# English text is the key, as in the extension's translations.js; T fills in {0}, {1}.
function Test-Portuguese([Globalization.CultureInfo]$Culture = [Globalization.CultureInfo]::CurrentUICulture) { return $Culture.TwoLetterISOLanguageName -eq 'pt' }
$Portuguese = Test-Portuguese
$PtText = @{
    'Toolbelt - installer' = 'Toolbelt - instalador'
    'Package files are missing. Extract the whole .zip (right-click > Extract All) and run INSTALL.cmd from the extracted folder.' = 'Faltam arquivos do pacote. Extraia o .zip inteiro (botão direito > Extrair Tudo) e abra o INSTALL.cmd da pasta extraída.'
    'Toolbelt needs 64-bit Windows.' = 'O Toolbelt precisa do Windows de 64 bits.'
    'Version {0}. Installs for your Windows user only, no administrator password.' = 'Versão {0}. Instala só para o seu usuário do Windows, sem senha de administrador.'
    'Copying Toolbelt' = 'Copiando o Toolbelt'
    'Using the installed folder: {0}' = 'Usando a pasta já instalada: {0}'
    'Copied to {0}' = 'Copiado para {0}'
    'Preparing the tools' = 'Preparando as ferramentas'
    'Connecting the extension to Windows' = 'Conectando a extensão ao Windows'
    'Last step in the browser' = 'Último passo no navegador'
    'Skipped.' = 'Pulado.'
    'Installation complete.' = 'Instalação concluída.'
    'From now on, new versions arrive on their own (every 3 hours by default; change it in Manage apps).' = 'Daqui em diante, as versões novas chegam sozinhas (a cada 3 horas, por padrão; dá para mudar em Gerenciar apps).'
    'To uninstall: Settings > Apps > Toolbelt, or UNINSTALL.cmd in {0}.' = 'Para desinstalar: Configurações > Aplicativos > Toolbelt, ou UNINSTALL.cmd em {0}.'
    'The installation could not finish.' = 'A instalação não terminou.'
    'Run the installer again. If the error comes back, send the install.log file from the Toolbelt folder to whoever gave you the program.' = 'Abra o instalador de novo. Se o erro voltar, mande o arquivo install.log da pasta do Toolbelt para quem passou o programa para você.'
    'Press Enter to close' = 'Aperte Enter para fechar'
    'Downloading {0}...' = 'Baixando {0}...'
    'Could not find the published checksum for {0}; relied on the secure connection (HTTPS).' = 'Não achei o checksum publicado de {0}; confiei na conexão segura (HTTPS).'
    'The {0} file did not match the published one. Downloading again...' = 'O arquivo {0} não bateu com o publicado. Baixando de novo...'
    'The {0} file does not match its published checksum, so it was not used. Try again later.' = 'O arquivo {0} não bate com o checksum publicado, então não foi usado. Tente de novo mais tarde.'
    'portable Python {0} (11 MB)' = 'Python portátil {0} (11 MB)'
    'yt-dlp (23 MB)' = 'yt-dlp (23 MB)'
    'FFmpeg (about 90 MB)' = 'FFmpeg (cerca de 90 MB)'
    'Deno, required by YouTube (about 45 MB)' = 'Deno, exigido pelo YouTube (cerca de 45 MB)'
    'Could not copy the extension folder. {0}' = 'Não deu para copiar a pasta da extensão. {0}'
    'Could not copy the guide pictures. {0}' = 'Não deu para copiar as imagens do guia. {0}'
    'Python {0} ready.' = 'Python {0} pronto.'
    'The old Python is in use. Close Chrome and run the installer again.' = 'O Python antigo está em uso. Feche o Chrome e abra o instalador de novo.'
    'yt-dlp ready.' = 'yt-dlp pronto.'
    'FFmpeg ready.' = 'FFmpeg pronto.'
    'Using the FFmpeg already on this PC.' = 'Usando o FFmpeg que já está neste PC.'
    'Extracting FFmpeg...' = 'Extraindo o FFmpeg...'
    'The FFmpeg package has no ffmpeg.exe or ffprobe.exe.' = 'O pacote do FFmpeg não tem ffmpeg.exe ou ffprobe.exe.'
    'Deno ready.' = 'Deno pronto.'
    'Using the Deno already on this PC.' = 'Usando o Deno que já está neste PC.'
    'The Deno package has no deno.exe.' = 'O pacote do Deno não tem deno.exe.'
    'The bridge was not registered. See the message above.' = 'A ponte não foi registrada. Veja a mensagem acima.'
    # Lines printed by bridge.py --install ("Label: value").
    'Bridge registered for' = 'Ponte registrada para'
    'Videos go to' = 'Os vídeos vão para'
    'not found' = 'não encontrado'
    'not found (YouTube may offer fewer qualities)' = 'não encontrado (o YouTube pode oferecer menos qualidades)'
    'Chrome was not found on this PC. Install Chrome and run the installer again.' = 'O Chrome não foi encontrado neste PC. Instale o Chrome e abra o instalador de novo.'
    'Toolbelt is already in {0}. It reloads itself within a minute, when you switch tabs.' = 'O Toolbelt já está no {0}. Ele se recarrega em até um minuto, quando você trocar de guia.'
    'Waiting for the new version... (Enter skips)' = 'Esperando a versão nova... (Enter pula)'
    'Toolbelt {0} is active in {1}.' = 'Toolbelt {0} ativo no {1}.'
    "If the version does not change, open {0}://extensions and click the extension's reload button." = 'Se a versão não mudar, abra {0}://extensions e clique no botão de recarregar da extensão.'
    'A copy of the extension is loaded from another folder ({0}). Load the new folder with the guide: it replaces the old one.' = 'Uma cópia da extensão está carregada de outra pasta ({0}). Carregue a pasta nova com o guia: ela substitui a antiga.'
    'Opened a guide in {0} and the Toolbelt folder in File Explorer.' = 'Abri um guia no {0} e a pasta do Toolbelt no Explorador de Arquivos.'
    '{0} does not let any program load the extension by itself. The guide shows where to click, with pictures.' = 'O {0} não deixa nenhum programa carregar a extensão sozinho. O guia mostra onde clicar, com imagens.'
    'The address {0} is already copied, ready to paste into a new tab.' = 'O endereço {0} já está copiado, pronto para colar numa nova guia.'
    'Waiting for the extension to show up... (Enter skips this wait)' = 'Esperando a extensão aparecer... (Enter pula esta espera)'
    'Toolbelt {0} is active in {1} (profile {2}).' = 'Toolbelt {0} ativo no {1} (perfil {2}).'
    'To finish later, follow the guide: {0}' = 'Para terminar depois, siga o guia: {0}'
}
function T([string]$Text) {
    $value = $Text
    if ($Portuguese -and $PtText.ContainsKey($Text)) { $value = $PtText[$Text] }
    if ($args.Count) { return $value -f $args }
    return $value
}

# ---------- Messages ----------
function Step([string]$Number, [string]$Text) { Write-Host ''; Write-Host "  $Number. $Text" -ForegroundColor Green }
function Say([string]$Text) { Write-Host "     $Text" }
function Done([string]$Text) { Write-Host "     $Text" -ForegroundColor DarkGreen }
function Warn([string]$Text) { Write-Host "     ! $Text" -ForegroundColor Yellow }

# External program with captured output. Errors on stderr do not stop the script.
function Invoke-Program([string]$Program, [string[]]$Arguments) {
    $previous = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        $output = & $Program @Arguments 2>&1 | ForEach-Object { "$_" }
        $code = $LASTEXITCODE
    } finally { $ErrorActionPreference = $previous }
    [pscustomobject]@{ Code = $code; Text = (@($output) -join "`n").Trim() }
}

function Get-NormalPath([string]$Path) {
    if (-not $Path) { return '' }
    try { return [IO.Path]::GetFullPath($Path).TrimEnd('\').ToLowerInvariant() } catch { return $Path.TrimEnd('\').ToLowerInvariant() }
}

# ---------- Verified downloads ----------
function Get-Download([string]$Url, [string]$File, [switch]$Quiet) {
    $curl = Join-Path $env:SystemRoot 'System32\curl.exe'
    if (Test-Path -LiteralPath $curl) {
        $options = @('-L', '--fail', '--retry', '3', '--retry-delay', '2', '--connect-timeout', '30', '-o', $File)
        if ($Quiet) { $options += '-s' } else { $options += '--progress-bar' }
        & $curl @options $Url | Out-Null
        if ($LASTEXITCODE -eq 0 -and (Test-Path -LiteralPath $File)) { return }
    }
    # No curl.exe, or a proxy configured only in Windows.
    Invoke-WebRequest -Uri $Url -OutFile $File -UseBasicParsing | Out-Null
}

function Get-Sha256([string]$File) { (Get-FileHash -Algorithm SHA256 -LiteralPath $File).Hash.ToLowerInvariant() }

function Get-PublishedSum([string]$Url, [string]$Name) {
    $file = Join-Path $Temp ('sums-' + [guid]::NewGuid().ToString('N').Substring(0, 6) + '.txt')
    try { Get-Download $Url $file -Quiet } catch { return $null }
    $text = [IO.File]::ReadAllText($file)
    if ($Name) {
        foreach ($line in $text -split "`r?`n") {
            if ($line -match ('^\s*([0-9a-fA-F]{64})\s+\*?' + [regex]::Escape($Name) + '\s*$')) { return $Matches[1].ToLowerInvariant() }
        }
        return $null
    }
    $found = [regex]::Match($text, '\b[0-9a-fA-F]{64}\b')
    if ($found.Success) { return $found.Value.ToLowerInvariant() }
    return $null
}

function Get-Verified([string]$Name, [string]$Url, [string]$File, [string]$FixedSum, [string]$SumsUrl, [string]$NameInSums) {
    for ($attempt = 1; $attempt -le 2; $attempt++) {
        Say (T 'Downloading {0}...' $Name)
        Get-Download $Url $File
        $expected = $FixedSum
        if (-not $expected -and $SumsUrl) { $expected = Get-PublishedSum $SumsUrl $NameInSums }
        if (-not $expected) { Warn (T 'Could not find the published checksum for {0}; relied on the secure connection (HTTPS).' $Name); return }
        if ((Get-Sha256 $File) -eq $expected) { return }
        Remove-Item -LiteralPath $File -Force -ErrorAction SilentlyContinue
        if ($attempt -eq 1) { Warn (T 'The {0} file did not match the published one. Downloading again...' $Name) }
    }
    throw (T 'The {0} file does not match its published checksum, so it was not used. Try again later.' $Name)
}

# Extracts only the chosen entries; none can escape the target folder.
function Expand-Selected([string]$Zip, [string]$Folder, [scriptblock]$Choose) {
    New-Item -ItemType Directory -Force -Path $Folder | Out-Null
    $base = [IO.Path]::GetFullPath($Folder).TrimEnd('\') + '\'
    $archive = [IO.Compression.ZipFile]::OpenRead($Zip)
    try {
        foreach ($item in $archive.Entries) {
            if (-not $item.Name) { continue }
            $relative = & $Choose $item.FullName
            if (-not $relative) { continue }
            $target = [IO.Path]::GetFullPath((Join-Path $Folder $relative))
            if (-not $target.StartsWith($base, [StringComparison]::OrdinalIgnoreCase)) { continue }
            New-Item -ItemType Directory -Force -Path (Split-Path -Parent $target) | Out-Null
            [IO.Compression.ZipFileExtensions]::ExtractToFile($item, $target, $true)
        }
    } finally { $archive.Dispose() }
}

# ---------- Browsers ----------
function Find-Browsers {
    $options = @(
        [pscustomobject]@{ Name = 'Chrome'; Exe = 'chrome.exe'; Scheme = 'chrome'; ProgId = 'Chrome*'
            Data = (Join-Path $env:LOCALAPPDATA 'Google\Chrome\User Data')
            Folders = @("$env:ProgramFiles\Google\Chrome\Application", "${env:ProgramFiles(x86)}\Google\Chrome\Application", "$env:LOCALAPPDATA\Google\Chrome\Application") }
        [pscustomobject]@{ Name = 'Brave'; Exe = 'brave.exe'; Scheme = 'brave'; ProgId = 'Brave*'
            Data = (Join-Path $env:LOCALAPPDATA 'BraveSoftware\Brave-Browser\User Data')
            Folders = @("$env:ProgramFiles\BraveSoftware\Brave-Browser\Application", "$env:LOCALAPPDATA\BraveSoftware\Brave-Browser\Application") }
        [pscustomobject]@{ Name = 'Edge'; Exe = 'msedge.exe'; Scheme = 'edge'; ProgId = 'MSEdge*'
            Data = (Join-Path $env:LOCALAPPDATA 'Microsoft\Edge\User Data')
            Folders = @("${env:ProgramFiles(x86)}\Microsoft\Edge\Application", "$env:ProgramFiles\Microsoft\Edge\Application") }
    )
    $installed = @()
    foreach ($browser in $options) {
        $path = $null
        foreach ($hive in 'HKCU:', 'HKLM:') {
            try { $value = (Get-Item -LiteralPath "$hive\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\$($browser.Exe)").GetValue('') } catch { $value = $null }
            if ($value -and (Test-Path -LiteralPath $value.Trim('"'))) { $path = $value.Trim('"'); break }
        }
        if (-not $path) {
            foreach ($folder in $browser.Folders) { if (Test-Path -LiteralPath (Join-Path $folder $browser.Exe)) { $path = Join-Path $folder $browser.Exe; break } }
        }
        if ($path) { $installed += ($browser | Add-Member -NotePropertyName Path -NotePropertyValue $path -PassThru) }
    }
    if (-not $installed) { return , @() }
    # Default browser first; then Chrome, Brave and Edge, in that order.
    $default = ''
    foreach ($key in 'UserChoiceLatest', 'UserChoice') {
        try { $default = (Get-ItemProperty -LiteralPath "HKCU:\Software\Microsoft\Windows\Shell\Associations\UrlAssociations\https\$key").ProgId } catch {}
        if ($default) { break }
    }
    $first = @($installed | Where-Object { $default -like $_.ProgId })
    return , @($first + @($installed | Where-Object { $first -notcontains $_ }))
}

# What the browser stores about this extension in each profile: loaded folder, version and last load time.
function Get-ExtensionState([string]$Data) {
    $found = @()
    if (-not (Test-Path -LiteralPath $Data)) { return , $found }
    foreach ($profile in Get-ChildItem -LiteralPath $Data -Directory -ErrorAction SilentlyContinue) {
        $file = Join-Path $profile.FullName 'Secure Preferences'
        if (-not (Test-Path -LiteralPath $file)) { $file = Join-Path $profile.FullName 'Preferences' }
        if (-not (Test-Path -LiteralPath $file)) { continue }
        try {
            $text = [IO.File]::ReadAllText($file)
            if ($text.IndexOf($ExtensionId) -lt 0) { continue }
            $item = ($text | ConvertFrom-Json).extensions.settings.$ExtensionId
            if (-not $item -or -not $item.path) { continue }
            $found += [pscustomobject]@{ Profile = $profile.Name; Folder = [string]$item.path; Stamp = [string]$item.last_update_time
                Version = [string]$item.service_worker_registration_info.version }
        } catch {}
    }
    return , $found
}

function Test-InsidePrograms([string]$Path) {
    $p = Get-NormalPath $Path
    $base = (Get-NormalPath $ProgramsDir) + '\'
    return $p.StartsWith($base) -and $p.Length -gt $base.Length
}

# ---------- Where to install ----------
function Resolve-Target {
    if ($Destination) {
        $script:Root = [IO.Path]::GetFullPath($Destination).TrimEnd('\')
    } else {
        # The folder the browser really loads wins, even when another install exists: updating a folder
        # the browser does not load would leave the old version running and ask for the extension to be
        # loaded again by hand. An earlier version under Programs is upgraded in place.
        $script:Root = $DefaultRoot
        foreach ($browser in (Find-Browsers)) {
            foreach ($state in (Get-ExtensionState $browser.Data)) {
                $parent = Split-Path -Parent $state.Folder
                if ((Test-InsidePrograms $parent) -and (Test-Path -LiteralPath (Join-Path $parent 'host'))) {
                    $script:Root = $parent
                    $script:ExtensionDirName = Split-Path -Leaf $state.Folder
                    $script:UpgradedInPlace = $true
                    break
                }
            }
            if ($script:UpgradedInPlace) { break }
        }
    }
    $config = Join-Path $script:Root 'install.json'
    if (Test-Path -LiteralPath $config) {
        try {
            $name = [string](Get-Content -LiteralPath $config -Raw -Encoding UTF8 | ConvertFrom-Json).extensionDir
            if ($name -and $name -notmatch '[\\/]' -and $name -ne '.' -and $name -ne '..') { $script:ExtensionDirName = $name }
        } catch {}
    }
    $script:Tools = Join-Path $script:Root 'tools'
}

# ---------- Steps ----------
function Copy-Program {
    New-Item -ItemType Directory -Force -Path $Root, (Join-Path $Root 'host') | Out-Null
    $extSource = Join-Path $Origin 'extension'
    $extTarget = Join-Path $Root $ExtensionDirName
    # The manifest goes last: an open extension only sees the new version once the other files are in place.
    $r = Invoke-Program 'robocopy.exe' @($extSource, $extTarget, '/MIR', '/XF', 'manifest.json', '/R:2', '/W:1', '/NFL', '/NDL', '/NJH', '/NJS', '/NP')
    if ($r.Code -ge 8) { throw (T 'Could not copy the extension folder. {0}' $r.Text) }
    Copy-Item -LiteralPath (Join-Path $extSource 'manifest.json') -Destination (Join-Path $extTarget 'manifest.json') -Force
    $guideSource = Join-Path $Origin 'host\guide'
    if (Test-Path -LiteralPath $guideSource) {
        $r = Invoke-Program 'robocopy.exe' @($guideSource, (Join-Path $Root 'host\guide'), '/MIR', '/R:2', '/W:1', '/NFL', '/NDL', '/NJH', '/NJS', '/NP')
        if ($r.Code -ge 8) { throw (T 'Could not copy the guide pictures. {0}' $r.Text) }
    }
    foreach ($file in 'host\bridge.py', 'host\updater.py', 'host\install.ps1', 'host\uninstall.ps1', 'host\guide.html', 'host\toolbelt.ico', 'INSTALL.cmd', 'UNINSTALL.cmd', 'README.md') {
        $from = Join-Path $Origin $file
        if (Test-Path -LiteralPath $from) { Copy-Item -LiteralPath $from -Destination (Join-Path $Root $file) -Force }
    }
    # Settings made in the extracted folder keep working.
    foreach ($file in 'download-folder.txt', 'cookies.txt') {
        $from = Join-Path $Origin $file
        $to = Join-Path $Root $file
        if ((Test-Path -LiteralPath $from) -and -not (Test-Path -LiteralPath $to)) { Copy-Item -LiteralPath $from -Destination $to }
    }
    if ($UpgradedInPlace -and -not (Test-Path -LiteralPath $Tools)) {
        # An earlier version keeps its tools in another folder: reuse it instead of copying hundreds of MB again.
        $old = Get-ChildItem -LiteralPath $Root -Directory -ErrorAction SilentlyContinue | Where-Object {
            $_.Name -ne 'host' -and $_.Name -ne $ExtensionDirName -and
            (Test-Path -LiteralPath (Join-Path $_.FullName 'yt-dlp.exe')) -and (Test-Path -LiteralPath (Join-Path $_.FullName 'python\python.exe'))
        } | Select-Object -First 1
        if ($old) { try { Rename-Item -LiteralPath $old.FullName -NewName 'tools' } catch {} }
    }
    New-Item -ItemType Directory -Force -Path $Tools | Out-Null
    $toolsSource = Join-Path $Origin 'tools'
    if (Test-Path -LiteralPath $toolsSource) {
        Invoke-Program 'robocopy.exe' @($toolsSource, $Tools, '/E', '/XC', '/XN', '/XO', '/R:1', '/W:1', '/NFL', '/NDL', '/NJH', '/NJS', '/NP') | Out-Null
    }
}

function Write-InstallConfig([string]$Version) {
    $json = [ordered]@{ extensionDir = $ExtensionDirName; version = $Version } | ConvertTo-Json -Compress
    [IO.File]::WriteAllText((Join-Path $Root 'install.json'), $json, (New-Object Text.UTF8Encoding($false)))
}

function Initialize-Python {
    $folder = Join-Path $Tools 'python'
    $exe = Join-Path $folder 'python.exe'
    $marker = Join-Path $folder 'python-version.txt'
    if ((Test-Path -LiteralPath $exe) -and (Test-Path -LiteralPath $marker) -and ((Get-Content -LiteralPath $marker -Raw).Trim() -eq $PythonVersion)) {
        Done (T 'Python {0} ready.' $PythonVersion)
        return $exe
    }
    # Older install with another Python: replace it with the one in the package.
    $fromPackage = Join-Path $Origin 'tools\python'
    $packageMarker = Join-Path $fromPackage 'python-version.txt'
    if ((Test-Path -LiteralPath $packageMarker) -and ((Get-Content -LiteralPath $packageMarker -Raw).Trim() -eq $PythonVersion) -and ((Get-NormalPath $fromPackage) -ne (Get-NormalPath $folder))) {
        $r = Invoke-Program 'robocopy.exe' @($fromPackage, $folder, '/MIR', '/R:2', '/W:1', '/NFL', '/NDL', '/NJH', '/NJS', '/NP')
        if ($r.Code -ge 8) { throw (T 'The old Python is in use. Close Chrome and run the installer again.') }
        Done (T 'Python {0} ready.' $PythonVersion)
        return $exe
    }
    $zip = Join-Path $Temp 'python.zip'
    Get-Verified (T 'portable Python {0} (11 MB)' $PythonVersion) $Sources.Python $zip $PythonSha256 '' ''
    if (Test-Path -LiteralPath $folder) {
        try { Remove-Item -LiteralPath $folder -Recurse -Force }
        catch { throw (T 'The old Python is in use. Close Chrome and run the installer again.') }
    }
    Expand-Selected $zip $folder { param($n) $n }
    Set-Content -LiteralPath $marker -Value $PythonVersion -Encoding ASCII
    Done (T 'Python {0} ready.' $PythonVersion)
    return $exe
}

function Initialize-YtDlp {
    $exe = Join-Path $Tools 'yt-dlp.exe'
    if (-not (Test-Path -LiteralPath $exe)) {
        $downloaded = Join-Path $Temp 'yt-dlp.exe'
        Get-Verified (T 'yt-dlp (23 MB)') $Sources.YtDlp $downloaded '' $Sources.YtDlpSums 'yt-dlp.exe'
        Move-Item -LiteralPath $downloaded -Destination $exe -Force
        Done (T 'yt-dlp ready.')
        return
    }
    Done (T 'yt-dlp ready.')
    if ($NoUpdate) { return }
    # Sites change every week; the new version arrives in the background without holding up the install.
    # Offline, the bridge tries again on the first download.
    try { Start-Process -FilePath $exe -ArgumentList @('--ignore-config', '-U') -WindowStyle Hidden | Out-Null } catch {}
}

function Initialize-FFmpeg {
    $ffmpeg = Join-Path $Tools 'ffmpeg.exe'
    $ffprobe = Join-Path $Tools 'ffprobe.exe'
    if ((Test-Path -LiteralPath $ffmpeg) -and (Test-Path -LiteralPath $ffprobe)) { Done (T 'FFmpeg ready.'); return }
    if ((Get-Command ffmpeg.exe -ErrorAction SilentlyContinue) -and (Get-Command ffprobe.exe -ErrorAction SilentlyContinue)) {
        Done (T 'Using the FFmpeg already on this PC.')
        return
    }
    $zip = Join-Path $Temp 'ffmpeg.zip'
    Get-Verified (T 'FFmpeg (about 90 MB)') $Sources.FFmpeg $zip '' $Sources.FFmpegSums 'ffmpeg-master-latest-win64-gpl-shared.zip'
    Say (T 'Extracting FFmpeg...')
    Expand-Selected $zip $Tools { param($n) if ($n -match '^[^/]+/bin/([^/]+\.(?:exe|dll))$' -and $Matches[1] -notlike 'ffplay*') { $Matches[1] } }
    if (-not (Test-Path -LiteralPath $ffmpeg) -or -not (Test-Path -LiteralPath $ffprobe)) { throw (T 'The FFmpeg package has no ffmpeg.exe or ffprobe.exe.') }
    Done (T 'FFmpeg ready.')
}

function Initialize-Deno {
    $deno = Join-Path $Tools 'deno.exe'
    if (Test-Path -LiteralPath $deno) { Done (T 'Deno ready.'); return }
    if (Get-Command deno.exe -ErrorAction SilentlyContinue) { Done (T 'Using the Deno already on this PC.'); return }
    $zip = Join-Path $Temp 'deno.zip'
    Get-Verified (T 'Deno, required by YouTube (about 45 MB)') $Sources.Deno $zip '' $Sources.DenoSums ''
    Expand-Selected $zip $Tools { param($n) if ($n -eq 'deno.exe') { 'deno.exe' } }
    if (-not (Test-Path -LiteralPath $deno)) { throw (T 'The Deno package has no deno.exe.') }
    Done (T 'Deno ready.')
}

function Register-Bridge([string]$Python) {
    $r = Invoke-Program $Python @('-I', '-X', 'utf8', (Join-Path $Root 'host\bridge.py'), '--install')
    foreach ($line in $r.Text -split "`n") {
        $line = $line.Trim()
        if (-not $line) { continue }
        # "Label: value" lines from bridge.py: the label and a fixed value such as "not found" are translated.
        if ($line -match '^([^:]{2,40}): (.+)$') { $line = (T $Matches[1]) + ': ' + (T $Matches[2]) }
        Say $line
    }
    if ($r.Code -ne 0) { throw (T 'The bridge was not registered. See the message above.') }
}

# Files left by earlier versions. Runs only for a folder under %LOCALAPPDATA%\Programs that this installer owns,
# and only after the bridge has migrated its registration.
function Remove-LeftoverFiles {
    if (-not (Test-InsidePrograms $Root)) { return }
    $keepRoot = @($ExtensionDirName, 'host', 'tools', 'INSTALL.cmd', 'UNINSTALL.cmd', 'README.md', 'install.json', 'install.log',
        'cookies.txt', 'download-folder.txt', 'diagnostics', '.update', 'update-test.json')
    $leftovers = @(Get-ChildItem -LiteralPath $Root -Force -ErrorAction SilentlyContinue | Where-Object { $keepRoot -notcontains $_.Name })
    # An earlier version kept the download folder choice in a one-line text file: carry it over.
    $downloadSetting = Join-Path $Root 'download-folder.txt'
    if (-not (Test-Path -LiteralPath $downloadSetting)) {
        $candidates = @($leftovers | Where-Object { -not $_.PSIsContainer -and $_.Extension -eq '.txt' } | Where-Object {
            $lines = @(Get-Content -LiteralPath $_.FullName -Encoding UTF8 -ErrorAction SilentlyContinue | Where-Object { $_.Trim() })
            $lines.Count -eq 1 -and [IO.Path]::IsPathRooted($lines[0].Trim()) -and $lines[0].Trim() -notmatch '[*?"<>|]'
        })
        if ($candidates.Count -eq 1) { Copy-Item -LiteralPath $candidates[0].FullName -Destination $downloadSetting }
    }
    foreach ($item in $leftovers) { try { Remove-Item -LiteralPath $item.FullName -Recurse -Force } catch {} }
    # __pycache__ is rebuilt on the next run; old compiled modules go with it.
    $keepHost = @('bridge.py', 'updater.py', 'install.ps1', 'uninstall.ps1', 'guide.html', 'toolbelt.ico', 'guide', 'start.cmd', "$HostName.json")
    foreach ($item in @(Get-ChildItem -LiteralPath (Join-Path $Root 'host') -Force -ErrorAction SilentlyContinue | Where-Object { $keepHost -notcontains $_.Name })) {
        try { Remove-Item -LiteralPath $item.FullName -Recurse -Force } catch {}
    }
    # Stale yt-dlp side files (old update markers, the .old copy left by a self-update).
    $keepTools = @('yt-dlp.exe', 'yt-dlp.verified')
    foreach ($item in @(Get-ChildItem -LiteralPath (Join-Path $Root 'tools') -Filter 'yt-dlp.*' -File -Force -ErrorAction SilentlyContinue | Where-Object { $keepTools -notcontains $_.Name })) {
        try { Remove-Item -LiteralPath $item.FullName -Force } catch {}
    }
}

# Shows up in Settings > Apps, with the Uninstall button pointing to UNINSTALL.cmd.
function Register-Uninstall([string]$Version) {
    $base = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall'
    # Entries left by earlier versions of this program (same install folder) are replaced by this one.
    foreach ($key in @(Get-ChildItem -LiteralPath $base -ErrorAction SilentlyContinue)) {
        if ($key.PSChildName -eq 'Toolbelt') { continue }
        $location = [string]$key.GetValue('InstallLocation')
        if ($location -and (Get-NormalPath $location) -eq (Get-NormalPath $Root)) { Remove-Item -LiteralPath $key.PSPath -Recurse -Force -ErrorAction SilentlyContinue }
    }
    $key = "$base\Toolbelt"
    New-Item -Path $key -Force | Out-Null
    $size = [int](((Get-ChildItem -LiteralPath $Root -Recurse -File -Force -ErrorAction SilentlyContinue | Measure-Object -Property Length -Sum).Sum) / 1KB)
    $values = [ordered]@{
        DisplayName     = 'Toolbelt'
        DisplayVersion  = $Version
        Publisher       = 'Toolbelt'
        InstallLocation = $Root
        DisplayIcon     = (Join-Path $Root 'host\toolbelt.ico')
        UninstallString = '"' + (Join-Path $Root 'UNINSTALL.cmd') + '"'
        InstallDate     = (Get-Date -Format 'yyyyMMdd')
    }
    foreach ($name in $values.Keys) { New-ItemProperty -LiteralPath $key -Name $name -Value $values[$name] -PropertyType String -Force | Out-Null }
    foreach ($name in 'NoModify', 'NoRepair') { New-ItemProperty -LiteralPath $key -Name $name -Value 1 -PropertyType DWord -Force | Out-Null }
    New-ItemProperty -LiteralPath $key -Name 'EstimatedSize' -Value $size -PropertyType DWord -Force | Out-Null
}

function Test-EnterPressed {
    try { while ([Console]::KeyAvailable) { if ([Console]::ReadKey($true).Key -eq 'Enter') { return $true } } } catch {}
    return $false
}

function Wait-Extension($Browser, $Before, [string]$Target, [int]$Seconds) {
    $end = (Get-Date).AddSeconds($Seconds)
    while ((Get-Date) -lt $end) {
        foreach ($now in (Get-ExtensionState $Browser.Data)) {
            if ((Get-NormalPath $now.Folder) -ne $Target) { continue }
            $old = @($Before | Where-Object { $_.Profile -eq $now.Profile })[0]
            if (-not $old -or (Get-NormalPath $old.Folder) -ne $Target -or $old.Stamp -ne $now.Stamp -or $old.Version -ne $now.Version) { return $now }
        }
        if (Test-EnterPressed) { return $null }
        Start-Sleep -Milliseconds 1500
    }
    return $null
}

function Complete-BrowserStep {
    $browsers = Find-Browsers
    if (-not $browsers.Count) {
        Warn (T 'Chrome was not found on this PC. Install Chrome and run the installer again.')
        return
    }
    $extensionFolder = Join-Path $Root $ExtensionDirName
    $target = Get-NormalPath $extensionFolder
    # A browser that already loads this folder just reloads the new version.
    foreach ($browser in $browsers) {
        $before = Get-ExtensionState $browser.Data
        if (@($before | Where-Object { (Get-NormalPath $_.Folder) -eq $target }).Count) {
            Say (T 'Toolbelt is already in {0}. It reloads itself within a minute, when you switch tabs.' $browser.Name)
            Say (T 'Waiting for the new version... (Enter skips)')
            $done = Wait-Extension $browser $before $target 150
            if ($done) { Done (T 'Toolbelt {0} is active in {1}.' $done.Version $browser.Name) }
            else { Warn (T "If the version does not change, open {0}://extensions and click the extension's reload button." $browser.Scheme) }
            return
        }
    }
    $browser = $browsers[0]
    $page = $browser.Scheme + '://extensions'
    $before = Get-ExtensionState $browser.Data
    $other = @($before | Where-Object { $_.Folder })
    if ($other.Count) { Warn (T 'A copy of the extension is loaded from another folder ({0}). Load the new folder with the guide: it replaces the old one.' $other[0].Folder) }
    try { Set-Clipboard -Value $page } catch {}
    $guide = ([Uri](Join-Path $Root 'host\guide.html')).AbsoluteUri + '?dir=' + [Uri]::EscapeDataString($ExtensionDirName)
    Start-Process -FilePath $browser.Path -ArgumentList @('--new-window', $guide)
    Start-Process -FilePath 'explorer.exe' -ArgumentList ('/select,"' + $extensionFolder + '"')
    Say (T 'Opened a guide in {0} and the Toolbelt folder in File Explorer.' $browser.Name)
    Say (T '{0} does not let any program load the extension by itself. The guide shows where to click, with pictures.' $browser.Name)
    Say (T 'The address {0} is already copied, ready to paste into a new tab.' $page)
    Say (T 'Waiting for the extension to show up... (Enter skips this wait)')
    $done = Wait-Extension $browser $before $target 1200
    if ($done) { Done (T 'Toolbelt {0} is active in {1} (profile {2}).' $done.Version $browser.Name $done.Profile) }
    else { Warn (T 'To finish later, follow the guide: {0}' $guide) }
}

# ---------- Main ----------
function Invoke-Main {
    try { $Host.UI.RawUI.WindowTitle = T 'Toolbelt - installer' } catch {}
    Write-Host ''
    Write-Host ('  ' + (T 'Toolbelt - installer')) -ForegroundColor Green
    $manifest = Join-Path $Origin 'extension\manifest.json'
    if (-not (Test-Path -LiteralPath $manifest) -or -not (Test-Path -LiteralPath (Join-Path $Origin 'host\bridge.py'))) {
        throw (T 'Package files are missing. Extract the whole .zip (right-click > Extract All) and run INSTALL.cmd from the extracted folder.')
    }
    if (-not [Environment]::Is64BitOperatingSystem) { throw (T 'Toolbelt needs 64-bit Windows.') }
    $version = (Get-Content -LiteralPath $manifest -Raw -Encoding UTF8 | ConvertFrom-Json).version
    Resolve-Target
    $samePlace = (Get-NormalPath $Origin) -eq (Get-NormalPath $Root)
    Write-Host ('  ' + (T 'Version {0}. Installs for your Windows user only, no administrator password.' $version))
    New-Item -ItemType Directory -Force -Path $Temp | Out-Null
    try {
        Step 1 (T 'Copying Toolbelt')
        if ($samePlace) { Done (T 'Using the installed folder: {0}' $Root) }
        else { Copy-Program; Done (T 'Copied to {0}' $Root) }
        Write-InstallConfig $version
        try { Start-Transcript -LiteralPath (Join-Path $Root 'install.log') -Force | Out-Null } catch {}
        # Files from the internet carry a mark of origin; without it Windows asks nothing when the tools start.
        Get-ChildItem -LiteralPath $Root -Recurse -File -ErrorAction SilentlyContinue | Unblock-File -ErrorAction SilentlyContinue

        Step 2 (T 'Preparing the tools')
        $python = Initialize-Python
        Initialize-YtDlp
        Initialize-FFmpeg
        Initialize-Deno

        Step 3 (T 'Connecting the extension to Windows')
        Register-Bridge $python
        if (-not $samePlace) { Remove-LeftoverFiles }
        Register-Uninstall $version

        Step 4 (T 'Last step in the browser')
        if ($NoBrowser) { Say (T 'Skipped.') } else { Complete-BrowserStep }
        Write-Host ''
        Write-Host ('  ' + (T 'Installation complete.')) -ForegroundColor Green
        Write-Host ('  ' + (T 'From now on, new versions arrive on their own (every 3 hours by default; change it in Manage apps).'))
        Write-Host ('  ' + (T 'To uninstall: Settings > Apps > Toolbelt, or UNINSTALL.cmd in {0}.' $Root))
    } finally {
        Remove-Item -LiteralPath $Temp -Recurse -Force -ErrorAction SilentlyContinue
    }
}

if ($MyInvocation.InvocationName -ne '.') {
    $code = 0
    try { Invoke-Main }
    catch {
        Write-Host ''
        Write-Host ('  ' + (T 'The installation could not finish.')) -ForegroundColor Red
        Write-Host "  $($_.Exception.Message)" -ForegroundColor Red
        Write-Host ('  ' + (T 'Run the installer again. If the error comes back, send the install.log file from the Toolbelt folder to whoever gave you the program.'))
        $code = 1
    }
    try { Stop-Transcript | Out-Null } catch {}
    Write-Host ''
    Read-Host ('  ' + (T 'Press Enter to close')) | Out-Null
    exit $code
}
