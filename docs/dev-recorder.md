# Development voice recorder

The local development recorder is opt-in and defaults Off. It writes under the app's local
`dev-recordings` data directory; it does not upload recordings.

Each `utt-*.wav` has a JSON sidecar. The `route` field records the actual processing decision:

- `processed`: STT/answer processing was attempted.
- `smart_barge`: audio was routed to the smart barge-in shadow capture.
- `dropped_not_listening`: the utterance ended while the call was in another phase.
- `echo_suppressed`, `too_short`, or `non_speech_marker`: STT identified why it was not treated as
  a user turn.
- `other`: processing could not produce a normal route; inspect `dropReason`.

WAVs with a route other than `processed` are expected. To analyze accepted user speech only, keep
utterances whose matching JSON sidecar has `"route": "processed"`.

At call end, `call-*.json` contains the aggregated floor timeline and counters.
`events-*.jsonl` contains compact monotonic-time events with no audio or transcript text. Event
batches are flushed every five seconds while recording is enabled and again at call end.

To reconstruct a local event timeline, pass the directory containing a matching call and event
file plus the shared stem:

```powershell
python scripts/replay/replay_flight_recorder.py --recording-dir "C:\path\to\recording-day" --stem call-stem
```

The replay validates event ordering and summarizes phase transitions; it does not play audio or
rerun VAD. Acoustic replay still requires a local WAV and a supported Windows audio environment.
