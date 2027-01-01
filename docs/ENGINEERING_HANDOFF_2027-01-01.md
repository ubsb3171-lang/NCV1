# NCV1 engineering handoff — 2027-01-01

**Audit scope:** public GitHub repository and four local worktrees identified here as H1, Q3, Q6,
and Nicetry. Absolute machine paths are intentionally omitted from this public-facing handoff.

**Publication status:** local review branches are prepared, but no new branch has been confirmed
public. `gh` has no authenticated session, and Git transport failed with a connection reset during
the first push attempt. Do not treat local branch names or remote-tracking refs as proof of
publication. The public refs below were independently checked through the anonymous GitHub API.

## Status vocabulary

- **VERIFIED** — confirmed from public GitHub/API or local Git/filesystem evidence.
- **IMPLEMENTED BUT NOT RUNTIME-VERIFIED** — code/tests exist, but required production execution
  has not been demonstrated.
- **INCOMPLETE** — a required behavior or evidence is missing.
- **NOT STARTED** — no implementation/evidence was found for the named task.
- **BLOCKED** — the next required verification cannot proceed in the current environment.

## 1. Project overview

NCV1 is a Windows-oriented Tauri 2, SvelteKit, TypeScript, and Rust desktop application. It contains
chat, voice/STT, settings, gesture, and local speaker-profile functionality. Speaker calibration
work uses the `moe-spk` Rust crate and an OpenSLR SLR80 subset for exploratory evaluation.

The public root [README](../README.md) is still the generic Tauri/SvelteKit starter-template
description. It is not a sufficient or accurate project overview. The public repository also has
project docs such as [TECHNICAL_ONBOARDING.md](../TECHNICAL_ONBOARDING.md),
[TESTING.md](../TESTING.md), and [speaker-profiles.md](./speaker-profiles.md). The speaker-profile
document explicitly labels Q3 calibration values **UNVALIDATED**; retain that caveat. Reconcile
these documents with the public main tip before using them as current implementation evidence.

## 2. Public repository state

**VERIFIED, queried 2027-01-01:** `ubsb3171-lang/NCV1` is public, with default branch `main`.
GitHub API and `git ls-remote` both returned public main HEAD
`6d0ba2c8ed55074b494b63e4fa462c3ae1d66309` (subject: “Render numbered Burmese rows as tables”).
GitHub returned **44 public branches**, all with `protected=false`.

Relevant public refs and divergence from public `main`:

| Public branch             | Latest commit                              | Public comparison to `main` |
| ------------------------- | ------------------------------------------ | --------------------------- |
| `main`                    | `6d0ba2c8ed55074b494b63e4fa462c3ae1d66309` | base                        |
| `feat/spk-calibration`    | `2785159356089638727aba1adc266e80fa0b1ce0` | 15 ahead, 43 behind         |
| `feat/stt-fallback-chain` | `7746f3d7e498ade4a655399114dfa95d1c014a4a` | 0 ahead, 43 behind          |
| `feat/spk-setup`          | `9d22259baa2fc5a3a2c36eb013ec2e47b98bdca7` | 0 ahead, 74 behind          |
| `feat/moe-spk`            | `a2ecffda21ae922ca9b01f409580eb418a696fea` | 0 ahead, 92 behind          |
| `ci/rust-gates`           | `cb16109a2163e4d86e98963cf510d207b20bf115` | 0 ahead, 60 behind          |

The full branch list is available from the GitHub branches page. The review branches listed below
remain local until an authenticated push and public-ref verification succeed.

### Public reachability

- **H1–H3: NOT PUBLIC.** None of the three exact commits is reachable from any current public remote
  branch:
  - `be137a79ffd458998d0bb1fd39ece7f2c750c66b` — Fix DOMPurify security advisories
  - `a316daa9dfade6bb27a648b50a4515f601450d45` — Harden development error diagnostics
  - `914697f8ab260d5b5641c47c956ead2340bb9dcd` — Add Markdown XSS regression coverage
