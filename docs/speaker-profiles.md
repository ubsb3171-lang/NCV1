# Speaker model decision

## Stage 1 decision

**No model selected; Stage 2 is blocked by the license gate.** None of the
candidate artifacts has sufficiently clear, model-specific permission for
commercial redistribution of the weights together with the training-data
terms. No model file is installed or committed.

The review is limited to the five candidates named in the request. A model
card's code or repository license is not treated as proof that the weights and
training data may be redistributed in a closed-source installer.

## Feature compatibility claim

Claim: `moe-stt/src/features.rs` is not a Kaldi-compatible speaker fbank.
**CONFIRMED.** In
[`features.rs`](../src-tauri/crates/moe-stt/src/features.rs), the extractor
uses a 400-point FFT, 160-sample hop and 80 mel bins; applies a periodic Hann
window; reflect-pads the waveform; computes power-spectrum log-mel values with
a `1e-5` floor; then applies loaded mean/std CMVN. It does not apply waveform
dither, pre-emphasis or DC removal, and it does not use Kaldi snip-edge
framing. Its filterbank is loaded from `mel_fb.npy`, so its mel scale and
cutoffs come from that asset rather than the speaker model's Kaldi fbank
configuration. It is not safe to reuse for a speaker model.

The sherpa-onnx feature extractor used by these release models instead uses
Kaldi Native Fbank. Its
[`FeatureExtractorConfig`](https://github.com/k2-fsa/sherpa-onnx/blob/master/sherpa-onnx/csrc/features.h)
defaults are 80 mel bins, 16 kHz, 25 ms frames, 10 ms shift, disabled dither,
`snip_edges=false`, DC removal enabled, pre-emphasis 0.97, and a Povey window.
The general speaker extractor subtracts per-feature utterance mean when the
metadata says `feature_normalize_type=global-mean`
([implementation](https://github.com/k2-fsa/sherpa-onnx/blob/master/sherpa-onnx/csrc/speaker-embedding-extractor-general-impl.h)).
These runtime defaults are distinct from training-time augmentation settings.

## Candidate evidence and license gate

Sizes and SHA-256 values below are from the upstream release/API or the
Hugging Face LFS metadata. The 3D-Speaker CAM++ Chinese-English and ERes2Net
English files were also downloaded and inspected locally with ONNX Runtime.
The CAM++ English release download was reset by the host; its metadata is
therefore marked unverified rather than inferred.

| Candidate                            | Artifact, size, SHA-256                                                                                                                                                                                                                                                                               | Model license and training-data terms                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Input and output evidence                                                                                                                                                                                                                                                                                                                                                                 | Gate                                                                                                                                      |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| 3D-Speaker CAM++ zh/en               | [`3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx`](https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx), 28,281,165 bytes; `53cab20ba8f2eb2f6e2d89ecc18e88ef3222169b61b4419cbc13666744a4574b` | ModelScope card declares Apache-2.0. Its card describes large-scale Chinese-English training; a Hugging Face model-card mirror lists 3D-Speaker, VoxCeleb, and CN-Celeb. CN-Celeb's official terms explicitly say research-only and “No commercial usage is permitted.” Apache attribution/NOTICE obligations do not override those data terms.                                                                                                                                                                        | ONNX Runtime inspection: input `x [N,T,80]`; metadata `sample_rate=16000`, `normalize_samples=1` (normalized audio), `feature_normalize_type=global-mean`, `output_dim=192`, framework `3d-speaker`. sherpa defaults above supply fbank frame parameters.                                                                                                                                 | **REJECT**: includes an explicitly non-commercial training dataset; the exact contribution of each set to this artifact is not disclosed. |
| 3D-Speaker CAM++ English VoxCeleb    | [`3dspeaker_speech_campplus_sv_en_voxceleb_16k.onnx`](https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/3dspeaker_speech_campplus_sv_en_voxceleb_16k.onnx), 29,596,979 bytes; `98daf9bcf1c8abf3db374fec4c27a5eda7c58705bb3f180d057b085a72a88bb5`                     | sherpa-onnx release provides the binary but no model-specific license card. 3D-Speaker source is Apache-2.0; this is not sufficient evidence for the weights. VoxCeleb's KAIST page describes research-purpose access under CC-BY-4.0 and says original video copyright remains with its owners; Oxford's page licenses the metadata CC-BY-SA-4.0 and describes speech extracted from YouTube videos. Commercial rights for this trained artifact are not established.                                                 | The candidate file download failed with a connection reset, so ONNX `metadata_props`, exact tensor shape and output dimension were not inspected. The filename indicates 16 kHz English VoxCeleb; this is not treated as verified tensor metadata.                                                                                                                                        | **UNCLEAR / REJECT** pending written model/data rights clarification.                                                                     |
| 3D-Speaker ERes2Net English VoxCeleb | [`3dspeaker_speech_eres2net_sv_en_voxceleb_16k.onnx`](https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/3dspeaker_speech_eres2net_sv_en_voxceleb_16k.onnx), 26,485,264 bytes; `c4947caf150b8502fdd75bbe4089b971ab1ec42e90ee3ba547faca2cde44d9ee`                     | sherpa-onnx release provides the binary without a model-specific license card. The 3D-Speaker repository license is Apache-2.0, but its training recipes use VoxCeleb and the separate VoxCeleb terms leave the artifact's commercial redistribution rights unclear.                                                                                                                                                                                                                                                   | ONNX Runtime inspection: input `x [N,T,80]`; metadata `sample_rate=16000`, `normalize_samples=1`, `feature_normalize_type=global-mean`, `output_dim=192`, framework `3d-speaker`. sherpa defaults above supply frame parameters.                                                                                                                                                          | **UNCLEAR / REJECT** pending written model/data rights clarification.                                                                     |
| WeSpeaker CAM++ VoxCeleb             | [`wespeaker_en_voxceleb_CAM++.onnx`](https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/wespeaker_en_voxceleb_CAM%2B%2B.onnx), 29,281,675 bytes; `00eddc01af58afef93d870df1138e41711619b4b7c1c505b48106ee003daa833`                                                   | Hugging Face card declares Apache-2.0. WeSpeaker's pretrained-model documentation says model licenses follow the corresponding dataset and identifies VoxCeleb as CC-BY-4.0. The dataset site describes research-purpose access and retains original video copyright; Oxford separately describes its metadata as CC-BY-SA-4.0. The mismatch and underlying source-media rights leave closed-source commercial redistribution unclear. CC-BY attribution would be required if that is the controlling dataset license. | Model card/config: 16 kHz, 80-bin fbank, 25/10 ms train features, CAM++ configured with 512-D embeddings and VoxCeleb2 training data. sherpa's metadata-writing script sets `sample_rate=16000`, `normalize_samples=0` (scale waveform by 32768), `feature_normalize_type=global-mean`, and reads the output dimension from ONNX. The release ONNX was not locally parsed in this review. | **UNCLEAR / REJECT** pending written model/data rights clarification.                                                                     |
| WeSpeaker ResNet34 VoxCeleb          | Upstream [`voxceleb_resnet34.onnx`](https://huggingface.co/Wespeaker/wespeaker-voxceleb-resnet34/resolve/main/voxceleb_resnet34.onnx), 26,534,127 bytes; `9fea6516d7ad6bf0a76c7689f5a49b65d330fad6dde96c91bb4435ffbfe056a1`                                                                           | Hugging Face card declares Apache-2.0; upstream WeSpeaker docs tie pretrained model licensing to the VoxCeleb dataset. The same unresolved VoxCeleb rights apply. **Correction:** this ResNet34 file is not an asset in the current sherpa-onnx `speaker-recongition-models` release. sherpa's conversion script can add its runtime metadata; the raw upstream file inspected here has no ONNX metadata props.                                                                                                        | Raw ONNX Runtime inspection: input `feats [B,T,80]`; output `embs [B,256]`; metadata props empty. The WeSpeaker config names VoxCeleb2 training data, 80 bins and 25/10 ms training features. sherpa conversion would add `framework=wespeaker`, sample rate, scaling, normalization and output dimension.                                                                                | **UNCLEAR / REJECT**; additionally not present as a converted ResNet34 asset in the cited release.                                        |

### License sources

- [CN-Celeb official terms](https://cnceleb.org/): “free for research institutes and individuals”; “No commercial usage is permitted.”
- [VoxCeleb KAIST download/license page](https://mm.kaist.ac.kr/datasets/voxceleb/): research-purpose access under CC-BY-4.0; the original video copyright remains with its owners.
- [VoxCeleb Oxford page](https://www.robots.ox.ac.uk/~vgg/data/voxceleb/vox1.html): says the provided metadata is CC-BY-SA-4.0; audio/video are speech clips extracted from YouTube.
- [WeSpeaker pretrained-model terms](https://github.com/wenet-e2e/wespeaker/blob/master/docs/pretrained.md): states that pretrained model licenses follow their datasets and names VoxCeleb's CC-BY-4.0 license.
- [WeSpeaker CAM++ model card](https://huggingface.co/Wespeaker/wespeaker-voxceleb-campplus) and [ResNet34 model card](https://huggingface.co/Wespeaker/wespeaker-voxceleb-resnet34): both declare Apache-2.0.
- [3D-Speaker source repository](https://github.com/modelscope/3D-Speaker): Apache-2.0 source license; the source license alone does not grant model/data rights.

Questions that must be answered by the respective model owners before proceeding:

1. What exact license applies to each named ONNX weight file, separately from the training code, and does it explicitly permit commercial redistribution inside a closed-source installer?
2. Which datasets and splits were actually used to train each released file? For the VoxCeleb files, do the model authors have rights to redistribute the learned weights commercially given the research-purpose dataset wording and original video rights?
3. For the zh/en CAM++ artifact, was CN-Celeb used in this checkpoint? If yes, what permission authorizes commercial distribution of the resulting weights despite CN-Celeb's explicit no-commercial-use terms?
4. For WeSpeaker weights, which license controls—the model card's Apache-2.0 or the WeSpeaker documentation's statement that model terms follow the dataset—and what exact attribution/notices must ship?

## Burmese evaluation note

The candidate descriptions and benchmarks reviewed cover Chinese/English or
English VoxCeleb tasks. No Burmese benchmark evidence was found. “Multilingual”
or Chinese-English support is not evidence of Burmese speaker verification
quality; owner voice samples must be tested before any later adoption.

## Model file location and current use

The requested runtime location is
`src-tauri/resources/models/spk/<approved-model>.onnx`. Model files must remain
outside Git. At review time, `src-tauri/resources/models/spk` does not exist,
`src-tauri/src/voice_spk.rs` does not exist, and
[`tauri.conf.json`](../src-tauri/tauri.conf.json) bundles only `stt`, `tts`, and
`vad` model resources. Therefore **there is currently no application command
that loads or uses a speaker model**.

After a model passes the license gate, the owner can download the exact approved
artifact into that directory, verify its SHA-256 against the approved value,
and Stage 2 can add the `spk/*` resource glob plus a lazy Rust loader. Do not
put an unapproved candidate there or commit any `.onnx` file. The current
decision approves no download for app use.

## Stage 2 status

The model-loading and inference work remains blocked by the hard license gate.
The pure-Rust profile engine is implemented independently of any model; it does
not load audio files or persist per-call profiles.

## Profile engine

The owner supplies a trimmed display name of 1–40 characters and enrollment
clips. Enrollment requires at least three clips, at least 15 seconds of caller
reported voiced time, audio above the caller-supplied level floor, clipping
below the configured limit, and mutually consistent embeddings. The owner
centroid is the L2-normalized mean of the normalized clip embeddings.

An unrecognized utterance is kept only as an in-memory candidate. A second
separate, sufficiently similar utterance promotes it to the next `other-N`
profile. Other profiles and unmatched candidates are cleared by `reset_call()`;
the owner profile remains. Labels are advisory and do not gate speech.
Owner refinement happens only when explicitly requested and is constrained by
similarity to both the current and original enrollment centroid.

All values below are code defaults, **UNVALIDATED** until evaluated with owner
recordings. They are not measured performance claims.

| Setting                                                    | Default (UNVALIDATED) |
| ---------------------------------------------------------- | --------------------: |
| Owner recognition cosine                                   |                  0.80 |
| Other recognition cosine                                   |                  0.80 |
| Candidate promotion cosine                                 |                  0.84 |
| Owner refinement cosine                                    |                  0.86 |
| Grey-zone lower cosine                                     |                  0.65 |
| Minimum classification voiced time                         |                500 ms |
| Minimum enrollment voiced time                             |             15,000 ms |
| Minimum enrollment clips                                   |                     3 |
| Maximum other profiles per call                            |                     6 |
| Maximum pending candidates per call                        |                    12 |
| Maximum clipped-sample fraction per enrollment clip        |                  0.02 |
| Sample magnitude considered clipped                        |                 0.999 |
| Minimum pairwise enrollment cosine                         |                  0.70 |
| Minimum cosine to original owner centroid after refinement |                  0.90 |
| Minimum classification level                               |              −90 dBFS |
| Pitch estimation range                                     |             60–500 Hz |
| Pitch autocorrelation confidence                           |                  0.65 |
| Pitch frame energy floor                                   |                1×10⁻⁵ |
| Low-band upper edge / high-band lower edge                 |       130 Hz / 210 Hz |

The pitch estimate uses a small autocorrelation implementation and reports a
pitch band only for sufficiently periodic voiced frames. Band edges and
confidence thresholds are UNVALIDATED.

## Implementation status

Part 1, the deterministic profile engine and synthetic unit tests, is complete.
The `moe-spk` crate currently contains no inference dependency or model. Parts 2
and 3 remain pending: no model passed the license gate, no Tauri command or
benchmark is present, and no model-dependent parity result is claimed. Revisit
model loading after written license answers identify an artifact that passes.
