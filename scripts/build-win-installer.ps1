# One command that builds a new Scribe installer from the latest main on this Windows PC.
# It builds and checks only: it never installs, launches or uploads anything.
#
#   scripts\build-win-installer.cmd              update to the latest main and build
#   scripts\build-win-installer.cmd -CheckOnly   check this PC's setup and build nothing
#
# The first run writes a settings file that lists where this PC keeps the prebuilt tools
# (whisper.cpp, sherpa-onnx, FFmpeg). Fill it in once; later runs need nothing else.
# Run it in a normal (not administrator) window. Windows PowerShell 5.1 is enough.
[CmdletBinding()]
param(
    [string]$ToolsFile = (Join-Path $env:USERPROFILE 'scrb-win-build-tools.json'),
    [string]$OutputRoot = (Join-Path $env:USERPROFILE 'Scribe installers'),
    [switch]$CheckOnly
)

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot

function Write-Step([string]$text) { Write-Host ''; Write-Host "==> $text" -ForegroundColor Cyan }
function Assert-Exit([string]$what) {
    if ($LASTEXITCODE -ne 0) { throw "$what failed (exit code $LASTEXITCODE)" }
}
function Get-Sha([string]$file) {
    (Get-FileHash -Algorithm SHA256 -LiteralPath $file).Hash.ToLowerInvariant()
}

# Each entry: settings key, what it is, and the stage-win-tools.mjs option it feeds.
$toolSettings = [ordered]@{
    whisperBin    = 'Folder with whisper-cli.exe, whisper-server.exe and whisper-vad-speech-segments.exe (--whisper-bin)'
    whisperSource = 'The whisper.cpp git checkout those tools were built from (--whisper-source)'
    sherpaBin     = 'Folder with scrb-sherpa.exe (--sherpa-bin)'
    sherpaLib     = 'Folder with the sherpa-onnx DLLs (--sherpa-lib)'
    sherpaArchive = 'The sherpa-onnx release archive file (--sherpa-archive)'
    ffmpegBin     = 'Folder with ffmpeg.exe and ffprobe.exe (--ffmpeg-bin)'
    nodeDir       = 'Folder with node.exe for the Node version in .nvmrc (put on PATH for this run)'
    pythonDir     = 'Folder with the python.exe that has meson installed, e.g. the Meson virtual environment Scripts folder (put on PATH for this run)'
}

# --- 1. Settings file ------------------------------------------------------------------------
Write-Step "Reading tool locations from $ToolsFile"
if (-not (Test-Path -LiteralPath $ToolsFile -PathType Leaf)) {
    $template = [ordered]@{ help = $toolSettings }
    foreach ($key in $toolSettings.Keys) { $template[$key] = '' }
    $template['runtimeDirs'] = @()
    $template | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $ToolsFile -Encoding UTF8
    Write-Host "Created $ToolsFile."
    Write-Host 'Fill in each empty path (the "help" part says what each one is), then run this again.'
    Write-Host 'runtimeDirs can stay empty: the Visual C++ runtime folders are then found automatically.'
    exit 1
}
$settings = Get-Content -LiteralPath $ToolsFile -Raw | ConvertFrom-Json
$paths = @{}
$missing = @()
foreach ($key in $toolSettings.Keys) {
    $value = ''
    if ($settings.PSObject.Properties.Name -contains $key) { $value = [string]$settings.$key }
    if ([string]::IsNullOrWhiteSpace($value) -or -not (Test-Path -LiteralPath $value)) {
        $missing += "  $key = '$value' : $($toolSettings[$key])"
    } else {
        $paths[$key] = [IO.Path]::GetFullPath($value)
    }
}
if ($missing.Count -gt 0) {
    throw ("These settings in $ToolsFile are empty or point to nothing:`n" + ($missing -join "`n"))
}
$env:Path = "$($paths.nodeDir);$($paths.pythonDir);$env:Path"

# --- 2. This PC's build tools ----------------------------------------------------------------
Write-Step 'Checking Node, meson and Visual C++ Build Tools'
$wantNode = 'v' + (Get-Content -LiteralPath (Join-Path $repo '.nvmrc') -Raw).Trim()
$nodeVersion = (& node --version).Trim()
Assert-Exit 'node --version'
if ($nodeVersion -ne $wantNode) {
    throw "Node $wantNode is required (from .nvmrc), but nodeDir gives $nodeVersion"
}
& python -m mesonbuild.mesonmain --version | Out-Null
Assert-Exit 'meson check (python -m mesonbuild.mesonmain --version)'
$vcvars = $env:SCRB_VCVARS64
if (-not $vcvars) { $vcvars = 'C:\BuildTools\VC\Auxiliary\Build\vcvars64.bat' }
if (-not (Test-Path -LiteralPath $vcvars -PathType Leaf)) {
    throw "Visual C++ x64 environment is missing: $vcvars (set SCRB_VCVARS64 if it lives elsewhere)"
}
$buildTools = (Get-Item -LiteralPath $vcvars).Directory.Parent.Parent.Parent.FullName
$dumpbin = Get-ChildItem -Path (Join-Path $buildTools 'VC\Tools\MSVC') -Recurse -File -Filter 'dumpbin.exe' |
    Where-Object { $_.FullName -match '\\Hostx64\\x64\\' } |
    Sort-Object FullName -Descending | Select-Object -First 1