- **Q3 P2 merge: NOT PUBLIC.** `4eeec9174609cd72999a8d78d6fb3efdc1c947f7` has no current
  public-branch reachability. Its parents are public Q3 tip `2785159…` and public main
  `6d0ba2c…`.
- **Q3 P1 feature history: PUBLIC on its feature branch.** The current public
  `feat/spk-calibration` tip is `2785159…`; it is not merged into public main.
- **D1: NOT PUBLIC.** The offline replay implementation is committed locally as WIP
  `58dd13e…` on `review/q3-d1-wip`, based on local P2 merge `4eeec917…`. Neither commit is
  reachable from public refs.
- Q6 base `7746f3d…` is public as `feat/stt-fallback-chain`. Its settings work is committed locally
  as `ca6976f…` on `review/q6-default-capture-ear`, not public.
- H1–H3 are committed locally as `chore/chat-hardening` at `914697f…`, not public.
- The handoff is committed locally on `review/engineering-handoff`, not public.

The GitHub CLI was not authenticated (`gh auth login` is not configured). Public state was instead
verified using anonymous GitHub REST API calls and `git ls-remote`; no credentials were requested
or used.

## 3. Local worktree inventory

Local upstream counts below use each worktree’s existing remote-tracking refs, which were compared
against the public refs above. “Ahead/behind” means local HEAD relative to the named upstream;
working-tree changes are listed separately.

| Worktree | Current branch / HEAD                          | Upstream relation                                  | Working-tree state                                | Publication assessment                         |
| -------- | ---------------------------------------------- | -------------------------------------------------- | ------------------------------------------------- | ---------------------------------------------- |
| H1       | `chore/chat-hardening` / `914697f8…`           | public `main`: 3 commits ahead                     | Clean                                             | Safe content for separate review; push pending |
| Q3       | `review/q3-d1-wip` / `58dd13e…`                | based on P2 merge `4eeec917…`; includes Q3 history | Protected lock remains untracked; otherwise clean | WIP-only review branch; runtime batch not done |
| Q6       | `review/q6-default-capture-ear` / `ca6976f…`   | based on public commit `7746f3d…`                  | Clean                                             | Separate review branch; tests pass             |
| Nicetry  | `main` / `997221a4…` (handoff still untracked) | public `main`: 2 commits ahead, 43 behind          | Handoff doc untracked                             | Never push this local `main`                   |

Q3’s review commit contains only ten D1 files: replay documentation, the settings link, VAD
finalization changes and tests, shared resampling code, the offline runner and tests, and the
isolated replay route. It excludes the protected untracked lock and all ignored audio/results.
The protected path is `src-tauri/crates/moe-spk/Cargo.lock`; its verified SHA-256 is
`31CA6B4E6E7B4940783EBDE20BABBB21E120D4355DA5381D6D540D37A0DB50E6`. Do not stage, delete,
overwrite, regenerate, or publish it.

Q6’s four committed paths are the call/voice settings stores and corresponding tests. The Nicetry
local commits `8ece1dae9445ba5399a6a779a51d32878d568e3c` (`N12`) and
`997221a43936f13da269bd0db4cd7eae73326392` (`n11`) only change the `repository_check` gitlink.
The nested repository is inaccessible for content inspection, there is no `.gitmodules` mapping,
and the commits are 43 behind public main. Do not publish those commits; inspect and recreate any
needed source changes in a fresh branch only after the nested repository is understood.

### H1–H3 status

**VERIFIED locally, not public:** `chore/chat-hardening` contains exactly the three expected
commits, based directly on public main. Focused Markdown/XSS and error-diagnostics tests passed
(47 tests); `svelte-check` reported 0 errors and warnings, and focused ESLint completed without
errors. The production dependency audit still reports 8 advisories (6 high, 1 moderate, 1 low),
including findings in `zod` and transitive `ws`; triage them against public-main baseline before
calling the dependency audit complete. No credentials were found in the changes; test strings
that resemble secrets are deliberately fake fixtures and their output is sanitized. Keep H1–H3
separate from Q3.

