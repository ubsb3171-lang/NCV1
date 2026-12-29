# Speaker model decision

## Model A approval

Model A,
`3dspeaker_speech_campplus_sv_zh-cn_16k-common.onnx`, SHA-256
`e6af4d4c444f3dab01d991bb9b7d5af98eb979e329f6c8880a19d5553561ed25`, is
approved by the owner for the release gate: **licence cleared per owner after
legal consultation, 2026-12-26**. This is an owner statement, not a fact that
the code or this reviewer independently verified. The 200k-speaker training
data provenance is not disclosed. No model file is committed or bundled.

Source:
https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/3dspeaker_speech_campplus_sv_zh-cn_16k-common.onnx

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

| Candidate                            | Artifact, size, SHA-256                                                                                                                                                                                                                                                                                                                                                                                 | Model license and training-data terms                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Input and output evidence                                                                                                                                                                                                                                                                                                                                                                 | Gate                                                                                                                                      |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| 3D-Speaker CAM++ zh/en               | [`3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx`](https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx), 28,281,165 bytes; `53cab20ba8f2eb2f6e2d89ecc18e88ef3222169b61b4419cbc13666744a4574b`                                                                                                   | ModelScope card declares Apache-2.0. Its card describes large-scale Chinese-English training; a Hugging Face model-card mirror lists 3D-Speaker, VoxCeleb, and CN-Celeb. CN-Celeb's official terms explicitly say research-only and “No commercial usage is permitted.” Apache attribution/NOTICE obligations do not override those data terms.                                                                                                                                                                        | ONNX Runtime inspection: input `x [N,T,80]`; metadata `sample_rate=16000`, `normalize_samples=1` (normalized audio), `feature_normalize_type=global-mean`, `output_dim=192`, framework `3d-speaker`. sherpa defaults above supply fbank frame parameters.                                                                                                                                 | **REJECT**: includes an explicitly non-commercial training dataset; the exact contribution of each set to this artifact is not disclosed. |
| 3D-Speaker CAM++ English VoxCeleb    | [`3dspeaker_speech_campplus_sv_en_voxceleb_16k.onnx`](https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/3dspeaker_speech_campplus_sv_en_voxceleb_16k.onnx), 29,596,979 bytes; `98daf9bcf1c8abf3db374fec4c27a5eda7c58705bb3f180d057b085a72a88bb5`                                                                                                                       | sherpa-onnx release provides the binary but no model-specific license card. 3D-Speaker source is Apache-2.0; this is not sufficient evidence for the weights. VoxCeleb's KAIST page describes research-purpose access under CC-BY-4.0 and says original video copyright remains with its owners; Oxford's page licenses the metadata CC-BY-SA-4.0 and describes speech extracted from YouTube videos. Commercial rights for this trained artifact are not established.                                                 | The candidate file download failed with a connection reset, so ONNX `metadata_props`, exact tensor shape and output dimension were not inspected. The filename indicates 16 kHz English VoxCeleb; this is not treated as verified tensor metadata.                                                                                                                                        | **UNCLEAR / REJECT** pending written model/data rights clarification.                                                                     |
| 3D-Speaker ERes2Net English VoxCeleb | [`3dspeaker_speech_eres2net_sv_en_voxceleb_16k.onnx`](https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/3dspeaker_speech_eres2net_sv_en_voxceleb_16k.onnx), 26,485,264 bytes; `c4947caf150b8502fdd75bbe4089b971ab1ec42e90ee3ba547faca2cde44d9ee`                                                                                                                       | sherpa-onnx release provides the binary without a model-specific license card. The 3D-Speaker repository license is Apache-2.0, but its training recipes use VoxCeleb and the separate VoxCeleb terms leave the artifact's commercial redistribution rights unclear.                                                                                                                                                                                                                                                   | ONNX Runtime inspection: input `x [N,T,80]`; metadata `sample_rate=16000`, `normalize_samples=1`, `feature_normalize_type=global-mean`, `output_dim=192`, framework `3d-speaker`. sherpa defaults above supply frame parameters.                                                                                                                                                          | **UNCLEAR / REJECT** pending written model/data rights clarification.                                                                     |
| WeSpeaker CAM++ VoxCeleb             | [`wespeaker_en_voxceleb_CAM++.onnx`](https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/wespeaker_en_voxceleb_CAM%2B%2B.onnx), 29,281,675 bytes; `00eddc01af58afef93d870df1138e41711619b4b7c1c505b48106ee003daa833`. A second reported value is `c46fad10…c54ef`, 29,292,684 bytes. Both hash/size reports are unverified and neither hash is treated as authoritative. | Hugging Face card declares Apache-2.0. WeSpeaker's pretrained-model documentation says model licenses follow the corresponding dataset and identifies VoxCeleb as CC-BY-4.0. The dataset site describes research-purpose access and retains original video copyright; Oxford separately describes its metadata as CC-BY-SA-4.0. The mismatch and underlying source-media rights leave closed-source commercial redistribution unclear. CC-BY attribution would be required if that is the controlling dataset license. | Model card/config: 16 kHz, 80-bin fbank, 25/10 ms train features, CAM++ configured with 512-D embeddings and VoxCeleb2 training data. sherpa's metadata-writing script sets `sample_rate=16000`, `normalize_samples=0` (scale waveform by 32768), `feature_normalize_type=global-mean`, and reads the output dimension from ONNX. The release ONNX was not locally parsed in this review. | **UNCLEAR / REJECT** pending written model/data rights clarification.                                                                     |
| WeSpeaker ResNet34 VoxCeleb          | Upstream [`voxceleb_resnet34.onnx`](https://huggingface.co/Wespeaker/wespeaker-voxceleb-resnet34/resolve/main/voxceleb_resnet34.onnx), 26,534,127 bytes; `9fea6516d7ad6bf0a76c7689f5a49b65d330fad6dde96c91bb4435ffbfe056a1`                                                                                                                                                                             | Hugging Face card declares Apache-2.0; upstream WeSpeaker docs tie pretrained model licensing to the VoxCeleb dataset. The same unresolved VoxCeleb rights apply. **Correction:** this ResNet34 file is not an asset in the current sherpa-onnx `speaker-recongition-models` release. sherpa's conversion script can add its runtime metadata; the raw upstream file inspected here has no ONNX metadata props.                                                                                                        | Raw ONNX Runtime inspection: input `feats [B,T,80]`; output `embs [B,256]`; metadata props empty. The WeSpeaker config names VoxCeleb2 training data, 80 bins and 25/10 ms training features. sherpa conversion would add `framework=wespeaker`, sample rate, scaling, normalization and output dimension.                                                                                | **UNCLEAR / REJECT**; additionally not present as a converted ResNet34 asset in the cited release.                                        |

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

### Development priority: Model A

The requested first development candidate is
`3dspeaker_speech_campplus_sv_zh-cn_16k-common.onnx`, SHA-256
`e6af4d4c444f3dab01d991bb9b7d5af98eb979e329f6c8880a19d5553561ed25`. The
ModelScope [`iic/speech_campplus_sv_zh-cn_16k-common` card](https://www.modelscope.cn/models/iic/speech_campplus_sv_zh-cn_16k-common/summary)
declares Apache License 2.0 and describes training on a large Chinese speaker
dataset of about 200,000 speakers. The card does not identify the exact
training corpora for this checkpoint; it discusses CN-Celeb as an evaluation
set and does not provide enough detail to establish the checkpoint's training
data provenance or commercial redistribution rights. The license gate
is not established by the card.

The development priority supplied after the Burmese SLR80 benchmark is:

1. Model A, `3dspeaker_speech_campplus_sv_zh-cn_16k-common.onnx`.
2. `3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx` (English and
   Chinese evidence; Burmese performance not established).
3. WeSpeaker CAM++,
   `wespeaker_en_voxceleb_CAM++.onnx`.

The Model A numbers supplied with the implementation request (owner-provided;
not rerun in this work) were full EER 0.02%, first-4-second EER 0.00%,
first-2-second EER 1.17%, noisy-4-second EER 2.05%, p50 73.9 ms, p95 169.0 ms,
and RSS increase 62 MB. They are benchmark context, not a local verification
or a Burmese accuracy claim for this implementation.

No Model A ONNX file is installed in this checkout, so its binary
`metadata_props` have **not** been independently inspected in this work. The
loader requires `sample_rate`, `normalize_samples`,
`feature_normalize_type`, and `output_dim` at load time and fails with a
specific missing-key error. Do not treat metadata reported for a different
3D-Speaker checkpoint as evidence for Model A. Inspect the exact binary placed
by the owner before relying on it.

## Burmese evaluation note

The candidate descriptions and benchmarks reviewed cover Chinese/English or
English VoxCeleb tasks. No Burmese benchmark evidence was found. “Multilingual”
or Chinese-English support is not evidence of Burmese speaker verification
quality; owner voice samples must be tested before any later adoption.

## Model file location and Tauri integration

The Tauri app looks first at `MOE_SPK_MODEL`, then at
`app_data_dir()/models/spk/` (user/dev override), and finally at the bundled
`resources/models/spk/` directory inside the app resources. If multiple ONNX
files are present in a directory, the owner selects a filename in
`selected_model.txt`; otherwise the single ONNX file is selected
automatically. An invalid app-data selection (such as two ONNX files without
`selected_model.txt`, or a bad `selected_model.txt`) is reported as an error
and does not silently fall back to the bundled model. For an unknown development SHA, the same file must also include
`family=3dspeaker-campplus` or `family=wespeaker-campplus`. Model `.onnx`
binaries remain gitignored, while `src-tauri/resources/models/spk/README.txt`
is tracked so fresh checkouts build without missing-glob errors.

To copy Model A (verified against SHA-256
`e6af4d4c444f3dab01d991bb9b7d5af98eb979e329f6c8880a19d5553561ed25`) locally:

- **User/dev app-data mode (default):** copies into
  `%APPDATA%\com.moetechnologies.nova\models\spk\`:
  `powershell -ExecutionPolicy Bypass -File scripts/copy-speaker-model.ps1`
- **Release bundle mode (`-Bundle`):** copies into
  `src-tauri\resources\models\spk\` for installer builds (the bundled copy ships
  alongside `src-tauri/resources/third-party/MODEL_A_LICENSE.txt`):
  `powershell -ExecutionPolicy Bypass -File scripts/copy-speaker-model.ps1 -Bundle`

Before creating a release installer, run `pnpm check:bundled-models` to verify
all bundled STT, TTS, and speaker model files are real binaries (not CI
placeholders) and that Model A's SHA-256 matches.

### Changing the identifier

When moving from `com.tauri.dev` to `com.moetechnologies.nova`, Tauri moves the
app-data folders (`%APPDATA%\com.tauri.dev` and `%LOCALAPPDATA%\com.tauri.dev`,
which hold `speaker/owner.json`, `dev-recordings/`, WebView2 `localStorage`
settings, and logs) to `com.moetechnologies.nova`. The Gemini API key is stored
in Windows Credential Manager (`nova-ai` / `gemini-api-key`) and is unaffected.
Because Model A is bundled in `resources/models/spk/`, the speaker model needs
no manual copy after the identifier change.

Close Nova and any `pnpm tauri dev` server, preview the copy, then run:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/migrate-app-data.ps1 -Apply
```

Start the new build and verify your settings, Gemini key, and voice profile are
present. The old `com.tauri.dev` folders are not deleted automatically and stay
until you remove them manually.

The `spk_status`, `spk_enroll`, `spk_classify`, `spk_reset_call`,
`spk_delete_owner`, and `spk_unload` commands are registered in both Tauri
handler lists. The ONNX session is not loaded during app startup; the first
status or model operation loads it on a blocking worker. Status reports
`modelInstalled: false` when no usable model is installed. Other speaker
operations return `speaker model not installed` when there is no usable model.

Classification and enrollment transport little-endian float32 mono PCM at
16 kHz as raw request bytes, with a total limit of 20 seconds. Enrollment clip
boundaries and voiced durations are passed as JSON in the `x-spk-clips`
header; owner names use UTF-8 percent encoding in `x-spk-owner-name`, and
classification voiced duration uses `x-spk-voiced-ms`. Header metadata is
limited to 8 KB. The enrollment level floor is `-55 dBFS`, a code default
marked **UNVALIDATED** until evaluated with owner recordings.

The owner profile is kept in
`app_data_dir()/speaker/owner.json` with the schema version, typed name,
normalized centroid, model SHA-256 and creation timestamp. Writes go through a
temporary file and rename. A model-hash mismatch sets `needsReenroll`; the
profile is not silently reused with a different model. Corrupt profile data is
reported in the app log and ignored. Embeddings and profile data are not
returned to JavaScript or written to logs. `spk_reset_call` clears temporary
other-speaker candidates/profiles but retains the owner; `spk_delete_owner`
removes the persisted owner.

The crate's debug loader is lazy at its call site and accepts a development
model selected by path. Release loading accepts only Model A's SHA-256 in
`APPROVED_SHIP_MODELS`; every other hash is rejected. No
`resources/models/spk` glob is needed or allowed by this implementation.

### What actually ships

`src-tauri/tauri.conf.json` bundles `resources/third-party/*`, so the
third-party licence text is included in the application resources. It does
**not** bundle `resources/models/spk` or a speaker ONNX model. A normal release
build therefore reports `modelInstalled: false` unless the owner has manually
installed a model at the development/model path. The normal-user acquisition
and installation flow is not decided yet; it is a P6 decision.

### Model A source attribution and NOTICE obligations

The exact source-repository attribution/citation text is quoted from
[`modelscope/3D-Speaker` README](https://github.com/modelscope/3D-Speaker):

> If you find this repository useful, please consider giving a star :star: and citation :t-rex::

> ```BibTeX
> @article{chen20243d,
>   title={3D-Speaker-Toolkit: An Open Source Toolkit for Multi-modal Speaker Verification and Diarization},
>   author={Chen, Yafeng and Zheng, Siqi and Wang, Hui and Cheng, Luyao and others},
>   booktitle={ICASSP},
>   year={2025}
> }
> ```

The source repository's root `LICENSE` is Apache-2.0. Its Apache License section
4(d) requires a readable copy of attribution notices in a `NOTICE` file when
the Work includes one. The repository root currently contains no `NOTICE`
file, so this source does not provide a separate NOTICE text to copy.
The exact licence text in `src-tauri/resources/third-party/MODEL_A_LICENSE.txt`
is the bundled Apache-2.0 licence copy. This record is not legal advice.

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
| Other grey-zone lower cosine                               |                  0.65 |
| Owner grey-zone lower cosine                               |                  0.60 |
| Minimum classification voiced time                         |                500 ms |
| Minimum candidate voiced time                              |              2,000 ms |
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
| Pitch frame length / hop                                   |         30 ms / 10 ms |
| Pitch autocorrelation confidence                           |                  0.65 |
| Pitch frame energy floor                                   |                1×10⁻⁵ |
| Low-band upper edge / high-band lower edge                 |       130 Hz / 210 Hz |

The pitch estimate uses a small autocorrelation implementation and reports a
pitch band only for sufficiently periodic voiced frames. Band edges and
confidence thresholds are UNVALIDATED.

## Implementation status

Part 1, the deterministic profile engine and synthetic unit tests, is complete.
Part 2 implements a SHA-keyed Kaldi fbank profile for Model A and a development
family selection fallback for unknown hashes. The fbank defaults are copied
from sherpa-onnx
[`features.h`](https://github.com/k2-fsa/sherpa-onnx/blob/e08581f0079f56b6579d33e36ee4bc92c78fce8f/sherpa-onnx/csrc/features.h)
and
[`speaker-embedding-extractor-general-impl.h`](https://github.com/k2-fsa/sherpa-onnx/blob/e08581f0079f56b6579d33e36ee4bc92c78fce8f/sherpa-onnx/csrc/speaker-embedding-extractor-general-impl.h)
at commit `e08581f0079f56b6579d33e36ee4bc92c78fce8f`. Sample rate and waveform
scaling come from the model metadata; sherpa's non-metadata fbank defaults
(25/10 ms frame size/shift, zero dither, `snip_edges=false`, Povey window,
DC removal, 0.97 pre-emphasis, 20 Hz to Nyquist−400 Hz, and 80 bins) remain
**UNVERIFIED** against Model A's own training recipe. Inference dither is
disabled. The model front end performs Kaldi fbank and optional utterance
global-mean subtraction; it deliberately does not reuse `moe-stt`'s 400-point
Hann log-mel and CMVN pipeline.

Synthetic-only parity command:

```powershell
python scripts\spk-parity\gen_ref.py
```

It compares chirp, harmonic-tone-plus-noise, and synthetic speech features
against `kaldi-native-fbank` and enforces cosine >= 0.999. The Python script is
the fixture generator; it creates no recorded-person data. Model-dependent
embedding parity uses:

```powershell
$env:MOE_SPK_MODEL = "D:\path\to\approved-or-development-model.onnx"
python scripts\spk-parity\check_embedding.py
```

The synthetic fbank comparison was run in this work on all three signals:
cosines were `0.999999881`, `0.999999881`, and `1.000000000`; maximum absolute
feature differences were `0.000758171082`, `0.0000581741333`, and
`0.000325202942` respectively. These are synthetic-reference results, not
speaker-model accuracy claims.

With `MOE_SPK_MODEL` unset, the Rust parity test prints
`SKIPPED: model not found`. For an owner-installed model, run the release
benchmark from the repository root with:

```powershell
cargo run --release --features dev-models --manifest-path src-tauri\crates\moe-spk\Cargo.toml --bin bench -- <model.onnx-or-dir>
```

The `dev-models` feature bypasses the release allowlist for local evaluation;
a build with `dev-models` must never be shipped.

The benchmark performs three runs with 5 warm-ups and 50 measurements per
length for 1 and 2 ONNX intra-op threads, reports fbank/inference/total p50 and
p95, and prints load time plus RSS before load, after load, after runs and after
unload. The locally installed Model A was measured on 2026-12-26; the
2-thread total p95 maxima were 57.31 ms for 2 s, 86.76 ms for 4 s and
162.41 ms for 8 s. The 8 s p95 exceeded the 150 ms target in two of three
runs, so classification audio is capped at 4 s. On the 20-speaker SLR80 run,
full audio EER was 0.000204 and first-4-second EER was 0.0, so the 4 s cap
did not degrade accuracy in that data; the 4 s condition is the measured
accuracy comparison.

One-thread measurements on the current Windows machine were:

| Audio | Run 1 p50/p95      | Run 2 p50/p95      | Run 3 p50/p95      | Median p50/p95     |
| ----- | ------------------ | ------------------ | ------------------ | ------------------ |
| 2 s   | 32.07 / 45.73 ms   | 33.41 / 42.81 ms   | 31.24 / 34.45 ms   | 32.07 / 42.81 ms   |
| 4 s   | 273.39 / 508.05 ms | 60.43 / 75.44 ms   | 57.35 / 75.98 ms   | 60.43 / 75.98 ms   |
| 8 s   | 614.53 / 926.28 ms | 117.73 / 138.68 ms | 138.10 / 193.73 ms | 138.10 / 193.73 ms |

The 8 s p95 exceeds 150 ms, so classification audio is capped at 4 s. The
enrollment path remains at 20 s.

The reproducible profile evaluator accepts injected embedding rows from stdin
or an input JSON file and writes the report to stdout or an output JSON file:

```powershell
cargo run --release --features dev-models --manifest-path src-tauri\crates\moe-spk\Cargo.toml --bin profile_eval -- input.json output.json
```

Each row has `speaker`, `role`, `source`, `split`, `durationS`, and
`embedding`. The report uses speaker-disjoint two-fold calibration, keeps
length buckets for 2 s, 4 s and full clips, reports Wilson intervals and EER,
and records one `owner-recorder` row without exposing embeddings. Set
`currentThreshold` in the input to evaluate the current threshold; it defaults
to `0.80`. A processed owner-recorder manifest can be generated with:

```powershell
python scripts\replay\make_silero_manifest.py --recording-dir "C:\path\to\recording-day" --output silero_manifest.json
```

The calibration binary is owned by the `moe-spk` crate and must be run from that
crate manifest, never from the app crate:

```powershell
cargo run --release --features dev-models --manifest-path src-tauri\crates\moe-spk\Cargo.toml --bin calibrate_slr80 -- <model.onnx-or-dir> <audio-dir> <output.json> [seed]
```

The benchmark selects the single ONNX model in the directory or follows the
filename in `selected_model.txt`; when model family metadata is unavailable for
a development SHA, that file must also include `family=3dspeaker-campplus` or
`family=wespeaker-campplus`. No model resource glob has been added.

The `moe-spk` crate includes one-thread ONNX loading, normalized embedding
output, input bounds, and explicit unload. Synthetic embedding parity,
SLR80 profile evaluation, and latency/RSS measurements were run against the
locally installed model. `APPROVED_SHIP_MODELS` contains only Model A's
SHA-256. Other hashes are rejected by release builds.

The real Model A SLR80 profile_eval run used the current owner threshold
`0.80`. Scores below are mean / p50 / p95; FRR and FAR are at the current
threshold. Speaker-disjoint proposed thresholds are now applied by
`ProfileConfig::for_model` for **shadow labels only**. They remain
UNVALIDATED. Moving any value into advice or decisions requires the owner's GO
and the R5 verdict.

| Clip | Same-speaker score       | Different-speaker score  | Current FRR / FAR | Proposed threshold | Proposed FRR / FAR |
| ---- | ------------------------ | ------------------------ | ----------------- | ------------------ | ------------------ |
| 2 s  | 0.7180 / 0.7277 / 0.8250 | 0.3043 / 0.3027 / 0.4626 | 0.84170 / 0.00000 | 0.52921            | 0.00772 / 0.00987  |
| 4 s  | 0.8302 / 0.8362 / 0.8930 | 0.3307 / 0.3250 / 0.4898 | 0.24215 / 0.00000 | 0.54451            | 0.00000 / 0.00997  |
| Full | 0.8566 / 0.8649 / 0.9144 | 0.3454 / 0.3400 / 0.5020 | 0.10039 / 0.00000 | 0.55324            | 0.00000 / 0.00987  |

The 2 s proposal is a measured candidate; the `owner_match_short` value is
applied only to shadow classification, not to advice or decisions.

## Q3 calibration (R1 & R3, UNVALIDATED)

> **UNVALIDATED:** All calibrated Model A values below come from OpenSLR SLR80
> (`my_mm_female`), which is clean, female-only read speech with one session per
> speaker. Household members and children score higher against the owner than
> unrelated adult SLR80 speakers. Every threshold below is **UNVALIDATED** until
> measured against real owner, household, and noisy call recordings.

### R1 channel-mismatch experiment

Standalone `ffmpeg` CLI was unavailable on `PATH`, so `scripts/spk-spike/channel_mismatch.py`
used PyAV (`av 15.1.0`, `libopus` in `webm` at 48 kHz mono, 128 kbps — Chromium/WebView2
`MediaRecorder` default) plus alternating `±10 dB` gain (clipped to `[-1.0, 1.0]`) to
imitate AGC across all 20 SLR80 speakers (5 enrollment clips, 24–25 test clips per speaker).

| Clip mode | Condition      | Same-speaker mean | Same-speaker p5 | FRR at clean 1% FAR | Observed FAR |
| --------- | -------------- | ----------------: | --------------: | ------------------: | -----------: |
| 4 s cap   | clean/clean    |            0.8356 |          0.7569 |             0.0000% |      0.9915% |
| 4 s cap   | degraded/clean |            0.8270 |          0.7446 |             0.0000% |      0.8543% |
| 4 s cap   | clean/degraded |            0.8249 |          0.7271 |             0.0000% |      0.9176% |
| full      | clean/clean    |            0.8622 |          0.7808 |             0.0000% |      0.9915% |
| full      | degraded/clean |            0.8543 |          0.7698 |             0.0000% |      1.0231% |
| full      | clean/degraded |            0.8516 |          0.7522 |             0.0000% |      0.9704% |

Clean 1% FAR thresholds: `0.58112` (4 s cap) and `0.59044` (full). Opus-only (`0 dB`) lost
`< 0.001` mean score; adding `±10 dB` reduced mean by `~0.008–0.011` and p5 by `~0.011–0.030`
(`+10 dB` clipping accounted for most of the drop, raising 4 s FRR to `0.2004%`). Channel
mismatch alone did not explain owner clips failing `0.80`, though keeping R2 PCM parity
removes this variable.

### R3 Model A `ProfileConfig::for_model` thresholds (UNVALIDATED)

For Model A, `ProfileConfig::owner_match` equals `owner_match_long`.
`owner_match` remains in the API for compatibility/default code; duration-aware
classification reads `owner_match_short` and `owner_match_long` directly.
No outside `profiles.rs` consumer reads `owner_match` today.

Selected via speaker-disjoint 2-fold evaluation (`profile_eval`) using the lowest
threshold per bucket with held-out `FAR <= 1%` and `owner accept >= 95%` in both folds,
plus data-derived percentiles for `other-*` / grey-zone rules:

| Parameter                | Value (UNVALIDATED) | Data justification & trade-off                                                                                                             |
| ------------------------ | ------------------: | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `min_classify_voiced_ms` |            2,000 ms | Below 2 s returns `Unknown(TooShort)` while still logging similarities.                                                                    |
| `owner_match_short`      |              0.5391 | 2–4 s (`first_2s`): Fold 0 accept 99.20% [0.971, 0.998] / FAR 0.76%; Fold 1 accept 98.40% [0.960, 0.994] / FAR 0.98%.                      |
| `owner_match_long`       |              0.5728 | >=4 s (`first_4s`, runtime cap 4 s): Fold 0 accept 100.0% [0.982, 1.000] / FAR 0.99%; Fold 1 accept 100.0% [0.983, 1.000] / FAR 0.77%.     |
| `owner_grey_zone_floor`  |              0.4803 | 2 s impostor centroid-vs-test p95: 5.06% of 2 s (8.44% of 4 s) unrelated voices cannot become `other-N`; 0.00% of 4 s owner clips < floor. |
| `grey_zone_floor`        |              0.4718 | 4 s different-speaker pairwise p95: 95.0% of 4 s (98.0% of 2 s) unrelated pairs pass to `Candidate` instead of stalling in `GreyZone`.     |
| `other_match`            |              0.5460 | 4 s different-speaker pairwise p99 (1.0% false match at 4 s, ~0.3% at 2 s; below 4 s same-speaker p1 = 0.5756).                            |
| `candidate_match`        |              0.5686 | 4 s different-speaker pairwise p99.5 (0.5% false promotion at 4 s; accepts ~99% of 4 s and ~63% of 2 s same-speaker pairs).                |
| `refine_match`           |              0.8131 | 4 s same-speaker centroid-vs-test p25 (above 4 s impostor max 0.6648; updates owner centroid only on cleanest 75% of 4 s owner speech).    |

Re-runnable corrected recount (Model A, real trial clip lengths and RMS level):
`cd src-tauri && cargo run --manifest-path crates/moe-spk/Cargo.toml --locked --features dev-models --bin calibrate_slr80 -- resources/models/spk/3dspeaker_speech_campplus_sv_zh-cn_16k-common.onnx ../scripts/spk-spike/data/audio ../scripts/spk-spike/data/slr80_calibration.json 1729`
with the 599-clip deterministic SLR80 subset at `scripts/spk-spike/data`.

| Bucket   | Owner trials | Candidate | Other | Phantom-other | Unknown reasons | Level p10/p50/p90 dBFS   |
| -------- | -----------: | --------: | ----: | ------------: | --------------- | ------------------------ |
| first_2s |          480 |         0 |     0 |             0 | TooShort 480    | -31.93 / -27.87 / -19.42 |
| first_4s |          480 |         0 |     0 |             0 | TooShort 17     | -30.63 / -26.73 / -18.73 |
| full     |          480 |         0 |     0 |             0 | TooShort 17     | -30.63 / -26.73 / -18.73 |

This corrected recount replaces the earlier ad-hoc `3/499` and `0/429`
numbers, which were not committed or reproducible. `evaluate_calls` now passes
the trial's measured `voiced_ms` and level instead of constants
`4_000 ms` / `-20 dBFS`. The new result found no remaining Candidate/Other
case, so no `min_classify_level_dbfs` change or owner-match threshold move is
justified. The 2 s bucket remains UNVALIDATED; the 2 s threshold is retained
only in shadow classification until real owner hardware trials verify it.

## R5 natural-use verdict

The replay command is:
`python scripts/replay/compare_spk_sidecars.py --recording-dir <dir> [--truth-json <truth.json>] [--output <report.json>]`.
Rows with `speakerReliable: false` are excluded from acceptance numbers and
printed separately. Sidecars without `speakerReliable` are treated as
reliable-unknown and counted separately; they do not crash old recordings.

The GO thresholds are proposals for the owner to confirm:
owner accept >= 90%, Other-to-Owner <= 2%, p95 speaker latency <= 150 ms,
with at least 100 reliable owner utterances voiced >= 4 s and 40 other
utterances. Below those counts the verdict is INCONCLUSIVE; otherwise failure
of any threshold is NO-GO.

## C3 Cargo.lock report

CI builds the app from `src-tauri` and runs
`cargo test --locked`, `cargo test -p moe-spk --locked`, and app clippy from
that directory. A normal standalone `--manifest-path crates/moe-spk/Cargo.toml`
build creates `src-tauri/crates/moe-spk/Cargo.lock`; the workspace app build
uses `src-tauri/Cargo.lock`. There is no CI need for the crate-local lock
because CI resolves and locks through the app workspace. Recommendation: do not
commit `src-tauri/crates/moe-spk/Cargo.lock` unless the package is later
promoted to a standalone build.

## M5 verification record

The local `feat/spk-setup` branch contains the P1-P5 work and has not been
pushed. This table is regenerated after the last code commit; it is not a
historical record for older commits.

Run commit: `3a71329` (`fix(spk): initialize calibration config directly`).

| Check                | Command                                                                                                               | Result                             |
| -------------------- | --------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| Frontend tests       | `pnpm vitest run`                                                                                                     | 62 files / 692 tests passed        |
| Svelte diagnostics   | `pnpm svelte-check`                                                                                                   | 0 errors / 0 warnings              |
| Tauri Rust tests     | `cargo test --manifest-path src-tauri/Cargo.toml`                                                                     | 39 tests passed                    |
| Tauri Rust lint      | `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`                                      | clean                              |
| Speaker-spike Python | `python -m unittest` in `scripts/spk-spike`                                                                           | 25 tests passed                    |
| Replay Python        | `python -m unittest` in `scripts/replay`                                                                              | 6 tests passed                     |
| `moe-spk` tests      | `cargo test --manifest-path src-tauri/crates/moe-spk/Cargo.toml --features dev-models --all-targets`                  | 37 tests passed                    |
| `moe-spk` lint       | `cargo clippy --manifest-path src-tauri/crates/moe-spk/Cargo.toml --features dev-models --all-targets -- -D warnings` | clean                              |
| App feature gate     | `pnpm check:ship-gate`                                                                                                | `dev-models` absent from app graph |

The P1 full-suite run was performed after the last code commit. The
earlier 61-file/668-test, 34-test, and 39-test stale values were replaced.

### P1-P5 fix report

| Item                                               | Status           | Commit                      | Command                                                                                                                                                             | Last output lines                                                                                                                  |
| -------------------------------------------------- | ---------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Red test: f32 JSON widening                        | Fixed; test-only | `ed5b477`                   | `cargo test --manifest-path src-tauri/Cargo.toml voice_spk::tests::serialized_classification_shape_contains_no_private_profile_data -- --exact`                     | `test voice_spk::tests::serialized_classification_shape_contains_no_private_profile_data ... ok`; `test result: ok. 1 passed`      |
| Red test: promoted profile vectors                 | Fixed; test-only | `ed5b477`                   | `cargo test --manifest-path src-tauri/crates/moe-spk/Cargo.toml profiles::tests::promoted_profile_uses_both_embeddings_and_updates_on_confident_matches -- --exact` | `test profiles::tests::promoted_profile_uses_both_embeddings_and_updates_on_confident_matches ... ok`; `test result: ok. 1 passed` |
| P2: shadow mode costs nothing when recorder is off | Fixed            | `6945d96`                   | `pnpm vitest run src/lib/features/voice/components/__tests__/VoiceCall.silero.test.ts`                                                                              | `Test Files 1 passed (1)`; `Tests 65 passed (65)`                                                                                  |
| P3: enrolment voiced time uses Silero VAD          | Fixed            | `6945d96`                   | `pnpm vitest run src/lib/features/voice/services/__tests__/speakerIdService.test.ts`                                                                                | `Test Files 1 passed (1)`; `Tests 4 passed (4)`                                                                                    |
| P4: branch/file separation and K1 merge check      | Recorded         | docs commit for this change | `git merge-tree --write-tree feat/spk-setup origin/fix/voice-followup-6`                                                                                            | exit 0; two hashes, no conflict marker                                                                                             |
| P5: owner approval and shipping record             | Recorded         | docs commit for this change | `git grep -n "resources/models/spk" src-tauri/tauri.conf.json`                                                                                                      | no output                                                                                                                          |
| Clippy cleanup after full-suite review             | Fixed            | `3a71329`                   | `cargo clippy --manifest-path src-tauri/crates/moe-spk/Cargo.toml --features dev-models --all-targets -- -D warnings`                                               | `Finished dev profile`; no warnings                                                                                                |

If the setup screen is not running inside Tauri, `vadAvailable()` is false:
`vadProcess` is a Tauri command and is unavailable in a plain browser. The
smallest alternative is a setup-screen-only local VAD worker that returns
Silero frame probabilities; it should not add a second application-wide model
path or change call-time VAD.

The real model SHA-256 was
`e6af4d4c444f3dab01d991bb9b7d5af98eb979e329f6c8880a19d5553561ed25`.
`git diff -- src-tauri/Cargo.lock` produced no output, and
`git grep -n "models/spk" src-tauri/tauri.conf.json` produced no output.
Git push settings were inspected without pushing: `push.default=origin`,
the `feat/moe-spk` branch remote is `origin`, and the VS Code merge base is
`origin/main`. The local branch is ahead of `origin/feat/moe-spk` and has not
been pushed.

Needs Windows verification: run `pnpm tauri dev` on the owner's machine and
repeat the real-model bench with the owner's files. The current Windows
machine's benchmark and SLR80 accuracy comparison are recorded above.

## P4 branch and file separation

The speaker setup branch is `feat/spk-setup`. Speaker-ID work is carried by
the commits from `413108c` through `e04b078`, plus the follow-up fixes
`ed5b477`, `6945d96`, and `3a71329`. The unrelated barge-in audit commit is
`06d2d40` (`fix(voice): audit follow-ups for phone-call barge-in`) from
`origin/fix/voice-audit-followup`. It is already present in the setup branch
as an inherited merge, but it should remain carried by
`origin/fix/voice-audit-followup` (or a branch based on that work), not by
`feat/spk-setup`.

The unrelated commit changes only:

- `src/lib/features/settings/components/VadSettings.svelte`
- `src/lib/features/settings/stores/callSettingsStore.svelte.ts`
- `src/lib/features/settings/stores/__tests__/callSettingsStore.test.ts`
- `src/lib/features/voice/components/VoiceCall.svelte`
- `src/lib/features/voice/components/__tests__/VoiceCall.silero.test.ts`
- `src/lib/features/voice/services/bargeInPolicy.ts`
- `src/lib/features/voice/services/__tests__/bargeInPolicy.test.ts`
- `src/lib/features/voice/services/echoFloor.ts`
- `src/lib/features/voice/services/__tests__/echoFloor.test.ts`
- `src/lib/features/voice/services/overheardBuffer.ts`
- `src/lib/features/voice/services/__tests__/overheardBuffer.test.ts`

The speaker-ID files are the `moe-spk` crate, `voice_spk.rs`,
`speakerIdService.ts`, `SpeakerIdSettings.svelte`, speaker settings stores,
speaker setup tests, model scripts/checks, and the speaker documentation.
`VoiceCall.svelte` and `VoiceCall.silero.test.ts` contain both speaker-ID
changes and unrelated barge-in audit changes; those files are not cleanly
speaker-only.

`git merge-tree --write-tree feat/spk-setup origin/fix/voice-followup-6`
returned exit 0 and produced two hashes with no conflict marker or conflict
exit. `origin/fix/voice-followup-6` edits `answerGuard.ts` for K1, while
`feat/spk-setup` has no conflicting answerGuard change. The barge-in audit
work should stay on `origin/fix/voice-audit-followup`; the K1 answerGuard
work should stay on `origin/fix/voice-followup-6`.

## Ship path options (owner decision, not implemented)

1. Obtain written permission or a suitable legal opinion for a specifically
   named model and its training data.
2. Evaluate a commercial SDK with explicit terms. Picovoice Eagle is an example
   to investigate: it is on-device, but validates an AccessKey over the
   internet and appears to expose scores per enrolled profile rather than raw
   embeddings. The auto-numbered `other-N` design would need a different
   mechanism. This needs a direct read of its current documentation and terms.
3. Train a small speaker model on data the company owns or licenses.
4. Ship without speaker identification.
