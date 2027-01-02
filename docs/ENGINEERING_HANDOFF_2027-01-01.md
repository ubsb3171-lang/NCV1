# NCV1 engineering handoff — 2027-01-01

> **Status: superseded by [ROADMAP.md](./ROADMAP.md).** This handoff is a snapshot of 2027-01-01
> (baseline `6d0ba2c`). Since then the Q3/D1, Q6 and hardening branches were merged into `main`; the
> rows below that call them review branches or Q6 "IMPLEMENTED" are out of date. Use ROADMAP.md for
> current status.

**Audit scope:** public GitHub repository and four local worktrees identified here as H1, Q3, Q6,
and Nicetry. Absolute machine paths are intentionally omitted from this public-facing handoff.

**Publication history:** H1–H3, Q3/D1-WIP, Q6, and this handoff were first published on separate
review branches. The user later explicitly authorized integration of all these changes into
`main`; the integration is performed as separate merges. D1 remains explicitly incomplete and is
not represented as runtime-verified.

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
The audit baseline was public main `6d0ba2c8ed55074b494b63e4fa462c3ae1d66309` (subject: “Render
numbered Burmese rows as tables”). Four public review branches were subsequently published; all
reported `protected=false`. The branches were then integrated into the `main`-based integration
branch under the user’s explicit instruction. Check the current `main` ref for its final SHA.

Relevant public refs and divergence from public `main`:

| Public branch                   | Latest commit                              | Public comparison to `main`   |
| ------------------------------- | ------------------------------------------ | ----------------------------- |
| `main`                          | `6d0ba2c8ed55074b494b63e4fa462c3ae1d66309` | base                          |
| `feat/spk-calibration`          | `2785159356089638727aba1adc266e80fa0b1ce0` | 15 ahead, 43 behind           |
| `feat/stt-fallback-chain`       | `7746f3d7e498ade4a655399114dfa95d1c014a4a` | 0 ahead, 43 behind            |
| `feat/spk-setup`                | `9d22259baa2fc5a3a2c36eb013ec2e47b98bdca7` | 0 ahead, 74 behind            |
| `feat/moe-spk`                  | `a2ecffda21ae922ca9b01f409580eb418a696fea` | 0 ahead, 92 behind            |
| `ci/rust-gates`                 | `cb16109a2163e4d86e98963cf510d207b20bf115` | 0 ahead, 60 behind            |
| `chore/chat-hardening`          | `914697f8ab260d5b5641c47c956ead2340bb9dcd` | H1–H3 review branch, retained |
| `review/q3-d1-wip`              | `58dd13e537fc56cd350e9bb31c2e4bb4ef6a589c` | P2 + D1 WIP, retained         |
| `review/q6-default-capture-ear` | `ca6976f141ef9216e5b6d9fcc65d4390cbe5db94` | Q6 review branch, retained    |
| `review/engineering-handoff`    | `e8414fc0b9ae1c22930da435517202bd1823df2e` | handoff branch, retained      |

The full branch list is available from the GitHub branches page. Review URLs remain available:

