# Offline Speaker-ID Spike

This tooling evaluates owner / household / TV speaker separation. It ships no model, runtime dependency, or recorded data.

## Windows

```powershell
py -m venv .venv
.venv\Scripts\Activate.ps1
python -m pip install -r scripts/spk-spike/requirements.txt
python scripts/spk-spike/fetch_models.py
python scripts/spk-spike/selftest.py
python scripts/spk-spike/run_spike.py --data scripts/spk-spike/data --manifest scripts/spk-spike/data/manifest.csv --results scripts/spk-spike/results
python scripts/spk-spike/mix_nova.py --owner scripts/spk-spike/data/owner --nova scripts/spk-spike/nova --models scripts/spk-spike/models --results scripts/spk-spike/results
```

## Linux

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r scripts/spk-spike/requirements.txt
python scripts/spk-spike/fetch_models.py
python scripts/spk-spike/selftest.py
python scripts/spk-spike/run_spike.py --data scripts/spk-spike/data --manifest scripts/spk-spike/data/manifest.csv --results scripts/spk-spike/results
python scripts/spk-spike/mix_nova.py --owner scripts/spk-spike/data/owner --nova scripts/spk-spike/nova --models scripts/spk-spike/models --results scripts/spk-spike/results
```

The owner must provide Burmese/English/mixed recordings. No public English dataset is used for the verdict.

Development recordings are grouped into date folders using UTC, not the computer's local time zone.
