# Speaker-ID Recording Protocol

## Consent

Ask each household member: "May Nova store local recordings of your voice on this computer for speaker-identification testing? The recordings stay on this computer, are not uploaded, and may be deleted at any time." Record consent before enrolling or testing anyone.

## Layout

Copy P1b recordings into separate enrollment, development, and test trees:

```text
data/<split>/<speaker_id>/<condition>/*.wav
```

Use 16 kHz mono WAV files. `<split>` is `enroll`, `dev`, or `test`; `<speaker_id>` is any stable,
non-empty identifier. Keep sessions, sentences, and source recordings disjoint between splits.

Create `data/manifest.csv` with one row per WAV and this header:

```csv
path,split,speaker,condition,voiced_seconds
dev/owner/burmese/clip-001.wav,dev,owner,burmese,2.4
```

`path` is relative to `data/`; `voiced_seconds` is the annotated voiced duration, not total file
duration. An optional `role` column accepts `owner`, `other`, or `media`; if omitted, legacy IDs
`owner` and `media` are inferred and all other IDs are treated as household speakers. Custom owner
IDs must have the `owner` role, and there must be exactly one owner identity.

Conditions are `burmese`, `english`, `mixed`, `short`, `6ft`, `nova`, and `tv` for owner trials.
The runner builds the enrollment centroid from `enroll`, selects the decision threshold using `dev`
scores, and calculates acceptance metrics from `test` only. Owner test trials shorter than the
configured 1.5-second minimum are excluded from overall FRR; `short` trials are separately reported
and must be under 1.2 voiced seconds. `nova` overlap is report-only and does not affect owner FRR,
acceptance criteria, or verdict.

Use `make_manifest.py` to generate the manifest from this directory layout and adjacent recorder
sidecars. It reads `voicedMs` from each sidecar and fails instead of substituting total clip length.

## Owner

- Enrollment: 20 seconds total, 3–4 mixed Burmese/English sentences, in two separate sessions on different days.
- Test: at least 40 Burmese, 40 English, 40 mixed, 30 short (<1.2 s voiced), 30 at about 6 ft, 30 with TV/video, and 30 while Nova is speaking. Nova-overlap results are report-only.

## Other people

- Enroll at least two household speakers.
- Each person: at least 40 utterances across Burmese, English, mixed, and short speech.

## Media

- At least 30 clips of TV, YouTube, or podcast speech captured through room speakers, including Burmese and English.

Enrollment, development, and test utterances must come from separate recording sessions and must not share sentences or source recordings. Choose thresholds on dev and report test metrics only.
