# unflub

System-wide, phone-style autocorrect. RMGN product, site at unflub.rmgn.net (Vercel), API at api.rmgn.net, files at
dl.rmgn.net. All app/CI domains are rmgn.net since 2026-11-17 (bundle id stays `ca.rmgn.unflub`).
Keep `CLAUDE.md` identical in substance.

Git workflow: PRs. Branch `type/topic`, open a PR on ReimagineMedias/unflub, merge only when the owner says so (rebase merge, so every
conventional commit lands on main; squash and merge commits are turned off in the repo settings).
Repo is private until v0.1, then flipped public.

## Findings

- Build from PowerShell, not Git Bash: Git Bash's `/usr/bin/link` shadows MSVC `link.exe` and every link fails.
- Windows `ISpellChecker` measured 2026-11-16: `Check` on a correct word ~0.04 ms, `Suggest` 5-100 ms. Only `Check` (and the
  auto-replace lookup via `ComprehensiveCheck`, when fast) may run on the hook path. Top suggestion right on 20/23 real typos;
  it flags identifiers like `useState`, so code-skip rules matter.
- The hook path budget is 1 ms worst case; corrections are applied synchronously inside the hook so fast typing can't interleave.
- Brand: default theme palette `#2D1916` espresso, `#79453A` brown, `#F2E6E3` blush paper, `#B06A5C` rose. Other themes
  (RMGN paper, quiet ink, System accent) are settings, not replacements. Fonts Manrope + IBM Plex Mono.
- Pill default: brief underline on the fixed word plus a small capsule (~1 s). Capsule, underline-only and off are all settings.
- Core engine (`crates/unflub-core`): SymSpell (MIT) frequency lists in `data/`, embedded with `include_str!`. Index build
  ~100 ms release, ~15 MB heap. Boundary decision p99 ~90 us, hard unknown words ~150 us max. Ranking weights live in
  `src/rank.rs` (`TUNING`) and `src/distance.rs`; after changing them run
  `cargo test --release -p unflub-core --test corpus -- --nocapture` (owner corpus 23/25, common typos 108/111 since
  2026-11-25), `cargo run --release -p unflub-core --example bench` and the quality gate
  `cargo run --release -p unflub-core --example quality -- --check perf/limits.toml` (5.7 false fixes per 10k clean
  words, 86.24 % exact, 1.54 % wrong since 2026-11-25; `--dump <dir>` lists every false fix). Its corpora in
  `data/quality/` are LF with `-text` in .gitattributes: the lab's CRLF copies never split into paragraphs.
