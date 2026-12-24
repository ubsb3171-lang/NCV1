# P0 Windows Voice Verification Checklist

| Scenario | How to trigger | Expected result | Where to look | Result |
|---|---|---|---|---|
| Barge-in ducking is gentle | Start Nova speaking, interrupt or trigger barge-in immediately | Nova remains clearly audible; TTS level ducks to `DUCK_VOLUME = 0.85` (roughly -1.4 dB), with no severe drop or mute | Nova call UI, speakers/headphones | |
| Cough or fan burst is not a speech turn | Hold a phone to the microphone or run a nearby fan/cough while the call is listening | No `<snort>` or `[noise]` user turn is created; `nonspeech_dropped` counter increments | Call UI transcript/debug logs, console counters | |
| Overheard text is never read back | Trigger an overheard/interruption event while Nova is listening | The block is injected into context without any `[overheard …]` tag; Nova's speech does not read the tag aloud | Transcript and Nova spoken response | |
| Direct-audio mode falls back locally | Enter direct-audio mode and speak; verify instruction text is not added to the bubble | The user bubble contains only speech content, with no instruction text; local STT fallback remains usable | Direct-audio call UI and user bubble | |
| Microphone device changes mid-call | Open system/settings while a call is active and switch the selected microphone device | Input immediately follows the new device; `mic_device_switched` is logged | Console/voice diagnostics and audible input behavior | |
| Unplugging the microphone mid-call | Unplug or disable the active mic during an active call | Call enters an error state instead of showing fake listening; TTS stops | Call status and speaker output | |
| Answer stream stalls for 15 seconds | Provide/cause an answer stream that sends no first token for 15 seconds | Call shows an error and the empty assistant bubble disappears | Call UI, assistant bubble, status area | |
| No duplicate send/answer | Speak twice in a row, then interrupt Nova mid-answer | Each utterance sends once and produces one answer; no duplicate user or assistant turns | Transcript and call counters | |
| Nova tail echo is not transcribed | Let Nova speak a long sentence, then speak immediately as she finishes | Nova's tail during the echo window is not transcribed; echo window scales with sentence length | Transcript and TTS/VAD debug logs | |
| Status labels track activity | Walk through each scenario above and watch every status transition | Labels change correctly among listening, transcribing, classifying, thinking, and speaking | Call status label | |

## Commit trace

- This checklist traces the manual scenarios to the fixes in commits `49a4416` and `6e8ee30`.
- Do not tick or annotate the result column until Windows testing is complete.
