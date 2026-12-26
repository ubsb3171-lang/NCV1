# Offline Speaker-ID Spike

This tooling evaluates owner / household / TV speaker separation. It ships no model, runtime dependency, or recorded data.

## Windows

```powershell
py -m venv .venv
.venv\Scripts\Activate.ps1
python -m pip install -r scripts/spk-spike/requirements.txt
python scripts/spk-spike/fetch_models.py
python scripts/spk-spike/selftest.py
python scripts/spk-spike/make_manifest.py --data scripts/spk-spike/data --owner-id owner --media-id media
python scripts/spk-spike/run_spike.py --data scripts/spk-spike/data --manifest scripts/spk-spike/data/manifest.csv --results scripts/spk-spike/results
python scripts/spk-spike/mix_nova.py --owner scripts/spk-spike/data/owner --nova scripts/spk-spike/nova --models scripts/spk-spike/models --results scripts/spk-spike/results
python scripts/replay/replay_flight_recorder.py --recording-dir "C:\path\to\recording-day" --stem call-stem
```

## Linux

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r scripts/spk-spike/requirements.txt
python scripts/spk-spike/fetch_models.py
python scripts/spk-spike/selftest.py
python scripts/spk-spike/make_manifest.py --data scripts/spk-spike/data --owner-id owner --media-id media
python scripts/spk-spike/run_spike.py --data scripts/spk-spike/data --manifest scripts/spk-spike/data/manifest.csv --results scripts/spk-spike/results
python scripts/spk-spike/mix_nova.py --owner scripts/spk-spike/data/owner --nova scripts/spk-spike/nova --models scripts/spk-spike/models --results scripts/spk-spike/results
python scripts/replay/replay_flight_recorder.py --recording-dir /path/to/recording-day --stem call-stem
```

The owner must provide Burmese/English/mixed recordings. No public English dataset is used for the verdict.

`remotezip` (listed in `scripts/spk-spike/requirements.txt`) is a **dev-only** requirement used solely by `fetch_slr80_subset.py` when downloading the SLR80 subset; unit tests (`test_bench_burmese.py`) and `bench_burmese.py --help` do not require it at import time.

Development recordings are grouped into date folders using UTC, not the computer's local time zone.

## Manifest and roles

Store WAVs as `data/<split>/<speaker_id>/<condition>/<clip>.wav`; the adjacent `.json` recorder
sidecar must contain a numeric `voicedMs` value (or `levels.voicedMs`). Generate the CSV from this
layout with `make_manifest.py`. Use `--owner-id` and repeat `--media-id` for custom speaker IDs.
The generator labels all remaining speaker IDs as `other`. A hand-written manifest may omit the
optional `role` column; legacy IDs `owner` and `media` are inferred, and all other IDs default to
`other`. When a custom ID is used for the owner or media, provide its role explicitly.

Nova-overlap trials are reported separately for context and do not affect the acceptance verdict or
owner FRR. Do not mix them into the owner-only speech decision metrics.
