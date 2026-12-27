# Builds the Vulkan (graphics card) whisper-cli and whisper-server from pinned public sources.
# No Vulkan SDK: the headers, the loader's import library and the shader compiler are built here.
# The finished programs are in <WorkDirectory>\whisper-build\bin.
[CmdletBinding()]
param([Parameter(Mandatory)][string]$WorkDirectory,
      [Parameter(Mandatory)][string]$WhisperSource,
      [string]$VisualStudio = 'C:\BuildTools')
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

# Keep in step with VULKAN_BUILD_PINS in stage-win-tools.mjs; a test compares them.
$pins = [ordered]@{
    'Vulkan-Headers' = @('https://github.com/KhronosGroup/Vulkan-Headers', 'b5c8f996196ba4aa6d8f97e52b5d3b6e70f7e4e2')
    'Vulkan-Loader'  = @('https://github.com/KhronosGroup/Vulkan-Loader', '32fcb949e253cbeb40cda7ea76122b492db579ae')
    'SPIRV-Headers'  = @('https://github.com/KhronosGroup/SPIRV-Headers', '04f10f650d514df88b76d25e83db360142c7b174')
    'shaderc'        = @('https://github.com/google/shaderc', 'd5f08ae5c5a9a45165578445cbd0f9adf0223448')
}

function Assert-Exit([string]$Label) { if ($LASTEXITCODE -ne 0) { throw "$Label failed with exit $LASTEXITCODE" } }
$cm = Join-Path $VisualStudio 'Common7\IDE\CommonExtensions\Microsoft\CMake\CMake\bin\cmake.exe'
$nj = Join-Path $VisualStudio 'Common7\IDE\CommonExtensions\Microsoft\CMake\Ninja\ninja.exe'
$vcvars = Join-Path $VisualStudio 'VC\Auxiliary\Build\vcvars64.bat'
foreach ($file in @($cm, $nj, $vcvars)) {
    if (-not (Test-Path -LiteralPath $file)) { throw "Visual Studio file missing: $file" }
}
function Invoke-CMake([string]$Arguments) {
    & cmd.exe /d /c ('call "' + $vcvars + '" >nul && "' + $cm + '" ' + $Arguments)
    Assert-Exit 'CMake'
}
function Invoke-Configure([string]$Source, [string]$Build, [string]$Options) {
    Invoke-CMake ('-S "' + $Source + '" -B "' + $Build + '" -G Ninja -DCMAKE_MAKE_PROGRAM="' + $nj +
        '" -DCMAKE_BUILD_TYPE=Release ' + $Options)
}

New-Item -ItemType Directory -Force -Path $WorkDirectory | Out-Null
$work = (Resolve-Path -LiteralPath $WorkDirectory).Path
$prefix = Join-Path $work 'prefix'
$sources = @{}
foreach ($name in $pins.Keys) {
    $url, $commit = $pins[$name]
    $source = Join-Path $work $name
    $sources[$name] = $source
    & git init -q $source; Assert-Exit "$name git init"
    & git -C $source fetch -q --depth 1 $url $commit; Assert-Exit "$name fetch"
    & git -C $source checkout -q --detach $commit; Assert-Exit "$name checkout"
    if ((& git -C $source rev-parse HEAD).Trim() -cne $commit) { throw "$name differs from its pinned commit" }
}

foreach ($name in @('Vulkan-Headers', 'SPIRV-Headers')) {
    $build = Join-Path $work "$name-build"
    Invoke-Configure $sources[$name] $build ('-DCMAKE_INSTALL_PREFIX="' + $prefix + '"')
    Invoke-CMake ('--install "' + $build + '"')
}

# Only the import library is used; the loader that runs is the one the graphics driver installed.
$loader = Join-Path $work 'loader-build'
Invoke-Configure $sources['Vulkan-Loader'] $loader ('-DVULKAN_HEADERS_INSTALL_DIR="' + $prefix + '" -DBUILD_TESTS=OFF')
Invoke-CMake ('--build "' + $loader + '" --parallel 4')
$library = Get-ChildItem -LiteralPath $loader -Recurse -File -Filter 'vulkan-1.lib' | Select-Object -First 1
if (-not $library) { throw 'vulkan-1.lib was not built' }

# shaderc's DEPS file, at the pinned commit, pins the sources it downloads.
Push-Location $sources['shaderc']
try { & python utils\git-sync-deps; Assert-Exit 'shaderc dependencies' } finally { Pop-Location }
$shaderc = Join-Path $work 'shaderc-build'
Invoke-Configure $sources['shaderc'] $shaderc '-DSHADERC_SKIP_TESTS=ON -DSHADERC_SKIP_EXAMPLES=ON -DSHADERC_SKIP_COPYRIGHT_CHECK=ON -DSPIRV_SKIP_TESTS=ON'
Invoke-CMake ('--build "' + $shaderc + '" --target glslc_exe --parallel 4')

$whisperBuild = Join-Path $work 'whisper-build'
Invoke-Configure $WhisperSource $whisperBuild ('-DBUILD_SHARED_LIBS=OFF -DGGML_VULKAN=ON -DWHISPER_BUILD_TESTS=OFF' +
    ' -DCMAKE_PREFIX_PATH="' + $prefix + '" -DVulkan_INCLUDE_DIR="' + (Join-Path $prefix 'include') +
    '" -DVulkan_LIBRARY="' + $library.FullName + '" -DVulkan_GLSLC_EXECUTABLE="' + (Join-Path $shaderc 'glslc\glslc.exe') + '"')
Invoke-CMake ('--build "' + $whisperBuild + '" --target whisper-cli whisper-server --parallel 4')
foreach ($name in @('whisper-cli.exe', 'whisper-server.exe')) {
    if (-not (Test-Path -LiteralPath (Join-Path $whisperBuild "bin\$name"))) { throw "$name was not built" }
}
Write-Host "Vulkan whisper tools built in $(Join-Path $whisperBuild 'bin')"
