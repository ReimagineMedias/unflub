# Performance

unflub runs all the time, so it has to be cheap all the time, on slow laptops as well as fast
ones. CI measures this on every pull request and fails the build when a number goes over its
limit. The limits live in [`perf/limits.toml`](../perf/limits.toml), each with the value we
measured next to it.

## What we measure

**The engine** (`crates/unflub-core/examples/bench.rs`, every OS). It builds the dictionary
index, then feeds the engine 100,000 keys of realistic typing with typos, then the hardest
unknown words we know of. Then it types the text again the way people do, with a pause before
each word ends: first with the CPU caches emptied before every word end (another program ran
while you paused), then, on Windows, with the working set trimmed (what Windows does to idle
processes when memory runs short).

| Metric | What it means |
|---|---|
| `startup_ms` | Time to build the dictionary index. unflub can't fix anything until it's done. |
| `boundary_p50_us`, `boundary_p99_us`, `boundary_max2_us` | Time to decide about a word when you type a space or punctuation. This runs inside the keyboard hook, which has 1 ms per key. The gate uses the second-slowest sample, so one preempted sample on a shared runner can't fail it; `boundary_max_us` is still reported. |
| `char_p99_us` | Time to handle a letter key. |
| `hard_max2_us` | The second-slowest decision on the hardest words: long, unknown, many near misses (`hard_max_us` is reported, not gated). |
| `cold_p50_us`, `cold_p99_us`, `cold_max_us` | Time to decide about a word with the dictionary no longer in the CPU caches: the bench reads a 64 MB buffer before each of 400 word ends. Most words are known and take a few µs; p99 is a typo. Only `cold_p99_us` is gated, and only in `[core]`: under the low-end cap a sample can land in one of its pauses. |
| `trimmed_p50_us`, `trimmed_max_us` | Time to decide about a word right after the process's working set was emptied (60 word ends, Windows only), so every page the decision touches is a soft page fault. Reported, not gated: page-fault cost varies a lot between machines and VMs. |
| `heap_bytes` | Memory the dictionary index holds. |
| `peak_rss_bytes` | The most memory the bench process ever had resident (where the OS reports it). |
| `used_private_bytes` | Memory only the bench process holds once the engine has typed all of the above: a used engine, not just its index. Private bytes, what Task Manager and `idle.ps1` report. Windows only: on Linux, glibc can keep memory freed after the index build resident, so the figure would measure the allocator as much as the engine. |

**Autocorrect quality** (`crates/unflub-core/examples/quality.rs`, every OS). Not speed but
how often the engine is wrong: about 100,000 words of clean text (*Pride and Prejudice*, the
Node.js stream docs, chapters of the Rust book; `data/quality/ATTRIBUTION.md`) typed through the
engine, where every replacement counts as a false fix, and 5,000 realistic single-letter typos in
their original context (adjacent key, transposed, dropped and doubled letters, 1,250 each).
The bundled fallback run uses the default config without an OS checker, so the numbers are
the same on every OS.

| Metric | What it means | Before / after 2026-11-17 | Limit |
|---|---|---:|---:|
| `false_fixes_per_10k` | Replacements per 10,000 clean words (lower is better) | 48.2 / 7.9 | at most 10 |
| `typo_exact_pct` | Typos turned back into the right word | 82.26 / 85.86 | at least 84 |
| `typo_wrong_pct` | Typos turned into a different word | 2.92 / 1.72 | at most 2.5 |

The 2026-11-17 changes came from an independent quality lab: possessives with a known or
capitalised base are left alone (`sister's` was "fixed" to `sisters`), a capitalised word
mid-sentence is a name and gets no fix (`Longbourn` to `Longhorn`), four technical words were
added, and a missing letter costs less when ranking. A gentler length penalty for unknown words
cut false fixes too but lost exact fixes, so it was not adopted. `--dump <dir>` writes every
false fix and typo outcome as TSV.

CI also runs `--both` to measure the shipped default with a deterministic stand-in for
Windows spell checking. The stand-in flags seeded typos and selected clean words; it does not
measure the Windows dictionary. The gate reports each known false fix from
[`keep.tsv`](../crates/unflub-core/data/quality/keep.tsv) and fails on any additional fixture
false fix. It also checks that an error verdict from the checker never triggers a correction.