### Q3 P1–P2 status

- **P1: IMPLEMENTED, not merged to public main.** The public Q3 feature branch contains 15 Q3-only
  commits and is 43 commits behind current main. The local branch includes those Q3 commits.
  Existing Q3 code includes profile enrollment/classification gates, calibration/evaluation tooling,
  sidecar comparisons, and documentation. Speaker thresholds are explicitly marked
  **UNVALIDATED**.
- **P2: VERIFIED locally only.** Merge commit `4eeec917…` merges Q3 tip `2785159…` with public
  main `6d0ba2c…`. The Q3 review branch preserves this merge as its parent history. It is not yet
  reachable from any public branch.

## 4. D1–D8 status

### D1 — runtime VAD voiced duration

**IMPLEMENTED BUT NOT RUNTIME-VERIFIED; production batch BLOCKED.** Local review branch
`review/q3-d1-wip` at `58dd13e…` contains the isolated `/d1-vad-replay` developer route and offline
runner, PCM16 mono WAV decoder, shared
deterministic resampler, `SileroVad.finishInput()` drain/finalization, and manifest export. The
runner uses the production `SileroVad` state machine and Tauri `vadReset`/`vadProcess` route, disables
the capture floor, appends the documented EOF silence, and records failures separately from
successful zero-utterance files. It does not open the microphone, mount Live Call, invoke STT, or
write Dev Recorder sidecars.

The local model file SHA-256 was verified as
`F6F4407B41E05E277E7F5CFD9B9AE957B1DFE763C6076A934734C0B448E09B31`. The README explicitly says
the 599 source files have not been processed: **0 production replay attempts**, no manifest, and no
runtime measurements. The Tauri runner has not launched successfully. The commit is explicitly
WIP; do not treat mock-infer unit tests as real Rust/ONNX measurements or as a completed batch.

After the WIP commit, focused VAD/replay/resampler/Live STT tests passed (65); `svelte-check`
reported 0 errors and 0 warnings. Focused ESLint reported 0 errors and warnings for the Markdown
file being ignored plus an existing unused variable in `liveStt.ts`. These checks do not replace the
599-file production replay. A prior production build passed with chunk-size warnings.

Runtime `SileroVad` utterance `voicedMs` and evaluator RMS-derived `measure_voiced_ms` are different
measurements. No calibration equivalence or microphone-capture equivalence has been demonstrated.

### Remaining Q3 tasks

| Item                               | Status                                   | Evidence / remaining work                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ---------------------------------- | ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **D2 — evaluation buckets**        | **INCOMPLETE**                           | `evaluation.rs` currently emits `first_2s`, `first_4s`, and `full`; its bucketing is based on clip duration, not 2/3/4-second voiced-duration prefixes. There is no `first_3s` bucket. `TooShort` exists in profile classification and the calibration report counts unknown reasons, but the required classified-count and vacuous-result behavior still needs implementation and tests.                                                                 |
| **D3 — enrollment gates**          | **IMPLEMENTED BUT NOT RUNTIME-VERIFIED** | `Profiles::enroll_owner` checks total voiced time, minimum clip count, clipping fraction, caller-provided level floor, valid embeddings, and minimum pairwise cosine; Rust regression tests exist. Confirm gate coverage and call-site/config behavior in the complete Q3 verification. SLR80 thresholds are not owner validation.                                                                                                                        |
| **D4 — calibration configuration** | **PARTIAL**                              | `ProfileConfig::for_model`, `validate`, `Profiles::set_config`, and the `calibrate_slr80` config path exist. The separate `evaluation.rs` row evaluator only accepts a scalar current threshold and does not receive model-specific `ProfileConfig`. Verify the intended evaluator path and model-specific validation end-to-end before calling this done.                                                                                                |
| **D5 — Other-to-Owner evaluation** | **PARTIAL**                              | `compare_spk_sidecars.py` computes reliable long-utterance owner acceptance and Other-to-Owner rates with count gates, but its evaluation uses `voicedMs >= 4000`; it lacks the required 2–4-second bucket and complete minimum-classification-duration accounting. Add reliable-Other totals and acceptance checks for the required populations.                                                                                                         |
| **D6 — Unknown rate**              | **INCOMPLETE**                           | `unknown_rate_per_reason` counts reliable Unknowns without a 4-second filter, while its denominator is only reliable owner/other long utterances. The populations do not match, so the rate can exceed 100%. Define matched populations and test bounds.                                                                                                                                                                                                  |
| **D7 — STT `fallbackFrom`**        | **INCOMPLETE**                           | In `sttRouter.ts`, empty provider results are retained as `lastEmpty` but are not added to `fallbackFrom`. If a later provider succeeds, earlier empty providers are omitted. Correct this while preserving N1 semantics and add focused tests.                                                                                                                                                                                                           |
| **D8 — dependency/docs**           | **PARTIAL**                              | The Python channel-mismatch script imports `av`, but `scripts/spk-spike/requirements.txt` does not pin it. The numeric Q3 Model A values in the docs match the visible `ProfileConfig::for_model` values, but bucket wording needs reconciliation: offline evaluation’s `first_2s` means clips up to 2 seconds, while runtime short-threshold logic covers 2–4 seconds. Update dependency documentation and verify the full threshold table against code. |

