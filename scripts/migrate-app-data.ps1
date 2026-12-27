param(
    [string]$OldId = "com.tauri.dev",
    [string]$NewId = "com.moetechnologies.nova",
    [switch]$Apply,
    [switch]$Force,
    [string]$SourceRoot = "",
    [string]$DestRoot = ""
)

$ErrorActionPreference = "Stop"

if ([string]::IsNullOrWhiteSpace($OldId) -or [string]::IsNullOrWhiteSpace($NewId)) {
    throw "OldId and NewId must be non-empty."
}
if ($OldId -eq $NewId) {
    throw "OldId and NewId must differ ($OldId)."
}

# Refuse to run while Nova (app.exe, including pnpm tauri dev) is running.
$runningApp = @(Get-Process -Name "app" -ErrorAction SilentlyContinue)
if ($runningApp.Count -gt 0) {
    throw "Nova (app.exe, PID $($runningApp[0].Id)) is currently running. Close Nova and stop any 'pnpm tauri dev' server (Ctrl+C) before migrating app data."
}

$roamingSrcBase = if ($SourceRoot) { Join-Path $SourceRoot "Roaming" } else { $env:APPDATA }
$localSrcBase   = if ($SourceRoot) { Join-Path $SourceRoot "Local" } else { $env:LOCALAPPDATA }
$roamingDstBase = if ($DestRoot) { Join-Path $DestRoot "Roaming" } elseif ($SourceRoot) { Join-Path $SourceRoot "Roaming" } else { $env:APPDATA }
$localDstBase   = if ($DestRoot) { Join-Path $DestRoot "Local" } elseif ($SourceRoot) { Join-Path $SourceRoot "Local" } else { $env:LOCALAPPDATA }

$pairs = @(
    @{ Label = "AppData (Roaming)"; Src = (Join-Path $roamingSrcBase $OldId); Dst = (Join-Path $roamingDstBase $NewId) },
    @{ Label = "LocalAppData (WebView2 / Logs)"; Src = (Join-Path $localSrcBase $OldId); Dst = (Join-Path $localDstBase $NewId) }
)

function Get-FolderStats {
    param([string]$Path)
    $files = @(Get-ChildItem -LiteralPath $Path -Recurse -File -Force -ErrorAction SilentlyContinue)
    $bytes = ($files | Measure-Object -Property Length -Sum).Sum
    if ($null -eq $bytes) { $bytes = 0 }
    return @{ Count = $files.Count; Bytes = [int64]$bytes }
}

function Test-NonEmptyDir {
    param([string]$Path)
    if (-not (Test-Path -LiteralPath $Path -PathType Container)) { return $false }
    $items = @(Get-ChildItem -LiteralPath $Path -Force -ErrorAction SilentlyContinue | Select-Object -First 1)
    return $items.Count -gt 0
}

$mode = if ($Apply) { "APPLY" } else { "DRY-RUN" }
Write-Host "[$mode] Migrating Nova app data from '$OldId' to '$NewId' (copy only; old folders are preserved)."

$work = @()
foreach ($pair in $pairs) {
    $src = $pair.Src
    $dst = $pair.Dst
    if (-not (Test-Path -LiteralPath $src -PathType Container)) {
        Write-Host "[$($pair.Label)] Source not found, skipping: $src"
        continue
    }
    $stats = Get-FolderStats -Path $src
    Write-Host "[$($pair.Label)] Source: $src ($($stats.Count) files, $($stats.Bytes) bytes)"
    Write-Host "[$($pair.Label)] Dest:   $dst"

    if (Test-NonEmptyDir -Path $dst) {
        if (-not $Force) {
            throw "Destination already exists and is not empty: $dst. Re-run with -Force to copy only missing files without overwriting."
        }
        Write-Host "[$($pair.Label)] Destination is non-empty; -Force enabled (existing files will not be overwritten)."
    }

    $work += @{ Label = $pair.Label; Src = $src; Dst = $dst; Stats = $stats }
}

if ($work.Count -eq 0) {
    Write-Host "Nothing to migrate."
    exit 0
}

if (-not $Apply) {
    Write-Host ""
    Write-Host "Dry run complete. Re-run with -Apply to copy the folders above."
    exit 0
}

foreach ($item in $work) {
    New-Item -ItemType Directory -Force -Path $item.Dst | Out-Null
    $roboArgs = @($item.Src, $item.Dst, "/E", "/COPY:DAT", "/R:1", "/W:1", "/NFL", "/NDL")
    if ($Force -and (Test-NonEmptyDir -Path $item.Dst)) {
        $roboArgs += @("/XC", "/XN", "/XO")
    }
    & robocopy @roboArgs | Out-Null
    $rc = $LASTEXITCODE
    if ($rc -ge 8) {
        throw "robocopy failed for $($item.Label) with exit code $rc ($($item.Src) -> $($item.Dst))"
    }
    $dstStats = Get-FolderStats -Path $item.Dst
    Write-Host "[$($item.Label)] Copied (robocopy exit $rc). Destination now has $($dstStats.Count) files ($($dstStats.Bytes) bytes)."
}

Write-Host ""
Write-Host "Migration copy complete. Old folders were NOT deleted."
Write-Host "After starting the new build and verifying settings, Gemini key, and voice profile, you may delete the old folders manually:"
foreach ($item in $work) {
    Write-Host "  Remove-Item -Recurse -Force `"$($item.Src)`""
}
