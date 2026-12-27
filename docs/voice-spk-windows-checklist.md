# Voice Speaker ID Windows checklist

This checklist is for shadow-mode validation only. Speaker labels are not sent to Gemini and
must not be used in answers until the owner gives a separate GO.

## 1. Install Model A locally

Model A is bundled in release installers via `resources/models/spk/`, so no manual copy is needed after installing or migrating the app identifier. To override it locally in app data, copy the exact local file to:

`%APPDATA%\com.moetechnologies.nova\models\spk\`

The directory must contain only this `.onnx` file:

`3dspeaker_speech_campplus_sv_zh-cn_16k-common.onnx`

Expected SHA-256:

`e6af4d4c444f3dab01d991bb9b7d5af98eb979e329f6c8880a19d5553561ed25`

Run from the repository root:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\copy-speaker-model.ps1
```

The script verifies the source and destination hash and removes other `.onnx` files from that
directory. It never copies audio or adds a model to Git.

## 2. Verify app status

1. Open Settings → Phone → Speaker ID.
2. Confirm the toggle defaults to Off.
3. Confirm Model status says `installed`.
4. Confirm the displayed SHA-256 matches the value above.
5. Confirm `Delete my voice` is available only after enrollment.

## 3. Enroll the owner

1. Turn Speaker ID On.
2. Enter the owner name.
3. Read 3–4 mixed Burmese/English sentences, one take per sentence.
4. Use at least 15 seconds of voiced audio.
5. Confirm the app trims leading/trailing silence and stops before 20 seconds of total audio.
6. If a take is rejected, read the reason, retry the last take, and enroll again.
7. Confirm the UI says the profile stays on this computer.

Do not record or commit the owner's audio.

## 4. Shadow-mode call check

1. Start a call with Speaker ID On.
2. Speak normal turns, Classic barge-in, and Smart barge-in.
3. Confirm the answer is unchanged by speaker classification.
4. Confirm classification errors appear as `Unknown`.
5. End the call and confirm temporary other-speaker profiles are cleared.
6. Hang up and confirm the model is unloaded.

## 5. Recorder join check

Use the development recorder's `events-*.jsonl` and matching utterance JSON sidecar.

1. Match the `utteranceId` in both files.
2. Confirm the event contains `label`, `id`, `ownerSimilarity`, `bestOtherSimilarity`,
   `unknownReason`, and `latencyMs`.
3. Confirm the sidecar contains the same fields.
4. Confirm no audio, embedding, owner name, or transcript text is in the event.
5. Confirm no speaker label is sent to Gemini.

## 6. Stop condition

Do not use labels in answers until the owner gives a separate GO after real use.