The above describes code evidence, not acceptance of D2–D8 as completed. Public Q3 docs retain
UNVALIDATED warnings; do not weaken them.

### Q6 — default capture/ear settings

**IMPLEMENTED, focused-verified, not public.** Local branch `review/q6-default-capture-ear` at
`ca6976f…` contains the four settings-store and test files, based on public commit `7746f3d…`.
Changing the capture-floor default revealed a schema-marker persistence gap: turning the setting
off would revert to on after reload. The marker is now written by microphone-setting persistence,
not the unrelated Speaker ID toggle. Focused tests pass (22); `svelte-check` reports 0 errors and
warnings, and focused ESLint completed without errors. The pre-existing public
`feat/stt-fallback-chain` branch was not changed.

## 5. Security and publication risks

**VERIFIED within the four worktrees’ tracked and changed text files:** no provider-token pattern,
private-key block, user-specific absolute path pattern, tracked certificate/key filename, tracked
audio/database/log file, or tracked build-artifact path was detected. No root `.env` or
credential/certificate candidate file was found. The API-key settings UI is not itself a credential.
The generic credential scan found test/setting-context strings; no token-shaped credential was
identified. These are pattern-based checks, not a proof that all secrets are absent.

Potential personal-data review before publication: non-reserved email-like strings occur in
`src-tauri/src/gesture_web_tab.rs` and `src-tauri/tauri.conf.json`; reserved-example email strings
occur in Markdown renderer tests. Values are intentionally omitted here. Confirm the former are
intended public contact/metadata, not personal data.

Local-only data that must not be added to Git:

- The ignored Q3 SLR80 data directory contains 599 WAVs (325,943,284 bytes) and aggregate/manifest
  JSON. It is not a runtime VAD manifest and must not be published with this change.
- Nicetry has the same WAV subset, a large partial archive download, and ignored benchmark
  report/JSON outputs. Review licenses and content before any separate distribution; do not stage
  those directories.
- The code-defined app-data `dev-recordings` directory was checked and contained **0 files**.
- The protected untracked crate-local `Cargo.lock` must remain byte-for-byte unchanged.
- No tracked build output was found.

Do not include raw recordings, ignored datasets/results, local credentials, user-specific paths, or
the protected lockfile in a public commit.

## 6. Required validation commands

Run focused checks after each scoped change, then full Q3 verification before recommending a PR:

