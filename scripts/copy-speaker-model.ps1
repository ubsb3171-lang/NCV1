param(
    [string]$Source = "D:\Nicetry\scripts\spk-spike\models\3dspeaker_speech_campplus_sv_zh-cn_16k-common.onnx",
    [string]$Destination = (Join-Path $env:APPDATA "com.moetechnologies.nova\models\spk"),
    [switch]$Bundle
)

$ErrorActionPreference = "Stop"
if ($Bundle -and -not $PSBoundParameters.ContainsKey("Destination")) {
    $Destination = Join-Path (Split-Path -Parent $PSScriptRoot) "src-tauri\resources\models\spk"
}
$expected = "E6AF4D4C444F3DAB01D991BB9B7D5AF98EB979E329F6C8880A19D5553561ED25"

if (-not (Test-Path -LiteralPath $Source -PathType Leaf)) {
    throw "Model A source file not found: $Source"
}
$sourceHash = (Get-FileHash -Algorithm SHA256 -LiteralPath $Source).Hash
if ($sourceHash -ne $expected) {
    throw "Model A SHA-256 mismatch: expected $expected, got $sourceHash"
}

New-Item -ItemType Directory -Force -Path $Destination | Out-Null
Get-ChildItem -LiteralPath $Destination -Filter "*.onnx" -File |
    Remove-Item -Force
Copy-Item -LiteralPath $Source -Destination $Destination -Force

$copied = Join-Path $Destination (Split-Path -Leaf $Source)
$copiedHash = (Get-FileHash -Algorithm SHA256 -LiteralPath $copied).Hash
if ($copiedHash -ne $expected) {
    throw "Copied Model A SHA-256 mismatch: expected $expected, got $copiedHash"
}

$onnxCount = @(Get-ChildItem -LiteralPath $Destination -Filter "*.onnx" -File).Count
if ($onnxCount -ne 1) {
    throw "Expected exactly one .onnx file in $Destination; found $onnxCount"
}

Write-Host "OK: copied Model A to $copied"
Write-Host "SHA-256: $copiedHash"
