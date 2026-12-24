# Speaker-ID Recording Protocol

## Consent

Ask each household member: "May Nova store local recordings of your voice on this computer for speaker-identification testing? The recordings stay on this computer, are not uploaded, and may be deleted at any time." Record consent before enrolling or testing anyone.

## Layout

Copy P1b recordings into:

```text
data/<speaker_id>/<condition>/*.wav
```

Use 16 kHz mono WAV files. `<speaker_id>` is `owner`, `other1`, `other2`, or `media`.

## Owner

- Enrollment: 20 seconds total, 3–4 mixed Burmese/English sentences, in two separate sessions on different days.
- Test: at least 40 Burmese, 40 English, 40 mixed, 30 short (<1.2 s voiced), 30 at about 6 ft, 30 with TV/video, and 30 while Nova is speaking.

## Other people

- Enroll at least two household speakers.
- Each person: at least 40 utterances across Burmese, English, mixed, and short speech.

## Media

- At least 30 clips of TV, YouTube, or podcast speech captured through room speakers, including Burmese and English.

Enrollment, development, and test utterances must come from separate recording sessions and must not share sentences or source recordings. Choose thresholds on dev and report test metrics only.