```powershell
pnpm exec vitest run src/lib/features/voice/services/__tests__/sileroVad.test.ts src/lib/features/voice/services/__tests__/offlineVadReplay.test.ts src/lib/features/voice/services/__tests__/offlineVadResampler.test.ts src/lib/features/voice/services/__tests__/liveStt.test.ts
pnpm exec svelte-check --tsconfig ./tsconfig.json
pnpm exec eslint <changed-files>
pnpm run build
cargo test --manifest-path src-tauri/Cargo.toml -p moe-spk --locked
```

For D1, launch the Tauri development app, select exactly the SLR80 audio folder, and run all 599
files through the isolated replay page. Verify the manifest has exactly 599 distinct source
filenames, one result per input, original-file SHA-256s, correct source metadata, explicit
success/failure outcomes, utterance `voicedMs`, model SHA-256, thresholds, null capture floor,
resampler/frame/batch/EOF policies, and per-file errors. Confirm all 599 were attempted and report
success and failure counts separately. Do not claim microphone equivalence or evaluator RMS
equivalence. Recheck the protected lock SHA before and after.

## 7. Next-team execution plan

Keep the requested order; do not combine branches or reorder without recording the reason:

1. Complete D1 production replay and generate/verify the manifest for all 599 WAVs.
2. Implement D2 evaluation buckets.
3. Implement D4 calibration configuration corrections.
4. Implement D5 Other-to-Owner evaluation.
5. Implement D6 Unknown-rate calculation.
6. Implement D7 STT `fallbackFrom` correction.
7. Implement D8 dependency and documentation updates.
8. Verify D3 regression coverage.
9. Run full Q3 verification.
10. Perform the Overall Audit covering H1–H3 and Q3 together.

Do not tune or promote speaker thresholds as a shortcut. Keep them marked UNVALIDATED until owner
recordings and the required acceptance evidence exist.

## 8. Review branches and definition of done

The prepared branches are `chore/chat-hardening` (`914697f…`), `review/q3-d1-wip`
(`58dd13e…`), `review/q6-default-capture-ear` (`ca6976f…`), and
`review/engineering-handoff` (local documentation branch). They are **local only** until
authenticated pushes are verified against GitHub’s public branch API. An initial Git push failed
with a connection reset; `gh auth status` reports no authenticated session. Public main remains
`6d0ba2c8ed55074b494b63e4fa462c3ae1d66309`.

The Nicetry two-commit `repository_check` gitlink change is not safe to publish: it points at a
nested repository with no `.gitmodules` mapping, and that nested repository could not be inspected.
Do not push local `main`.

Definition of done for the next team: public/local refs rechecked; H1–H3 and Q3 remain separate;
D1 manifest covers exactly 599 inputs with verified model and lock hashes; D2–D8 behaviors and
tests are complete; required checks pass; docs and security scan are updated; no raw dataset or
sensitive file is staged; and a final Overall Audit handoff clearly distinguishes local-only work
from public history. Do not push to or merge into main, and do not release without separate approval.

Definition of done for the next team: public/local refs rechecked; H1–H3 and Q3 remain separate;
D1 manifest covers exactly 599 inputs with verified model and lock hashes; D2–D8 behaviors and tests
are complete; required checks pass; docs and security scan are updated; no raw dataset or sensitive
file is staged; and a final Overall Audit handoff clearly distinguishes local-only work from public
history. Push/merge/release still require separate explicit authorization.

## 9. Audit evidence and limitations

Evidence collected: GitHub repository/branch/commit/compare API, `git ls-remote`, per-worktree
`git status`, branch/upstream/HEAD checks, `git rev-list`, local commit logs/diffs, tracked and
changed-file name/content-pattern scans that report paths only, local ignored dataset inventories,
the model/lock hashes, and focused H1/Q3/Q6 checks recorded above.

Public main was rechecked at `6d0ba2c8ed55074b494b63e4fa462c3ae1d66309` after the failed push
attempt. `gh` is unauthenticated and Git transport reset; no new public branch was verified. The
audit did not inspect SLR80 recording contents or run production VAD inference. The nested
`repository_check` repository could not be inspected. These are explicit limitations, not assumed
passes.