**The idle footprint** (`perf/idle.ps1`, Windows). unflub is two processes (see
[architecture.md](architecture.md#two-processes)), and this measures both. It starts
`unflub.exe --perf-idle <temp dir>`: the tray app with its settings and data in a temporary
folder, every network feature off, no settings window, and the `unflub-engine.exe` it starts
with `--dry-run`. It waits until the engine's hook is in, waits 3 more seconds, then samples
both processes every second for 20 seconds. Each process has its own limits
(`[idle.engine]`, `[idle.app]`) and so does the pair (`[idle.total]`, the peak of the
per-sample sums). With `-Exe target/release/unflub-cli.exe` it measures the one-process
developer runner instead (`[idle]`, `--pill off`).

| Metric | What it means |
|---|---|
| `ready_ms` | From launch until the hook is installed and the engine is ready. |
| `private_bytes` | Memory only unflub uses (peak over the samples). |
| `working_set_bytes` | Memory resident in RAM, including shared Windows DLLs. |
| `cpu_seconds` | CPU time used over the 20 idle seconds. |
| `threads`, `handles` | Peak thread and handle counts. |

`--dry-run` (the engine's and the CLI's) installs the hook and runs the engine on real keys, but
never sends input and never swallows a key: every fix it would make is reported as skipped and the engine is reset, as for
any other vetoed fix. The perf scripts send no input of any kind, and stop only the processes
they started.

**The low-end simulation** (`perf/lowend.ps1`, Windows). The core bench and the idle check of
`unflub-cli.exe` (the same engine and hook in one process) run again inside a Windows Job Object
that allows:

- 25 % of **one** logical core (a hard cap; Windows takes it as a share of the whole machine,
  so on 32 logical cores that is 78/10,000),
- one core of affinity,
- 128 MB of committed memory per process (allocations past it fail).

The helper that sets this up is `crates/unflub-windows/examples/jobrun.rs`.

## Current numbers

Measured on 2026-11-16 on the development laptop (Windows 11, 32 logical cores), release build,
several runs each, while someone was typing (each key went through the dry-run hook).

| Metric | This machine | Low-end sim | Limit (normal / low-end) |
|---|---:|---:|---:|
| Index build (`startup_ms`) | 93–139 ms | 99–183 ms | 600 / 2,000 ms |
| Word decision p99 (2026-11-26) | 64–79 µs (was 98–122) | 74 µs | 1,000 µs |
| Word decision max | 0.2–1.0 ms | up to 113 ms (see below) | 10 ms / none |
| Hardest word, second-slowest (2026-11-26) | 125–236 µs (was 154–258) | 304 µs | 10 ms / none |
| Word decision after a pause, p99 (`cold_p99_us`, 2026-11-26) | 115–136 µs (was 229–287) | 122 µs | 1,000 µs / none |
| Word decision after a pause, max (2026-11-26) | 127–192 µs (was 301–388) | 1.1 ms (cap pause) | none |
| Word decision after a working-set trim, max (2026-11-26) | 353–485 µs (was 461–582) | 406 µs | none |
| Letter key p99 | 0.1 µs | 0.1 µs | 20 µs |
| Index memory (2026-11-26) | 9.5 MB (was 15.0) | 9.5 MB | 12 MB |
| Bench peak resident (2026-11-26) | 38 MB (was 44) | 38 MB | 80 MB |
| Used engine, private (`used_private_bytes`, 2026-11-26) | 10.3–11.0 MB (was 15.8–15.9) | 10.3 MB | 16 MB |
| Idle (`unflub-cli`): ready | 0.2–1.0 s | 0.2–1.4 s | 3 / 10 s |
| Idle (`unflub-cli`): private memory | 18.8 MB | 18.9 MB | 40 MB |
| Idle (`unflub-cli`): working set | 38–40 MB | 38–40 MB | 64 MB |
| Idle (`unflub-cli`): CPU over 20 s | 0.016–0.047 s | 0.016–0.125 s | 0.2 s |
| Idle (`unflub-cli`): threads | 11–12 | 11–12 | 16 |
| Idle (`unflub-cli`): handles | 207–215 | 210–215 | 400 |

The shipping pair, measured 2026-11-17 on the same machine (four runs, pill on, settings window
closed). Before the split the tray app ran all of this in one process: about 20 MB private and
0.08 s of CPU per 20 s.

| Metric | `unflub-engine.exe` | `unflub.exe` | Both | Limits (engine / app / both) |
|---|---:|---:|---:|---:|
| Ready (launch to hook installed) | 0.17–1.0 s | | | 3 s |
| Private memory | 19.5–19.8 MB | 4.3–4.4 MB | 23.8–24.0 MB | 40 / 24 / 64 MB |
| Working set | 40.6–41.8 MB | 15.7–16.6 MB | 56–58 MB | 64 / 64 / 128 MB |
| CPU over 20 s | 0–0.047 s | 0 s | 0–0.047 s | 0.2 / 0.1 / 0.3 s |
| Threads | 18–19 | 40 | 58–59 | 24 / 64 / 88 |
| Handles | 264–275 | 239–248 | 503–523 | 400 / 400 / 800 |

The app's 40 threads are mostly the async runtime's workers, one per logical core (32 here).

0.1 µs is the timer's resolution on this machine; letter keys take less. CPU time is counted in
15.6 ms ticks, so small idle numbers move in steps.

**CI numbers:** not recorded yet. Each run of the `perf` job writes a table like the one above
to its job summary; copy the first stable numbers for `windows-latest`, `ubuntu-latest` and
`macos-latest` here.

### What the low-end run shows, and what it doesn't

A hard CPU cap is a duty cycle, not a slower processor. While the job is busy, Windows lets it
run about 150 ms and then pauses it about 430 ms. So:

- Work that fits in one burst runs at full speed. The index build (about 100 ms) does, which is
  why `startup_ms` barely moves.
- A key that arrives during a pause waits for it. The bench types non-stop, so a few of its
  20,000 word decisions land in a pause: that is the 113 ms maximum, and why the low-end
  section has no limit on it. In real use unflub is idle between keys and almost never uses up
  a burst.
- The memory limit is real: unflub must build its index and run inside 128 MB of commit, and
  it does (34 MB peak).

To test a genuinely slower CPU, run the same scripts on old hardware or a small VM.

### Threads

`unflub-cli`: 12 threads at first, 9 after about a minute. The extra three are Windows thread-pool workers
started while loading DLLs, which retire when idle. Ours are the main thread, `unflub-hook`,
`unflub-inject`, `unflub-uia` and `unflub-spell`; the rest belong to Windows components we load
(COM, UI Automation, the spell checker). The pill adds `unflub-overlay` and `unflub-caret` when it is
on.

## In everyday use

The idle check above measures an engine that has never been used: it has drawn no pill, asked
UI Automation nothing and spell-checked no word, so the Windows components behind those are not
loaded yet. A copy in daily use holds about twice as much.

| What | Engine | App | Both |
|---|---:|---:|---:|
| Installed 0.1.0 after 47 h of daily use, sampled every 15 s for 5 min (2026-11-26) | 35.7–35.8 MB | 9.3 MB | 45.0–45.1 MB |
| Installed 0.1.0 after 3 days, sampled for 28 min ([#140](https://github.com/ReimagineMedias/unflub/issues/140), 2026-11-25) | 43.5 MB | 6.3 MB | 49.8 MB |
| Fresh pair under `idle.ps1` (never used) | 19.5–19.8 MB | 4.3–4.4 MB | 23.8–24.0 MB |

Private memory, flat over each sampling window. Of the engine's share, the core engine in use
(dictionary index, buffers, allocator) was the bench's `used_private_bytes` above, about 16 MB
for 0.1.0. Packing the dictionary index (2026-11-26) cut it to about 10.5 MB: the delete index
stores each word id in 17 bits and each bucket start in 21 instead of 32, and the word lookup
table is 40 to 80 % full instead of 20 to 40 %. A copy in daily use should hold about 5 MB less
than the rows above; the site keeps the measured 0.1.0 figure until a release with this is
measured.
The rest is Windows components loaded on first use: the spell checker, UI Automation, and
Direct2D and DirectWrite for the pill (a process that only draws the pill holds 10 to 12 MB, #140).
The site quotes the everyday figure.

Deciding about a word in everyday use takes longer than the hot-loop bench too. The app records
how long the engine took on each fix it made (`usage.json`, `decide_us`):

| What | p50 | p90 | p99 | max |
|---|---:|---:|---:|---:|
| Installed 0.1.0, 235 fixes (2026-11-26) | 579 µs | 888 µs | 3.5 ms | 4.3 ms |
| Installed 0.1.0, 166 fixes ([#89](https://github.com/ReimagineMedias/unflub/issues/89), 2026-11-25) | 423 µs | 645 µs | 929 µs | 1.0 ms |
| Bench, word after a pause, before / after the ranking changes (2026-11-26) | 3.9 / 4.6 µs | | 242 / 127 µs | 331 / 158 µs |

A fix is always a typo, the slowest kind of word. On top of the engine's own work, it includes
the Windows spell checker's verdict (`is_correct`: p50 15 µs, p99 40 to 48 µs, rare spikes past
1 ms, #89), the dictionary no longer being in the CPU caches, and a CPU that is still at idle clocks
when the key arrives. The bench's cold figures are the engine's share, which the ranking changes
of 2026-11-26 halved: bigrams are stored per previous word instead of in one sorted list searched
for every candidate, a candidate's length, frequency and text position share one cache line and
are all read before ranking starts, and the edit-distance table is reused instead of cleared for
each of the hundreds of candidates. Outcomes did not change: the quality gate's lists of false
fixes and typo results are identical before and after. The site quotes the field p50 of 0.1.0,
rounded up, until a release with these changes has field numbers.

## Running it yourself

Build from PowerShell (in Git Bash, `/usr/bin/link` hides the MSVC linker):

```powershell
cargo build --release -p unflub-core --example bench
cargo build --release -p unflub-windows --bin unflub-cli --example jobrun
cd app; npm ci; npm run build; cd ..               # the app embeds the settings UI
cargo build --release -p unflub-app -p unflub-engine

./target/release/examples/bench --check perf/limits.toml   # human-readable; --json for JSON
cargo run --release -p unflub-core --example quality -- --check perf/limits.toml
cargo run --release -p unflub-core --example quality -- --both --check perf/limits.toml
pwsh perf/idle.ps1                                          # ~25 s
pwsh perf/lowend.ps1                                        # ~25 s
pwsh -c "./perf/summary.ps1 -Path out1.json, out2.json"     # markdown table from saved JSON
```

The scripts run in PowerShell 7 and Windows PowerShell 5.1. Each prints one JSON report per
line on stdout and exits 1 when a limit is exceeded, 2 when the run itself failed.

Running `idle.ps1` on a machine where someone is typing is safe: the dry-run hook only watches,
and a normal unflub that is already running is left alone (`--perf-idle` skips the single
instance check and uses its own settings folder). Its tray icon shows for the 25 seconds.

If a CI runner can't install the keyboard hook, the dry run keeps the engine loaded, and the
summary says "hook unavailable on runner": those idle numbers leave out the hook thread.

## Changing a limit

Measure first, then edit `perf/limits.toml` and update the measured value in its comment. Keep
headroom for slow, shared CI machines. A key that names no metric is an error, so a typo can't
switch a check off.

## Not measured yet

- A used pair under a gate: `idle.ps1` measures a fresh engine. Gating the everyday figure needs
  the engine to draw a pill and query UI Automation once before sampling, without a live hook.

- The pill in the CLI: its idle check runs with `--pill off`. The pair runs with the default
  pill, whose overlay thread waits idle; Direct2D is loaded only briefly after each fix.
- The pair under the low-end Job Object: `lowend.ps1` still measures `unflub-cli`.
- Linux and macOS idle footprint: there is no adapter for them yet. The engine bench runs there.
- The shipping decision path under a gate: the bench times the engine alone, without the
  Windows spell checker or the hook. The field figures above come from the app's own timings;
  `unflub-cli` prints the hook's latency histogram when you stop it.


The daily usage report's `perf.idle_private_mb` is the lowest private memory sample for the
tray and engine together, in whole MiB. The app checks for a sample on its ten-minute stats
tick, with Settings closed, a ready engine at least a minute old, and at least a minute
without keyboard or mouse input. A period with no sample reports zero.
