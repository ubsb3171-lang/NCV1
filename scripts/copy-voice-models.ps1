# Copies the Burmese STT/TTS model files into src-tauri/resources/models (git-ignored).
# Run once from the project root:  powershell -ExecutionPolicy Bypass -File scripts\copy-voice-models.ps1
param(
    [string]$SttModels = "D:\Moe Technologies Models\STT",
    [string]$TtsData = "D:\dev\moe-tts\data"
)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$sttOut = Join-Path $root "src-tauri\resources\models\stt"
$ttsOut = Join-Path $root "src-tauri\resources\models\tts"

$jobs = @()
foreach ($name in @("model_int8.onnx", "vocab.json", "cmvn.json", "mel_fb.npy")) {
    $jobs += , @((Join-Path $SttModels $name), (Join-Path $sttOut $name))
}
foreach ($name in @("B_e20.onnx", "B_e20.onnx.json", "burmese_real_id_map_v5.json", "G2P.fst", "ipa_phoneme.syms",
        "en_g2p_checkpoint20.npz", "cmudict.dict", "CMUDICT_LICENSE", "NOTICE.txt", "APACHE-2.0.txt")) {
    $jobs += , @((Join-Path $TtsData $name), (Join-Path $ttsOut $name))
}

$missing = @($jobs | Where-Object { -not (Test-Path -LiteralPath $_[0] -PathType Leaf) } | ForEach-Object { $_[0] })
if ($missing.Count -gt 0) {
    Write-Host "Missing files (nothing copied):" -ForegroundColor Red
    $missing | ForEach-Object { Write-Host "  $_" }
    Write-Host "Pass the right folders with -SttModels and -TtsData." -ForegroundColor Yellow
    exit 1
}
New-Item -ItemType Directory -Force -Path $sttOut, $ttsOut | Out-Null
foreach ($job in $jobs) { Copy-Item -LiteralPath $job[0] -Destination $job[1] -Force }

$tts = Get-Item -LiteralPath (Join-Path $ttsOut "B_e20.onnx")
Write-Host ("OK: copied {0} files. B_e20.onnx = {1:N1} MB" -f $jobs.Count, ($tts.Length / 1e6)) -ForegroundColor Green
if ($tts.Length -lt 70e6) { Write-Host "WARNING: expected the fp32 model of about 79 MB." -ForegroundColor Yellow }