if (-not $dumpbin) { throw "x64 dumpbin.exe was not found under $buildTools" }
$runtimeDirs = @()
if ($settings.PSObject.Properties.Name -contains 'runtimeDirs' -and $settings.runtimeDirs) {
    $runtimeDirs = @($settings.runtimeDirs | ForEach-Object { [IO.Path]::GetFullPath([string]$_) })
} else {
    foreach ($name in @('msvcp140.dll', 'msvcp140_1.dll', 'vcomp140.dll', 'vcruntime140.dll', 'vcruntime140_1.dll')) {
        $dll = Get-ChildItem -Path (Join-Path $buildTools 'VC\Redist\MSVC') -Recurse -File -Filter $name |
            Where-Object { $_.FullName -match '\\x64\\' } |
            Sort-Object FullName -Descending | Select-Object -First 1
        if (-not $dll) { throw "Visual C++ runtime file $name was not found under $buildTools" }
        if ($runtimeDirs -notcontains $dll.Directory.FullName) { $runtimeDirs += $dll.Directory.FullName }
    }
}
foreach ($directory in $runtimeDirs) {
    if (-not (Test-Path -LiteralPath $directory -PathType Container)) { throw "runtimeDirs entry is missing: $directory" }
}

# --- 3. Source: the latest main, with nothing local mixed in ---------------------------------
Write-Step 'Checking the scrb folder'
$branch = (& git -C $repo rev-parse --abbrev-ref HEAD).Trim()
Assert-Exit 'git rev-parse'
if ($branch -ne 'main') {
    throw "The scrb folder is on branch '$branch'. Switch to main first (git switch main)."
}
# Untracked files count too: packaging could pick one up while the record names main's commit.
# Build output is listed in .gitignore, so it does not show here.
$changes = & git -C $repo status --porcelain --untracked-files=all
Assert-Exit 'git status'
if ($changes) {
    throw "The scrb folder has changes or untracked files, so the build might not match main. Commit, move or delete these first:`n$($changes -join "`n")"
}
if ($CheckOnly) {
    Write-Host ''
    Write-Host 'Setup check passed. Nothing was built. Run again without -CheckOnly to build.'
    exit 0
}

Write-Step 'Updating to the latest main'
& git -C $repo fetch origin main
Assert-Exit 'git fetch'
& git -C $repo merge --ff-only origin/main
Assert-Exit 'git merge --ff-only origin/main'
$commit = (& git -C $repo rev-parse --verify HEAD).Trim()
Assert-Exit 'git rev-parse HEAD'
$remote = (& git -C $repo rev-parse --verify origin/main).Trim()
if ($commit -ne $remote) { throw "HEAD $commit does not match origin/main $remote" }
Write-Host "Building $commit"

# --- 4. Build ---------------------------------------------------------------------------------
Write-Step 'Installing packages (npm ci)'
Push-Location $repo
try { & npm ci; Assert-Exit 'npm ci' } finally { Pop-Location }

Write-Step 'Building the capture helper (scrb-capture.exe)'
& (Join-Path $repo 'native\windows-capture\scripts\fetch-opus.ps1')
& (Join-Path $repo 'native\windows-capture\build.cmd')
Assert-Exit 'native\windows-capture\build.cmd'

Write-Step 'Building the echo filter (scrb-apm-filter.exe)'
& (Join-Path $repo 'native\apm-filter\build.cmd')
Assert-Exit 'native\apm-filter\build.cmd'

Write-Step 'Building the graphics-card (Vulkan) speech tools; the first run takes several minutes'
# A short path: the shader compiler's source tree is too deep for a folder inside the repo.
$vulkanWork = Join-Path $env:TEMP 'scrb-vk'
& (Join-Path $repo 'scripts\build-win-vulkan-whisper.ps1') -WorkDirectory $vulkanWork `
    -WhisperSource $paths.whisperSource -VisualStudio $buildTools

Write-Step 'Staging the runtime tools'
$stage = Join-Path $repo 'apps\desktop\build\win-stage\bin'
if (Test-Path -LiteralPath $stage) {
    if (((Get-Item -LiteralPath $stage -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
        throw "Refusing to clear a linked staging folder: $stage"
    }
    Remove-Item -LiteralPath $stage -Recurse -Force
}
$stageArgs = @(
    (Join-Path $repo 'scripts\stage-win-tools.mjs'),
    '--repo', $repo,
    '--out', $stage,
    '--whisper-bin', $paths.whisperBin,
    '--whisper-source', $paths.whisperSource,
    '--whisper-gpu-bin', (Join-Path $vulkanWork 'whisper-build\bin'),
    '--sherpa-bin', $paths.sherpaBin,
    '--sherpa-lib', $paths.sherpaLib,
    '--sherpa-archive', $paths.sherpaArchive,
    '--ffmpeg-bin', $paths.ffmpegBin,
    '--dumpbin', $dumpbin.FullName,
    '--capture-bin', (Join-Path $repo 'native\windows-capture\build\bin\scrb-capture.exe'),
    '--apm-filter-bin', (Join-Path $repo 'native\apm-filter\build\scrb-apm-filter.exe')
)
foreach ($directory in $runtimeDirs) { $stageArgs += @('--runtime-dir', $directory) }
& node @stageArgs
Assert-Exit 'stage-win-tools.mjs'

Write-Step 'Building and checking the app (package-win.ps1 -Slice 4)'
Push-Location $repo
try { & (Join-Path $repo 'scripts\package-win.ps1') -Slice 4 } finally { Pop-Location }
$unpacked = Join-Path $repo 'apps\desktop\release\win-unpacked'

Write-Step 'Building the installer (package-win-installer.ps1 -Slice 4)'
$appDir = Join-Path $repo 'apps\desktop'
$before = @(Get-ChildItem -LiteralPath $appDir -Directory -Filter 'release-installer-build-*' | ForEach-Object { $_.FullName })
& (Join-Path $repo 'scripts\package-win-installer.ps1') -Slice 4 -StagingDirectory $stage -PrepackagedDirectory $unpacked
$built = @(Get-ChildItem -LiteralPath $appDir -Directory -Filter 'release-installer-build-*' |
    Where-Object { $before -notcontains $_.FullName })
if ($built.Count -ne 1) { throw "Expected one new installer output folder, found $($built.Count)" }
$version = (Get-Content -LiteralPath (Join-Path $appDir 'package.json') -Raw | ConvertFrom-Json).version
$installer = Join-Path $built[0].FullName "Scribe Setup $version.exe"
$manifest = Join-Path $built[0].FullName 'scribe-installer-candidate.json'
$app = Join-Path $unpacked 'Scribe.exe'
$provenance = Join-Path $stage 'PROVENANCE.json'
$audit = Join-Path $stage 'DEPENDENCY-AUDIT.json'

Write-Step 'Checking the installer against its source'
& node (Join-Path $repo 'scripts\win-installer-candidate-manifest.mjs') verify `
    --installer $installer --application $app --provenance $provenance --audit $audit `
    --commit $commit --manifest $manifest
Assert-Exit 'installer candidate manifest check'

# --- 5. Hand-over folder outside the repo -----------------------------------------------------
Write-Step 'Copying the installer and its evidence'
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$dest = Join-Path $OutputRoot "Scribe-$version-$($commit.Substring(0, 8))-$stamp"
if (Test-Path -LiteralPath $dest) { throw "Refusing to reuse an existing folder: $dest" }
New-Item -ItemType Directory -Path $dest | Out-Null
foreach ($file in @($installer, $manifest, $provenance, $audit)) {
    $copy = Join-Path $dest (Split-Path -Leaf $file)
    Copy-Item -LiteralPath $file -Destination $copy
    if ((Get-Sha $copy) -ne (Get-Sha $file)) { throw "Copy check failed for $copy" }
}
$record = [ordered]@{
    sourceCommit           = $commit
    appVersion             = $version
    node                   = $nodeVersion
    buildComputer          = $env:COMPUTERNAME
    builtAt                = (Get-Date).ToUniversalTime().ToString('o')
    installer              = Split-Path -Leaf $installer
    installerBytes         = (Get-Item -LiteralPath $installer).Length
    installerSha256        = Get-Sha $installer
    scribeExeSha256        = Get-Sha $app
    candidateManifestSha256 = Get-Sha $manifest
    provenanceSha256       = Get-Sha $provenance
    dependencyAuditSha256  = Get-Sha $audit
    stagedExecutables      = @(Get-ChildItem -LiteralPath $stage -File -Filter '*.exe').Count
}
$record | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $dest 'build-record.json') -Encoding UTF8

# Last step: remove this run's own installer output inside the repo (the copies above are checked).
Remove-Item -LiteralPath $built[0].FullName -Recurse -Force

Write-Host ''
Write-Host 'Done. Nothing was installed.' -ForegroundColor Green
Write-Host "Folder:    $dest"
Write-Host "Installer: $($record.installer)"
Write-Host "SHA-256:   $($record.installerSha256)"
Write-Host 'Copy the whole folder to the PC you install on, and check the SHA-256 there before installing.'
