param(
    [Parameter(Mandatory = $true)]
    [string]$OutputDirectory,

    [Parameter(Mandatory = $true)]
    [string]$FfmpegPath
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech

$ffmpeg = [IO.Path]::GetFullPath($FfmpegPath)
$ffprobe = Join-Path (Split-Path -Parent $ffmpeg) 'ffprobe.exe'
if (-not (Test-Path -LiteralPath $ffmpeg -PathType Leaf)) {
    throw "Staged FFmpeg is missing: $ffmpeg"
}
if (-not (Test-Path -LiteralPath $ffprobe -PathType Leaf)) {
    throw "Staged ffprobe is missing: $ffprobe"
}

$voices = New-Object System.Speech.Synthesis.SpeechSynthesizer
$voiceCandidates = @($voices.GetInstalledVoices() |
    Where-Object { $_.Enabled -and $_.VoiceInfo.Culture.Name -eq 'en-US' } |
    ForEach-Object { $_.VoiceInfo.Name })
$preferredVoices = @('Microsoft David Desktop', 'Microsoft Zira Desktop', 'Microsoft David', 'Microsoft Zira')
$voiceCandidates = @(($preferredVoices | Where-Object { $voiceCandidates -contains $_ }) +
    ($voiceCandidates | Where-Object { $_ -notin $preferredVoices }) | Select-Object -Unique)
$selectedVoices = @()
foreach ($voiceName in $voiceCandidates) {
    try {
        $voices.SelectVoice($voiceName)
        $selectedVoices += $voiceName
    } catch {
        # Some installed voice registrations cannot be selected by the current synthesizer.
    }
}
if ($selectedVoices.Count -eq 0) {
    $voices.Dispose()
    throw 'A built-in en-US Windows speech voice is required to create the synthetic benchmark clip.'
}
if ($selectedVoices.Count -eq 1) {
    $selectedVoices += $selectedVoices[0]
}

$stage = [IO.Path]::GetFullPath($OutputDirectory)
$temp = Join-Path ([IO.Path]::GetTempPath()) "scrb-benchmark-$([guid]::NewGuid().ToString('N'))"
New-Item -ItemType Directory -Path $stage -Force | Out-Null
New-Item -ItemType Directory -Path $temp -ErrorAction Stop | Out-Null
$sourceWave = Join-Path $temp 'synthetic-source.wav'
$clip = Join-Path $stage 'clip.wav'
$sourceNote = Join-Path $stage 'SOURCE.txt'
$format = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo -ArgumentList @(
    24000,
    [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen,
    [System.Speech.AudioFormat.AudioChannel]::Mono
)

$utterances = @(
    'Before the recording begins, check the microphone and speak at a natural pace. The room is ready for the next meeting, and the sound remains clear and steady.',
    'Pause briefly between topics, then continue with the schedule and the main discussion. Each participant can speak in turn while the recorder captures the conversation.'
)

try {
    $voices.Rate = -1
    $voices.SetOutputToWaveFile($sourceWave, $format)
    for ($round = 0; $round -lt 3; $round++) {
        for ($index = 0; $index -lt $utterances.Count; $index++) {
            $voices.SelectVoice($selectedVoices[$index % $selectedVoices.Count])
            $voices.Speak($utterances[$index])
        }
    }
    $voices.SetOutputToNull()

    if (-not (Test-Path -LiteralPath $sourceWave -PathType Leaf)) {
        throw 'Windows speech synthesis did not produce the temporary source WAV.'
    }
    $ffmpegArgs = @(
        '-y', '-hide_banner', '-loglevel', 'error', '-nostdin',
        '-i', $sourceWave,
        '-t', '30', '-map', '0:a:0', '-vn', '-map_metadata', '-1',
        '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', '-f', 'wav', $clip
    )
    & $ffmpeg @ffmpegArgs
    if ($LASTEXITCODE -ne 0) {
        throw "FFmpeg could not stage the synthetic benchmark clip (exit $LASTEXITCODE)."
    }

    $durationText = (& $ffprobe -v error -show_entries format=duration -of default=noprint_wrappers=1:nokey=1 $clip).Trim()
    if ($LASTEXITCODE -ne 0) { throw 'ffprobe could not read the staged benchmark clip.' }
    $duration = [double]::Parse($durationText, [Globalization.CultureInfo]::InvariantCulture)
    if ($duration -lt 29.9 -or $duration -gt 30.1) {
        throw "The staged benchmark clip must be 30 seconds; ffprobe reported $duration seconds."
    }

    $bytes = [IO.File]::ReadAllBytes($clip)
    if ($bytes.Length -lt 44 -or
        [Text.Encoding]::ASCII.GetString($bytes, 0, 4) -ne 'RIFF' -or
        [Text.Encoding]::ASCII.GetString($bytes, 8, 4) -ne 'WAVE') {
        throw 'The staged benchmark clip is not a valid WAV file.'
    }
    [IO.File]::WriteAllText(
        $sourceNote,
        "Synthetic benchmark audio generated locally at packaging time with built-in Windows speech voices.`r`n" +
            "Format: 30 seconds, mono, 16 kHz, signed 16-bit PCM.`r`n" +
            "No external recording or transcript is included.`r`n"
    )
    Write-Host "Staged synthetic benchmark clip: $clip ($duration seconds)"
} finally {
    $voices.Dispose()
    if (Test-Path -LiteralPath $temp -PathType Container) {
        Remove-Item -LiteralPath $temp -Recurse -Force
    }
}