- Engine word lists (2026-11-25): `misspellings.txt` (typo and fix, taken before ranking, never a known word: the
  place for a typo a frequent neighbour wins), `protected_words.txt` (shorthand, brands, lowercase names: never
  corrected or suggested), and words from `extra_words`/`tech_words`/`spelling_variants` are "curated": never
  rewritten when only the OS checker flags them. A slip of a very common word (amd, ssd, gst) stays off the
  protected list. The synthetic quality typos include `wth` for `with` 10 times, now left alone on purpose (#36).
- Screen reader announcements (`announce.rs`, #79): a UIA notification on the focused window's host provider
  (`UiaHostProviderFromHwnd`), raised on `unflub-announce` from the engine thread, only with `announceFixes` and the `announce_enabled` remote flag on,
  `SPI_GETSCREENREADER` set and `policy::keep_words` true. Not on a window of our own: NVDA drops notifications from
  background apps (`event_UIA_notification` in NVDA's `NVDAObjects/UIA/__init__.py`). Never raise one from a test.
- Pill (`overlay.rs`, `caret.rs`): `cargo run -p unflub-windows --example pill_snapshot` renders every style offscreen to
  `.local/pill/*.png` without showing a window; check visuals there, never by running the hook. Fonts resolve to
  Segoe UI Variable Text and Cascadia Mono on Windows 11. Software Direct2D renderer setup is ~2 ms warm (26 ms on
  first DLL load), so it is dropped whenever the pill hides.
- No caret position (pill skipped): terminals, games, canvas editors, and browser/XAML fields whose UIA provider has no
  TextPattern. A Win32 caret gives only the line; the word width is estimated (0.37 x line height per letter).
- Windows `ComprehensiveCheck` measured 2026-11-16 (Windows 11 26300, en-US): ~3 ms per typo, and its auto-replace list
  has `recieve`->`receive`, `becuase`->`because` but nothing for `teh`. `CORRECTIVE_ACTION_REPLACE` is rare; don't rely on it.
- `unflub-windows` tests call the real `ISpellChecker` but never install hooks or inject input. Try the hook live with
  `cargo run --release --bin unflub-cli -- --demo` (rules teh/adn/recieve). Never run it in automation on a machine someone
  is typing on, except with `--dry-run`.
- Windows `ISpellChecker::Check` reports any word of 64+ UTF-16 units as correct.
- Fixes type each character with its key on the focused app's layout (`inject::with_keys`: `VkKeyScanExW`, checked
  with `ToUnicodeEx` against Shift and Caps Lock, no AltGr, no dead keys), pressing and releasing Shift around them
  and leaving it as the user holds it (`key_events`). Only characters without such a key go as `KEYEVENTF_UNICODE`
  packets: the Windows 11 Notepad (11.26xx) turns those into spaces (#33; what is left is #190). While the user holds
  Shift, unshifted characters stay packets so a batch never touches Shift (lone Shift taps open JetBrains' Search
  Everywhere); in apps that drop packets (`inject::PACKETS_BECOME_SPACES`: notepad.exe) such a fix is skipped instead.
  A partial SendInput is unwound by what is down (`unwind_injection`, `unwind_keys`), never by pairs.
- Two processes since 2026-11-17: `unflub-engine.exe` (`crates/unflub-engine`: hook, engine, spell checker, pill; no
  network code) and `unflub.exe` (tray, settings, tour, updater, remote config, stats, crash reports). The app spawns
  the engine beside itself (`app/src-tauri/src/engine.rs`, kill-on-close Job Object, restart backoff 1 s doubling to
  5 min), over a per-user named pipe (DACL = user SID, mandatory label at the app's integrity level, `PIPE_REJECT_REMOTE_CLIENTS`, first instance, client pid
  checked) with 4-byte-length JSON frames and a `Hello`/`Welcome` protocol version. Pause ends the engine process.
  `npm run tauri dev` still installs a real keyboard hook (through the engine): never in automation. Test IPC with
  `unflub-engine --test-ipc` (never hooks; `crates/unflub-engine/tests/ipc.rs`) or the in-process pipe pair tests.
- No-network guard: `cargo test -p unflub-engine --test no_network -- --nocapture` (`cargo tree -p unflub-engine -e
  normal --target all`, fails on reqwest/hyper/h2/ureq/isahc/curl/surf/sentry/tauri/rustls/native-tls/openssl
  families and on `Win32_Networking*` or winapi socket features). Verified it fails when reqwest or
  `Win32_Networking_WinSock` is added. The app's `windows` features don't leak into the engine's tree.
- Engine sidecar packaging: `bundle.externalBin = ["binaries/unflub-engine"]`; `beforeBuildCommand` runs
  `scripts/build-engine.mjs` (honours `TAURI_ENV_TARGET_TRIPLE`, copies to `app/src-tauri/binaries/`, git-ignored).
  `app/src-tauri/build.rs` removes externalBin through `TAURI_CONFIG` unless it is a release build under the Tauri CLI
  (`TAURI_ENV_PLATFORM` set), because tauri-build copies the sidecar into `target/<profile>/unflub-engine.exe`, the
  same path Cargo builds the engine to, and errors if it is missing. Plain cargo builds, clippy and tests need nothing
  in `binaries/`.
- Undo (since 2026-11-17): double Backspace by default (`undoMode` twice/once/off, settings schema v2), the first
  Backspace is held by the hook (`Action::HoldBackspace`, pill "Undo?" in the alert red) and released before any
  other key-down through the replay pipeline. A click drops it. A same-element focus event sends it.
  When focus leaves, the hold ends and the key is set aside. It is sent only if focus returns within
  one second to the original element with its own child ID and no input was missed (`policy::HeldFocus`,
  #66). Pause or quit sends a Backspace that is still held at its original focus. Learning after
  `learnAfterUndos` undos (default 2), counts in `undo-counts.json` only with Stats "Keep a list" on, none while learning is off; Clear history clears them (engine too, via `undo_counts_epoch`). Never call `ISpellChecker::Add` (shared Windows
  dictionary); `spell.rs` has a test that scans the workspace for it.
- Engine panics: the engine's hook writes `engine-crash.json` (Sentry event JSON: `symbolic` debug images use the
  field names `name` and `id`, not `code_file`/`debug_id`) and ends the process with `TerminateProcess` (exit 101);
  `abort()` started Windows Error Reporting and took seconds. The default panic hook is not called: it prints the
  message, which may hold typed text.
- App panics relaunch it (#137, `relaunch.rs`): the hook starts `unflub.exe --background --after-crash <pid>
  [--paused-until <n>]` with `CreateProcessW` (no inherited handles, breaks away from any job) then terminates. Cap 3
  per hour in local `relaunches.json`; never in debug builds, `--perf-idle`, while quitting, or outside
  `install::login_allowed`. The new copy waits up to 5 s for the old pid before the single-instance check, keeps the
  pause, and opens a window only if the tour wasn't finished. Try it on an installed release copy: quit unflub, run
  `unflub.exe --test-panic` with `UNFLUB_TEST_PANIC=1` (panics 5 s after start; report tagged `test_panic`, not counted
  in usage stats; a real hook, so never in automation).
- UI Automation (and MSAA) queries switch on Chromium's accessibility tree, costing CPU and memory in Chrome and Electron.
  The adapter asks UIA only on focus changes, clicks, Tab and Enter. Every field, standard edits included, is secure
  until UIA clears it (#40); a standard edit UIA already cleared stays cleared for Enter or a click in the same HWND.
  Without UIA, standard edits (Edit, RichEdit*) go by ES_PASSWORD alone and unknown classes stay secure. Secure also
  covers: ES_PASSWORD ever seen on that HWND, an edit whose UIA name/automation id/help text says password or PIN
  (`focus::names_a_password`), and a UIA runtime id seen as a password field under the same foreground window
  (`SeenPasswords`), so "Show password" and EM_SETPASSWORDCHAR(0) don't unlock corrections. Letters typed while
  the answer is pending are kept by the hook (`policy::PendingWord`, never given to the engine) and fed in order if
  UIA clears the field before the word ends, so the first word after Enter or a click is still fixed (#110). Tests
  only create the UIA client and never query an app.
- Perf gate (`docs/performance.md`, limits in `perf/limits.toml` with measured values in comments): core bench
  `cargo run --release -p unflub-core --example bench -- --check perf/limits.toml [--json]`, Windows idle footprint
  `pwsh perf/idle.ps1`, low-end sim `pwsh perf/lowend.ps1` (Job Object via `examples/jobrun.rs`). The scripts run
  `unflub-cli --dry-run --pill off`: hook and engine live, but every action is vetoed (`policy::DRY_RUN`), so nothing is
  injected or swallowed. Safe on a machine someone is typing on; they stop only processes they started.
- Idle of the pair measured 2026-11-17 (`pwsh perf/idle.ps1`, `unflub.exe --perf-idle <dir>`: temp settings, no
  network, no single instance, dry-run engine; a second tray icon shows for 25 s): engine 19.5-19.8 MB private, app
  4.3-4.4 MB, both 23.8-24.0 MB; CPU 0-0.047 s per 20 s; app has 40 threads (async runtime, one per core).
- Idle of `unflub-cli` measured 2026-11-16 (dry run, pill off): private 18.8 MB, working set 38-40 MB, ~0.03 s CPU per 20 s, 12
  threads dropping to 9 after ~1 min (Windows thread-pool workers from DLL loading retire), ~210 handles.
- A Job Object hard CPU cap is a duty cycle: at 25 % of one core the job runs ~150 ms then pauses ~430 ms. Work that
  fits in one burst (index build) runs at full speed; it doesn't simulate a slower clock.
- Windows PowerShell 5.1: `$PSScriptRoot` can be empty in `param()` defaults, and a native command's stderr throws
  under `$ErrorActionPreference = 'Stop'`. The perf scripts handle both.
- Release conventions (2026-11-17): SemVer tags `vX.Y.Z`, betas `X.Y.Z-beta.N` (beta channel, GitHub pre-release,
  setup.exe only since WiX rejects pre-release versions). `node scripts/prepare-release.mjs <v> --pr` opens the
  `chore(release): <v>` PR with CHANGELOG.md; rebase-merging it makes `release-tag.yml` tag and dispatch Release.
  GitHub Actions minutes: the repo is public since 2026-11-17 (free); the private rmgn-api repo shares the org's
  2,000 free minutes, so keep macOS/Windows CI off private repos.
- Releases: see `docs/releasing.md`. A `v*.*.*` tag runs `.github/workflows/release.yml`: build, sign, VirusTotal,
  attest, attach installers + `.sig` to a draft GitHub Release (installers live there; no R2), then register with
  `POST api.rmgn.net/unflub/v1/admin/releases` (`scripts/register-release.mjs`: file, signature, sha256, size; lands
  PAUSED at 0%; CI's token can only register). rmgn-api's publish step builds dl.rmgn.net (signed manifests,
  `tauri-*.json`, redirects to the GitHub assets). The owner publishes the draft
  (draft assets aren't downloadable), then rolls out (5% > 25% > 100%, pause, block, min_version) in
  `https://api.rmgn.net/dashboard/?product=unflub` (Cloudflare Access), never from CI. API contract:
  `D:\Code\rmgn-api\docs\unflub-contract.md`. `latest.json` is still generated (`scripts/updater-manifest.mjs`) but unused. `node scripts/bump-version.mjs <v>` keeps
  the version locations in sync (CI runs `--check`); the site's `SITE.version` (`site/src/data/site.ts`) follows
  stable versions only, so a beta leaves it alone. macOS/Linux matrix rows exist with `"enabled": false`.
  The About page notes come from `release/notes/<version>.txt` when it exists (written by hand), else from commit subjects.
- Updater signing keypair: `D:\Code\unflub\.local\updater\unflub-updater.key` and `.password` (git-ignored; never print
  or commit). Only the public key is in `tauri.conf.json`. Updater artifacts are on only with
  `--config src-tauri/tauri.release.conf.json`, so a plain `npm run tauri build` needs no key. CI builds without it and
  signs in the release job's "Updater signatures" step (`tauri signer sign --app-version`, #122); the build jobs have
  no environment and never see the key.
- Updates are static (`updates.rs`, `manifest.rs`, `remote.rs`): check ~2 min after launch then daily (min interval
  from the manifest's flags). Fetch `dl.rmgn.net/unflub/manifest/{channel}.json` + `.sig` (Ed25519 over the exact
  bytes, keys in `keys.rs`, ETag cached in `<data>/manifest/`); reject unsigned/invalid/>256 KB/older-`generated_at`
  and keep the last good one. Eligibility (kill switch, blocked/below-min critical, bucket < rollout) runs in the app
  with the local bucket (`net.rs`, never sent); only then the updater gets
  `dl.rmgn.net/unflub/{version}/tauri-{target}-{arch}.json`, accepts exactly that version (rollbacks work), and its
  URL/signature must equal the manifest's; installer bytes must match the manifest's sha256/size. Installer URLs:
  GitHub Release assets or dl.rmgn.net (302 to them); redirects only to that GitHub path and GitHub's asset hosts
  (`links.rs`). Update requests carry only `User-Agent`; no install id. `X-First: week,month` goes only on the daily stats report (contract v2). `keys.rs` holds the production
  key `76df971d6ca36a1a` (2026-11-17; rotate by adding the new key first). `autoUpdate` downloads + verifies in the background to `%LOCALAPPDATA%\ca.rmgn.unflub\updates`
  (SHA-256 re-checked before install); install only on Restart now or tray Quit. A download kept across a restart
  is dropped unless the cached verified manifest still offers that exact file (`still_offered`). Only `install-source` = installer
  self-updates (`install.rs`); winget, chocolatey, scoop, store show "Update with ..." instead. Release builds only.
- Privacy/network map is in `docs/architecture.md#network-and-privacy`. Usage stats (`usage.rs`) and crash reports
  (`crash.rs`, Sentry, inert without `SENTRY_DSN` at build time) default ON. The tour asks only about crash reports and
  shows the Terms line on its last step; usage stats are switched off only in Settings > Privacy. Tests pin the payload
  keys to the contract allowlist. Usage report schema 3 since 2026-11-25 (spec `.local/telemetry-v3-spec.md`; the API
  must accept 3 before an app sending it ships): one frozen report per day (retried alone while the next day counts),
  counts capped at 1,000,000 and minutes at 1440, worst-case body ~1.8 KB of the 2 KB limit (size test). App categories
  come from `crates/unflub-engine/src/category.rs` in the engine; only the category crosses the pipe. First-run day and
  tour outcome live in `install-facts.json` (`facts.rs`), sent only as buckets. The window reports what Rust can't see
  through `usage_event` (`stats_page_view`, `tour_replay`, `tour_completed`, `tour_skipped`, `update_dismissed`).
  Manifest flags (`remote.rs`) may only switch things off (tested). Machine
  policy `HKLM\Software\Policies\RMGN\unflub` (`managed.rs`). Typo-fix pair sharing was cut from v0.1.
- Settings have `schemaVersion` (`migrations.rs`, step by step, keeps `settings.json.v<N>`), and unknown fields survive
  in `Settings::extra`. The usage-stats and crash-report switches are also kept in `privacy-switches.json`; an off in
  either file wins, so a corrupt or downgraded settings.json never turns telemetry back on (#134). Only settings,
  privacy switches and crash files are in `%APPDATA%` (roaming); stats, undo counts, usage, install facts, rollout bucket, update stamp
  and manifest cache are in `%LOCALAPPDATA%\ca.rmgn.unflub` (`files::MACHINE_STATE`, moved once at startup, #120). All window strings are in `app/src/i18n/en.ts` (`t()`), tray strings in `strings.rs`. External
  links only via `<ExternalLink>` / tauri-plugin-opener (scoped to github.com and unflub.rmgn.net); a cargo test fails
  on raw `<a>` in `app/src`.
- The hook ignores unflub's own exe (HookOptions.excluded_apps), so Settings is never autocorrected; the first-run
  tour's practice box uses a separate engine over IPC (`tour.rs`). Its keydowns go there one by one; text that comes
  without a predictable key (AltGr, voice typing, touch keyboards) comes through the native `beforeinput`, and an IME
  composition is left alone (engine answers wait) until `compositionend`, then dropped and re-sent so its words are checked
  (`app/src/tourInput.ts`, #92). CI runs `node --test "src/*.test.mjs"` in `app`. The adapter's hook watchdog (GetLastInputInfo vs
  last callback, plus resume/unlock re-arm) reinstalls dropped LL hooks (`HookEvent::HooksReinstalled`). Its backoff
  resets only after a real callback following a reinstall, and a resume re-arms once (`ResumeGate`); both are pure
  logic tested in `hook.rs`. Input to a higher-integrity (elevated) foreground window or the secure desktop, and
  input before a foreground switch, is excused (UIPI hides it from LL hooks; #135). A failed keyboard reinstall sends
  `KeyboardHookLost`, retried every watchdog tick; the engine turns it into `Ready { hooked: false }` (#143).
- Preview the settings UI in a plain browser (`cd app; npx vite`): query params `?welcome` (first run), `?page=tour`,
  `?update=ready&critical`, `?crash`, `?managed`, `?source=scoop`, `?statsError`, `?theme=ink&mode=dark`,
  `?interference`, `?saveError=<code>` (every save fails with that code). The mock refuses invalid shortcuts like the
  app. Saving in the preview reloads the mock settings, so `?theme`/`?mode` drop after the first change. `npm test`
  in `app/` (CI) runs `src/*.test.mjs`, including CSS invariants in `layout.test.mjs` (only `main` scrolls,
  `color-scheme` on body, not the root: a dark root may paint an opaque canvas behind the System theme, unchecked in
  Tauri). Browser checks (window never scrolls at 880x620 and 680x520, Advanced, Stats focus): `node
  scripts/check-layout.mjs http://localhost:<vite port>/`, local Chrome, not in CI.
- Settings commands fail with a stable code (`Refusal::code` in settings.rs; `failed` for anything else), never
  the English message; the window words them in `app/src/settingsError.ts` (a settings.rs test checks the list).
- Uninstall: Tauri's NSIS template already deletes `HKCU\...\Run\unflub` (not on `/UPDATE`) and has a "Delete the
  application data" checkbox; `app/src-tauri/windows/installer-hooks.nsh` removes the StartupApproved value and
  `HKCU\Software\Reimagine Media (RMGN)\unflub` (MANUKEY follows `bundle.publisher`), and `install-source`;
  `uninstall-cleanup.wxs` does the login entry for the MSI. Start at login follows the
  registry (Run entry plus Task Manager's StartupApproved flag) at startup and when the window loads, and is never
  written back on its own. Only installed copies may write it (`install::login_allowed`: `%LOCALAPPDATA%\unflub`,
  Program Files\unflub, Scoop `apps\unflub\current`); a release build run from `target\release` registered itself
  once before this rule, so never run one with startAtLogin on outside that check.
- Binaries: the tray app's executable is `unflub.exe` (`[[bin]] name = "unflub"` in `app/src-tauri/Cargo.toml`; the
  package stays `unflub-app`); the keyboard engine is `unflub-engine.exe` (`crates/unflub-engine`); the headless
  developer runner is `unflub-cli` (`crates/unflub-windows/src/bin/unflub-cli`, whole stack in one process).
- Site (`site/`): Astro static on Vercel (project "unflub", team rmgn1), deployed by `.github/workflows/site.yml` with
  the pinned Vercel CLI (Hobby has no Git integration for a private org repo): PR previews with a comment, production
  on main, then an IndexNow ping (`site/scripts/indexnow.mjs`, key file `site/public/<32 hex>.txt`). Headers, CSP,
  trailing slashes and caching live in `site/vercel.json`, which `scripts/serve.mjs` and the tests also read. CI only
  checks, builds and tests. Performance figures live in `site/src/data/performance.ts`; keep them in step with
  docs/performance.md. Scripts must stay external files (the CSP has no 'unsafe-inline' for scripts; a test enforces it).
- Site privacy copy (owner, 2026-11-17; stats decision 2026-11-25): "Nothing you type leaves your computer." The
  update check sends only `User-Agent: unflub/{version}` (`app/src-tauri/src/net.rs`); first-of-week/month flags ride
  on the stats report (`X-First`). Usage stats are on by default with no first-run question: the first-run screen says
  "unflub is free and self-funded. By continuing, you agree to the Terms." (links /terms/ and /privacy/), and the
  switch lives in Settings > Privacy. /privacy/ lists every v3 report group (spec: `.local/telemetry-v3-spec.md` in
  the main checkout); keep it in step when the report changes. Crash reports are asked after each crash (Send, Don't
  send, Always send). Typo pairs are not collected. The app's Stats page is local only. /terms/ is plain-language
  (MIT, as is, Ontario law, dated at the top). The home section stays one short statement. A test rejects the old
  ID/typo-pair wording, including the phrase "install ID", so say "an ID for your copy of unflub" instead.
  Sponsor/star links come from `SITE.sponsor` and `SITE.repo` in `site/src/data/site.ts`.
- Site design (owner, 2026-11-17): white day page, studio-lit capsule and grey cards, espresso pill nav; the home page
  sinks to near-black for `.story` (Everywhere, Undo, Speed, Privacy) via a fixed `.dusk` layer on a `--story` view
  timeline, and the nav pill inverts with it. `.story` also paints its own night so text never sits on white. Size type
  and scenes by width and height (`min(vw, vh)` in clamps); check 1280x720 and 1280x800, not just 1440x900.
  Reduced motion (owner, 2026-11-24) is the same site: pins, night fade, nav inversion and scene end states stay;
  only movement (typing, translate, scale) is gated on `no-preference`, and transitions keep 0.15s fades.
  `scroll.ts` `scrollScenes` ignores motion; a test fails if a pin or the night sits behind `no-preference`.
- Launch plan and post drafts live in `docs/launch/` (2026-11-17). The site's CSP lives in `site/vercel.json` (the
  `/(.*)` headers; there is no `_headers` file) and already allows Cloudflare Web Analytics
  (`https://static.cloudflareinsights.com`) and Turnstile; the CSP test in `site/tests/site.test.mjs` pins it. The download API records `ref` values `site`, `github`, `readme`, `hn`,
  `ph`, `reddit`, `x`, `linkedin`, `alternativeto`, `winget` (`D:\Code\rmgn-api\src\products\unflub.ts`); others count as `other`.
  Reddit: r/windows, r/productivity and r/dyslexia forbid promotion; r/Windows11 and r/rust allow weekly threads only.
  Launch captures go in git-ignored `site/.local/launch/`.
- Downloads (site): `PUBLIC_TURNSTILE_SITE_KEY` (public; invisible widget for unflub.rmgn.net and localhost) turns on
  the Turnstile check in `site/src/scripts/download.ts`. Invisible mode requires the visible notice
  (`TurnstileNotice.astro`) by the download buttons and in the footer, linking Cloudflare's Turnstile Privacy Addendum.
  After the check the page fetches `?format=json` from the API (4 s timeout) and opens the returned URL (only
  dl.rmgn.net or github.com). Any failure falls back to GitHub's latest release after a one-line message. Headless Chrome fails the real key;
  test the flow with Cloudflare's test keys (1x...BB pass, 3x...FF interactive) or by hand in a normal browser.
- dl.rmgn.net publish runs here since 2026-11-23 (`.github/workflows/publish-dl.yml`): rmgn-api is private and the
  org's free minutes ran out, so this public repo checks out ReimagineMedias/api read-only and runs its publisher.
  Environment `dl-publish` (main only) holds the keys; variable `DL_PUBLISH_ACTORS` lists who may run it. Its
  log must never show the publisher's output. Fallback from a PC: `node scripts/publish-dl.mjs --deploy` in
  D:\Code\rmgn-api with the `.local` secrets (`.dev.vars`' CF_ACCOUNT_ID is quoted; strip the quotes).
- In Git Bash, `--flag=/path`-style args get rewritten to Windows paths (MSYS); pass names, not leading-slash paths.