- [H1–H3 review](https://github.com/ubsb3171-lang/NCV1/tree/chore/chat-hardening)
- [Q3 D1 WIP review](https://github.com/ubsb3171-lang/NCV1/tree/review/q3-d1-wip)
- [Q6 settings review](https://github.com/ubsb3171-lang/NCV1/tree/review/q6-default-capture-ear)
- [Engineering handoff](https://github.com/ubsb3171-lang/NCV1/tree/review/engineering-handoff)

### Public reachability

- **H1–H3:** the exact three commits were published on `chore/chat-hardening` and are included in
  the main integration:
  - `be137a79ffd458998d0bb1fd39ece7f2c750c66b` — Fix DOMPurify security advisories
  - `a316daa9dfade6bb27a648b50a4515f601450d45` — Harden development error diagnostics
  - `914697f8ab260d5b5641c47c956ead2340bb9dcd` — Add Markdown XSS regression coverage
- **Q3 P2 merge:** `4eeec9174609cd72999a8d78d6fb3efdc1c947f7` is included in the main integration;
  its parents are public Q3 tip `2785159…` and baseline public main `6d0ba2c…`.
- **Q3 P1 feature history: PUBLIC on its feature branch.** The current public
  `feat/spk-calibration` ref remains at `2785159…`; its commits were included through the explicit
  main integration.
- **D1: PUBLIC WIP, INCOMPLETE.** WIP commit `58dd13e…` preserves P2 history and is included in
  main. The README states that 0 of 599 files were processed and no manifest/runtime measurements
  exist.
- Q6 base `7746f3d…` is public as `feat/stt-fallback-chain`; Q6 changes at `ca6976f…` are included
  in main.
- The handoff is on `review/engineering-handoff` and included in the main integration.

The GitHub CLI was not authenticated (`gh auth login` is not configured). Review-branch pushes used
the Git transport’s configured credentials; no credential values were accessed or reported. Public
refs were independently verified through GitHub’s anonymous API and `git ls-remote`.

## 3. Local worktree inventory

Local upstream counts below use each worktree’s existing remote-tracking refs, which were compared
against the public refs above. “Ahead/behind” means local HEAD relative to the named upstream;
working-tree changes are listed separately.

| Worktree    | Current branch / HEAD                               | Upstream relation                                       | Working-tree state                                                                  | Publication assessment                         |
| ----------- | --------------------------------------------------- | ------------------------------------------------------- | ----------------------------------------------------------------------------------- | ---------------------------------------------- |
| Integration | `publish/main-integration-2027-01-01` / `13d8d487…` | Based on audit-base main; separate review-branch merges | D7 regression fix and handoff updates pending commit; ignored voice models excluded | Candidate for authorized main integration      |
| Q3          | `review/q3-d1-wip` / `58dd13e…`                     | based on P2 merge `4eeec917…`; includes Q3 history      | Protected lock remains untracked                                                    | WIP review branch retained; changes integrated |
| Q6          | `review/q6-default-capture-ear` / `ca6976f…`        | based on public commit `7746f3d…`                       | Clean                                                                               | Review branch retained; changes integrated     |
| Nicetry     | local `main` / `997221a4…`                          | 2 ahead, 43 behind audit-base main                      | Local-only gitlink commits preserved                                                | Never push this local branch                   |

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

**VERIFIED and integrated:** `chore/chat-hardening` contains exactly the three expected commits,
originally based directly on audit-base public main. Focused Markdown/XSS and error-diagnostics
tests passed (47 tests); `svelte-check` reported 0 errors and warnings, and focused ESLint completed
without errors. The production dependency audit still reports 8 advisories (6 high, 1 moderate, 1 low),
including findings in `zod` and transitive `ws`; triage them against public-main baseline before
calling the dependency audit complete. No credentials were found in the changes; test strings
that resemble secrets are deliberately fake fixtures and their output is sanitized. Keep H1–H3
separate from Q3.

### Q3 P1–P2 status

- **P1: IMPLEMENTED, integrated into main, calibration still unvalidated.** The Q3 feature history
  was merged into main through the review integration; Q3 thresholds remain UNVALIDATED.
  Existing Q3 code includes profile enrollment/classification gates, calibration/evaluation tooling,
  sidecar comparisons, and documentation. Speaker thresholds are explicitly marked
  **UNVALIDATED**.
- **P2: VERIFIED and integrated into main.** Merge commit `4eeec917…` merges Q3 tip `2785159…`
  with audit-base main `6d0ba2c…`; `review/q3-d1-wip` preserves it as parent history.

## 4. D1–D8 status

### D1 — runtime VAD voiced duration

**IMPLEMENTED BUT NOT RUNTIME-VERIFIED; production batch BLOCKED.** Main and public review branch
`review/q3-d1-wip` at `58dd13e…` contain the isolated `/d1-vad-replay` developer route and offline
runner, PCM16 mono WAV decoder, shared
deterministic resampler, `SileroVad.finishInput()` drain/finalization, and manifest export. The
runner uses the production `SileroVad` state machine and Tauri `vadReset`/`vadProcess` route, disables
the capture floor, appends the documented EOF silence, and records failures separately from
successful zero-utterance files. It does not open the microphone, mount Live Call, invoke STT, or
write Dev Recorder sidecars.

The local model file SHA-256 was verified as
`F6F4407B41E05E277E7F5CFD9B9AE957B1DFE763C6076A934734C0B448E09B31`. The README explicitly says
the 599 source files have not been processed: **0 production replay attempts**, no manifest, and no
runtime measurements. The replay itself has not run. The commit is explicitly WIP; do not treat
mock-infer unit tests or a successful generic app launch as real Rust/ONNX measurements or as a
completed batch.

After the WIP commit, focused VAD/replay/resampler/Live STT tests passed (65); `svelte-check`
reported 0 errors and 0 warnings. Focused ESLint reported 0 errors and an unused-variable warning
in `liveStt.ts`. These checks do not replace the 599-file production replay. The integrated frontend
build completed successfully with chunk-size warnings.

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
| **D7 — STT `fallbackFrom`**        | **VERIFIED, focused tests**              | `sttRouter.ts` now records an empty provider in `fallbackFrom` when a later provider succeeds, while keeping the final selected empty provider out of its own `fallbackFrom`. The focused router/live retry suite passes (45 tests); preserve the regression coverage during full Q3 verification.                                                                                                                                                        |
| **D8 — dependency/docs**           | **PARTIAL**                              | The Python channel-mismatch script imports `av`, but `scripts/spk-spike/requirements.txt` does not pin it. The numeric Q3 Model A values in the docs match the visible `ProfileConfig::for_model` values, but bucket wording needs reconciliation: offline evaluation’s `first_2s` means clips up to 2 seconds, while runtime short-threshold logic covers 2–4 seconds. Update dependency documentation and verify the full threshold table against code. |

The above describes code evidence, not acceptance of D2–D8 as completed. Public Q3 docs retain
UNVALIDATED warnings; do not weaken them.

### Q6 — default capture/ear settings

**IMPLEMENTED, focused-verified, integrated into main.** `review/q6-default-capture-ear` at
`ca6976f…` contains the four settings-store and test files, based on public commit `7746f3d…`.
Changing the capture-floor default revealed a schema-marker persistence gap: turning the setting
off would revert to on after reload. The marker is now written by microphone-setting persistence,
not the unrelated Speaker ID toggle. Focused tests pass (22); `svelte-check` reports 0 errors and
warnings, and focused ESLint completed without errors. The pre-existing public
`feat/stt-fallback-chain` branch was not changed.

### Requested runtime integration

The public-main integration also restores full grid lines around all Markdown table cells; the
renderer previously drew only horizontal row separators. A root `.cargo/config.toml` limits Cargo
build concurrency to one job to reduce peak memory during `pnpm run tauri dev` on this low-memory
Windows machine. Both are separate commits from the feature-branch merges. The integrated frontend
build passed. On Windows, the first Tauri attempt failed because the ignored local STT model resource
directory was absent. After using the documented `scripts/copy-voice-models.ps1` setup, the
integrated `pnpm run tauri dev` compiled successfully; `app.exe` remained responsive and Vite
returned HTTP 200. The copied voice models are ignored local assets and are not part of publication.
This generic app launch does not resolve D1’s missing 599-file production replay.

## 5. Security and publication risks

**VERIFIED within the four worktrees’ tracked and changed text files:** no provider-token pattern,
private-key block, user-specific absolute path pattern, tracked certificate/key filename, tracked
audio/database/log file, or tracked build-artifact path was detected. No root `.env` or
credential/certificate candidate file was found. The API-key settings UI is not itself a credential.
The generic credential scan found test/setting-context strings; no token-shaped credential was
identified. These are pattern-based checks, not a proof that all secrets are absent.

Existing public-main files `src-tauri/src/gesture_web_tab.rs` and `src-tauri/tauri.conf.json`
contain non-reserved email-like strings; reserved-example email strings occur in Markdown renderer
tests. Values are omitted. These are pre-existing base content, not introduced by the review
branches. Review them before future edits or copying the files to another repository.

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
6. Verify the D7 STT `fallbackFrom` correction and its regression tests (implemented in the integration).
7. Implement D8 dependency and documentation updates.
8. Verify D3 regression coverage.
9. Run full Q3 verification.
10. Perform the Overall Audit covering H1–H3 and Q3 together.

Do not tune or promote speaker thresholds as a shortcut. Keep them marked UNVALIDATED until owner
recordings and the required acceptance evidence exist.

## 8. Review branches and definition of done

Published review branches and their verified heads:

| Branch                          | HEAD                                                                                                          | Public URL                                                               |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `chore/chat-hardening`          | `914697f8ab260d5b5641c47c956ead2340bb9dcd`                                                                    | https://github.com/ubsb3171-lang/NCV1/tree/chore/chat-hardening          |
| `review/q3-d1-wip`              | `58dd13e537fc56cd350e9bb31c2e4bb4ef6a589c`                                                                    | https://github.com/ubsb3171-lang/NCV1/tree/review/q3-d1-wip              |
| `review/q6-default-capture-ear` | `ca6976f141ef9216e5b6d9fcc65d4390cbe5db94`                                                                    | https://github.com/ubsb3171-lang/NCV1/tree/review/q6-default-capture-ear |
| `review/engineering-handoff`    | `c4f3fc149a06174fbaf38b00a9d33e604d9bb172` (initial published handoff commit; a status-update commit follows) | https://github.com/ubsb3171-lang/NCV1/tree/review/engineering-handoff    |

The review branches were created with one atomic, non-forced push. Their heads were verified through
`git ls-remote` and the public API. The GitHub CLI itself is not authenticated, but Git transport
credentials were available. The feature branches, handoff, table-grid restoration, and low-memory Cargo setting were then
integrated into public main under explicit user authorization; see the current main ref and its
merge history for the integration SHA.

The Nicetry two-commit `repository_check` gitlink change is not safe to publish: it points at a
nested repository with no `.gitmodules` mapping, and that nested repository could not be inspected.
Do not push the separate stale Nicetry local `main`.

Definition of done for the next team: public/local refs rechecked; H1–H3 and Q3 review histories
remain separate;
D1 manifest covers exactly 599 inputs with verified model and lock hashes; D2–D8 behaviors and tests
are complete; required checks pass; docs and security scan are updated; no raw dataset or sensitive
file is staged; and a final Overall Audit handoff clearly distinguishes local-only work from public
history. Do not push to or merge into main; obtain separate approval for any merge or release.

## 9. Audit evidence and limitations

Evidence collected: GitHub repository/branch/commit/compare API, `git ls-remote`, per-worktree
`git status`, branch/upstream/HEAD checks, `git rev-list`, local commit logs/diffs, tracked and
changed-file name/content-pattern scans that report paths only, local ignored dataset inventories,
the model/lock hashes, and focused H1/Q3/Q6 checks recorded above.

Public main was verified before this explicit integration at
`6d0ba2c8ed55074b494b63e4fa462c3ae1d66309`; the integration is a non-force fast-forward containing
separate merge commits. The four review branch heads were verified through `git ls-remote` and the
public API. The audit did not inspect SLR80 recording contents or run production VAD inference. The
nested `repository_check` repository could not be inspected. These are explicit limitations, not
assumed passes.
