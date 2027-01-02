# NCV1 roadmap and resume guide

Single source of truth for what is done, what is open, and how to pick the work back up after an
interruption (usage limit, new session, different person). Update this file in the same PR that
changes a work package (WP) status.

_Last updated: 2027-01-02 (Phase R started, baseline `main` = `66ee783`)._

## Standing rules

- `main` changes only through a pull request. The owner merges, and only when all four CI jobs
  (`lint-and-check`, `rust-gates`, `playwright-e2e`, `tauri-build`) are green.
- Never force-push, rewrite history, or use `--no-verify`. Add files by name.
- Do not change the CSP or the app `identifier` in `src-tauri/tauri.conf.json`.
- No new dependencies without approval. Free tier only. Never print or log API keys. No
  transcript or audio logging in production.
- Speaker ID stays shadow-only and default Off. The speaker label never goes to Gemini or chat.
  Only the approved Model A is used; all thresholds are unvalidated.
- Never commit a `Cargo.lock` under `src-tauri/crates/moe-spk`.

## Phase R: stabilise main and close leftovers

| WP  | Scope                                                                      | Branch                     | Status      |
| --- | -------------------------------------------------------------------------- | -------------------------- | ----------- |
| WP1 | Keep saved classic barge-in mode across the schema 3 migration (F1)        | `fix/q6-bargein-migration` | PR #3 open  |
| WP4 | `pnpm audit --prod` to 0 (zod bump, `ws`/`protobufjs` overrides)           | `chore/deps-audit`         | PR #4 open  |
| WP5 | Hygiene: remove `.cargo/config.toml`, guard `/d1-vad-replay`, logger, docs | `chore/hygiene-phase-r`    | this PR     |
| WP2 | Ear mode / capture floor safeguards, UI hint, evidence hooks               | `feat/q6-safeguards`       | not started |
| WP3 | Speaker-ID evaluator fixes D2-D6, D8 and missing router tests              | `feat/spk-d2-d8`           | not started |
| WP6 | Owner side: hands-on checks, baseline metrics, recount, branch protection  | (no branch)                | not started |
| WP7 | Closing sweep: rerun all gates on `main`, closing report                   | (from `main`)              | not started |

Merge order: WP1, WP4, then WP2 and WP3 (whichever is green first), then WP5.

### Exit criteria

- [ ] F1 fixed with tests (WP1)
- [ ] Ear/capture-floor safeguards, UI hint and evidence hooks merged (WP2)
- [ ] D2-D6 and D8 merged, D7 tests complete (WP3)
- [ ] `pnpm audit --prod` reports 0 (WP4)
- [ ] `.cargo/config.toml` removed (WP5)
- [ ] `/d1-vad-replay` redirects in production builds (WP5)
- [ ] Handoff, ROADMAP, README and speaker docs are current
- [ ] `main` CI: all four jobs green on the last commit
- [ ] Owner hands-on list done and the small-bug list closed
- [ ] Speaker recount result recorded in `docs/speaker-profiles.md` (owner supplies it)

### Owner-side steps

- Move the cargo setting `[build] jobs = 1` to the user-level config
  (`%USERPROFILE%\.cargo\config.toml`) if the machine needs it.
- Branch protection on `main`: GitHub Settings, Branches, add a rule for `main`, require a pull
  request and the four status checks above.

## Not in Phase R

Phase 1 acceptance trials, R5 data and Q4, the D1 runtime replay, new features (name cue, local
Gemma fallback, persistent memory, one-request barge-in, native AEC, GLT) and the release track
(README rewrite, installer test, NOTICE, code signing, GitHub Release).

## Resume protocol

Run these first; they tell you where things stand without relying on anyone's memory.

```bash
git fetch origin
git rev-parse origin/main                      # compare with the baseline above
gh api "repos/ubsb3171-lang/NCV1/pulls?state=all&per_page=20" \
  --jq '.[]|"#\(.number) \(.state) \(.head.ref) merged=\(.merged_at!=null)"'
gh api "repos/ubsb3171-lang/NCV1/actions/runs?per_page=10" \
  --jq '.workflow_runs[]|"\(.head_branch) \(.name) \(.status) \(.conclusion)"'
git branch -r --no-merged origin/main
```

Then:

1. Read the WP table above. The first WP that is not merged is the next one.
2. If its branch exists on `origin`, check it out (`git worktree add <dir> origin/<branch>`) and read
   the PR description, which lists what was done and which gates ran. Continue from there.
3. If it does not exist, create it from the latest `origin/main`.
4. One commit per item, failing test first. Push early so that progress is never only local.
5. Gates before every push: `pnpm vitest run`, `pnpm exec svelte-check`, `pnpm exec eslint .`,
   `pnpm exec prettier --check --end-of-line auto <changed ts/svelte/css/json/md>`,
   `pnpm check:ship-gate`, and for Rust/Python changes the `moe-spk` `cargo test` and
   `python -m pytest scripts/replay`. `git diff origin/main -- src-tauri/tauri.conf.json` must be
   empty. Do not format `.mjs` files.
6. Update the status column in this file in the PR that completes the WP.

## Decision log

- 2027-01-02: dependencies option b (zod bump plus `pnpm.overrides`); remove `.cargo/config.toml`
  from the repo; branch protection on `main`; `/d1-vad-replay` redirects in production builds.
