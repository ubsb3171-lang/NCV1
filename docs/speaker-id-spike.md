# Speaker-ID Offline Spike

## Status

PENDING (needs owner recordings)

## Candidate models

| Model | Candidate | License/status |
|---|---|---|
| 3dspeaker CAM++ zh_en common advanced | 3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx | License unconfirmed; model card not read in this session |
| 3dspeaker CAM++ en voxceleb | 3dspeaker_speech_campplus_sv_en_voxceleb_16k.onnx | License unconfirmed; model card not read in this session |
| WeSpeaker en voxceleb CAM++ | wespeaker_en_voxceleb_CAM++.onnx | License unconfirmed; model card not read in this session |
| WeSpeaker en voxceleb ResNet34 | wespeaker_en_voxceleb_resnet34.onnx | License unconfirmed; verified only against live listing during fetch |

## What was measured already

The planned benchmark reports the separately measured CAM++ reference: 1 s 14 ms, 3 s 34 ms, 8 s 83 ms, RSS +59 MB after load and +94 MB peak on one 2.1 GHz Xeon thread.

## Still unmeasured

- Rust `ort`
- Windows CPU and 1-thread p95 latency
- fbank cost
- model load time
- accuracy on Burmese and Burmese/English code-switching

## Commands

See [README](../scripts/spk-spike/README.md).

## Decision

PENDING (needs owner recordings). No speaker-ID runtime code will be enabled until the protocol minimums are met.

## License/model-card URLs to inspect

- https://huggingface.co/csukuangfj/speaker-embedding-models
- https://huggingface.co/csukuangfj/speaker-embedding-models/tree/main
- https://huggingface.co/csukuangfj/speaker-embedding-models/resolve/main/3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx
- https://huggingface.co/csukuangfj/speaker-embedding-models/resolve/main/3dspeaker_speech_campplus_sv_en_voxceleb_16k.onnx
- https://huggingface.co/csukuangfj/speaker-embedding-models/resolve/main/wespeaker_en_voxceleb_CAM++.onnx
- sherpa-onnx release tag `speaker-recongition-models`: https://github.com/k2-fsa/sherpa-onnx/releases/tag/speaker-recongition-models

The P2 licence decisions remain **unconfirmed** until the owner reads the candidate model cards.
