//! Times engine startup and `on_key` over a realistic typing stream.
//!
//! ```text
//! cargo run --release -p unflub-core --example bench                         human-readable
//! cargo run --release -p unflub-core --example bench -- --json               one JSON object
//! cargo run --release -p unflub-core --example bench -- --check perf/limits.toml [--section core]
//! ```
//!
//! `--check` compares every metric that has a limit in the given section of the limits file
//! (default `core`) and exits with status 1 if any is over. See `docs/performance.md`.

use std::time::{Duration, Instant};

use unflub_core::{Config, Context, Dictionary, Engine, EngineMode, Key};

const TEXT: &str = "I think teh new build is ready, but I wouldnt ship it yet. \
If tou have a minute, could you check the settings page? The colours look off \
and the toggle for autocorrect doesnt save. We should recieve the design notes \
tomorrow; until then lets keep the scope small and focus on the issuses people \
reported. Thanks for the quick turnaround, its definately appreciated!\n";

const KEYS: usize = 100_000;
/// Word decisions timed after evicting the CPU caches, and after trimming the working set.
const COLD_WORDS: usize = 400;
const TRIMMED_WORDS: usize = 60;
/// Bigger than the last-level cache of the machines we run on (32 MB per core complex on the
/// development laptop), and small enough for the low-end run's 128 MB commit limit.
const EVICT_BYTES: usize = 64 << 20;

const USAGE: &str = "usage: bench [--json] [--check <limits.toml>] [--section <name>]

  --json              print one JSON object instead of the human-readable report
  --check <file>      compare against the limits in <file>; exit 1 if any is exceeded
  --section <name>    which [section] of the limits file to use (default: core)";

fn key_for(c: char) -> Key {
    if c.is_alphanumeric() || c == '\'' || c == '-' {
        Key::Char(c)
    } else {
        Key::Boundary(c)
    }
}

fn percentile(sorted: &[Duration], p: f64) -> Duration {
    let i = ((sorted.len() - 1) as f64 * p).round() as usize;
    sorted[i]
}

struct Stats {
    n: usize,
    p50: Duration,
    p99: Duration,
    /// The second-slowest sample: one preempted sample on a shared runner can't fail the gate,
    /// while a slow path that shows up more than once still does.
    max2: Duration,
    max: Duration,
}

fn stats(mut times: Vec<Duration>) -> Stats {
    times.sort_unstable();
    Stats {
        n: times.len(),
        p50: percentile(&times, 0.50),
        p99: percentile(&times, 0.99),
        max2: times[times.len().saturating_sub(2)],
        max: times[times.len() - 1],
    }
}

fn line(name: &str, s: &Stats) -> String {
    format!(
        "{name:>9}: n={:>6}  p50={:>8.2?}  p99={:>8.2?}  max2={:>8.2?}  max={:>8.2?}",
        s.n, s.p50, s.p99, s.max2, s.max
    )
}

fn us(d: Duration) -> f64 {
    d.as_secs_f64() * 1e6
}

struct Options {
    json: bool,
    check: Option<String>,
    section: String,
}

fn parse_args() -> Result<Options, String> {
    let mut out = Options {
        json: false,
        check: None,
        section: "core".into(),
    };
    let mut args = std::env::args().skip(1);
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--json" => out.json = true,
            "--check" => out.check = Some(args.next().ok_or("--check needs a file")?),
            "--section" => out.section = args.next().ok_or("--section needs a name")?,
            "-h" | "--help" => return Err(String::new()),
            other => return Err(format!("unknown argument: {other}")),
        }
    }
    Ok(out)
}

fn main() {
    let opts = match parse_args() {
        Ok(o) => o,
        Err(e) => {
            if !e.is_empty() {
                eprintln!("{e}\n");
            }
            eprintln!("{USAGE}");
            std::process::exit(2);
        }
    };
    // Read the limits first, so a typo fails before the run.
    let limits = opts.check.as_deref().map(|path| {
        limits::load(path, &opts.section).unwrap_or_else(|e| {
            eprintln!("{path}: {e}");
            std::process::exit(2);
        })
    });

    let mut human = Vec::new();
    let start = Instant::now();
    let dict = Dictionary::english();
    let startup = start.elapsed();
    human.push(format!(
        "dictionary: {} words, {} bigrams, ~{:.1} MB heap, built in {startup:.1?}",
        dict.word_count(),
        dict.bigram_count(),
        dict.heap_bytes() as f64 / 1_048_576.0
    ));

    let config = Config {
        mode: EngineMode::BundledOnly,
        ..Config::default()
    };
    let mut engine = Engine::new(config, None);
    let ctx = Context::default();
    let mut boundary = Vec::new();
    let mut other = Vec::new();
    let mut corrections = 0usize;
    engine.on_key(Key::Boundary('\n'), &ctx);
    for c in TEXT.chars().cycle().take(KEYS) {
        let key = key_for(c);
        let t = Instant::now();
        let action = engine.on_key(key, &ctx);
        let dt = t.elapsed();
        if matches!(action, unflub_core::Action::Replace(_)) {
            corrections += 1;
        }
        match key {
            Key::Boundary(_) => boundary.push(dt),
            _ => other.push(dt),
        }
        if corrections % 64 == 0 {
            engine.drain_events();
        }
    }
    human.push(format!("{KEYS} keys, {corrections} corrections"));
    let boundary = stats(boundary);
    let char = stats(other);
    human.push(line("boundary", &boundary));
    human.push(line("char", &char));

    // Words that make the candidate search work hardest: long, unknown, common prefixes.
    let mut hard = Vec::new();
    for _ in 0..20 {
        for word in HARD {
            for c in word.chars() {
                engine.on_key(key_for(c), &ctx);
            }
            let t = Instant::now();
            engine.on_key(Key::Boundary(' '), &ctx);
            hard.push(t.elapsed());
        }
        engine.drain_events();
    }
    let hard = stats(hard);
    human.push(line("hard", &hard));

    // The engine has now typed 100,000 keys and the hard words: this is what a used engine
    // holds, not just the index (docs/performance.md).
    let memory = memory();
    let mb = |b: Option<u64>| match b {
        Some(b) => format!("{:.1} MB", b as f64 / 1_048_576.0),
        None => "not available on this OS".into(),
    };
    human.push(format!(
        "peak RSS: {}, private after use: {}",
        mb(memory.peak_rss),
        mb(memory.private)
    ));

    // Real typing is not a hot loop: between words the hook thread sleeps and other programs
    // take the CPU caches, and when memory runs short Windows trims the working set. Time word
    // decisions in both states (after the memory readings, so the eviction buffer isn't in them).
    let cold = stats(paced_boundaries(
        &mut engine,
        &ctx,
        COLD_WORDS,
        Pause::Evict,
    ));
    human.push(line("cold", &cold));
    let trimmed = trim_supported().then(|| {
        let trimmed = stats(paced_boundaries(
            &mut engine,
            &ctx,
            TRIMMED_WORDS,
            Pause::Trim,
        ));
        human.push(line("trimmed", &trimmed));
        trimmed
    });

    let metrics: Vec<(&'static str, Option<f64>)> = vec![
        ("startup_ms", Some(startup.as_secs_f64() * 1e3)),
        ("boundary_p50_us", Some(us(boundary.p50))),
        ("boundary_p99_us", Some(us(boundary.p99))),
        ("boundary_max2_us", Some(us(boundary.max2))),
        ("boundary_max_us", Some(us(boundary.max))),
        ("char_p99_us", Some(us(char.p99))),
        ("hard_max2_us", Some(us(hard.max2))),
        ("hard_max_us", Some(us(hard.max))),
        ("cold_p50_us", Some(us(cold.p50))),
        ("cold_p99_us", Some(us(cold.p99))),
        ("cold_max_us", Some(us(cold.max))),
        ("trimmed_p50_us", trimmed.as_ref().map(|t| us(t.p50))),
        ("trimmed_max_us", trimmed.as_ref().map(|t| us(t.max))),
        ("heap_bytes", Some(dict.heap_bytes() as f64)),
        ("peak_rss_bytes", memory.peak_rss.map(|b| b as f64)),
        ("used_private_bytes", memory.private.map(|b| b as f64)),
    ];

    let checks = match &limits {
        Some(limits) => limits::compare(limits, &metrics).unwrap_or_else(|e| {
            eprintln!("{}: {e}", opts.check.as_deref().unwrap_or_default());
            std::process::exit(2);
        }),
        None => Vec::new(),
    };
    let pass = checks.iter().all(|c| c.pass != Some(false));

    if opts.json {
        println!("{}", to_json(&opts, &metrics, &checks, pass));
    } else {
        for l in &human {
            println!("{l}");
        }
        for c in &checks {
            let verdict = match c.pass {
                Some(true) => "ok  ",
                Some(false) => "FAIL",
                None => "skip",
            };
            let value = c.value.map_or("n/a".into(), fmt_num);
            println!(
                "{verdict} {:<16} {value} (limit {})",
                c.metric,
                fmt_num(c.limit)
            );
        }
    }
    if !pass {
        std::process::exit(1);
    }
}

fn fmt_num(v: f64) -> String {
    if v.fract() == 0.0 && v.abs() < 1e15 {
        format!("{v:.0}")
    } else {
        format!("{v:.3}")
    }
}

fn json_str(s: &str) -> String {
    let mut out = String::from("\"");
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

fn json_num(v: Option<f64>) -> String {
    v.map_or("null".into(), fmt_num)
}

/// Same shape as `perf/idle.ps1` prints, so `perf/summary.ps1` reads both.
fn to_json(
    opts: &Options,
    metrics: &[(&str, Option<f64>)],
    checks: &[limits::Check],
    pass: bool,
) -> String {
    let metrics = metrics
        .iter()
        .map(|(k, v)| format!("{}: {}", json_str(k), json_num(*v)))
        .collect::<Vec<_>>()
        .join(", ");
    let checks = checks
        .iter()
        .map(|c| {
            format!(
                "{{\"metric\": {}, \"value\": {}, \"limit\": {}, \"pass\": {}}}",
                json_str(c.metric),
                json_num(c.value),
                fmt_num(c.limit),
                c.pass.map_or("null".into(), |p| p.to_string())
            )
        })
        .collect::<Vec<_>>()
        .join(", ");
    let section = match opts.check {
        Some(_) => json_str(&opts.section),
        None => "null".into(),
    };
    format!(
        "{{\"name\": \"core bench\", \"os\": {}, \"section\": {section}, \"metrics\": {{{metrics}}}, \
         \"checks\": [{checks}], \"notes\": [], \"pass\": {pass}}}",
        json_str(std::env::consts::OS)
    )
}

/// What happens before each timed word end in [`paced_boundaries`].
#[derive(Clone, Copy, PartialEq)]
enum Pause {
    /// Read a buffer larger than the CPU caches, as other programs do while you pause.
    Evict,
    /// Empty the working set, as Windows does to idle processes when memory runs short.
    Trim,
}

/// Types the bench text and times `count` word ends, each after a pause of the given kind.
fn paced_boundaries(
    engine: &mut Engine,
    ctx: &Context,
    count: usize,
    pause: Pause,
) -> Vec<Duration> {
    let evict = (pause == Pause::Evict).then(|| vec![1u8; EVICT_BYTES]);
    let mut times = Vec::with_capacity(count);
    engine.on_key(Key::Boundary('\n'), ctx);
    for c in TEXT.chars().cycle() {
        if times.len() == count {
            break;
        }
        let key = key_for(c);
        if matches!(key, Key::Boundary(_)) {
            match &evict {
                Some(buf) => {
                    let sum = buf.iter().step_by(64).fold(0u8, |a, &b| a.wrapping_add(b));
                    std::hint::black_box(sum);
                }
                None => trim_working_set(),
            }
            let t = Instant::now();
            std::hint::black_box(engine.on_key(key, ctx));
            times.push(t.elapsed());
            engine.drain_events();
        } else {
            engine.on_key(key, ctx);
        }
    }
    times
}

#[cfg(windows)]
fn trim_supported() -> bool {
    true
}

#[cfg(not(windows))]
fn trim_supported() -> bool {
    false
}

/// Moves every page of this process out of its working set (they stay in memory, on the
/// standby list), so the next touch of each page is a soft fault.
#[cfg(windows)]
fn trim_working_set() {
    #[link(name = "kernel32")]
    extern "system" {
        fn GetCurrentProcess() -> isize;
        fn K32EmptyWorkingSet(process: isize) -> i32;
    }
    // SAFETY: the pseudo-handle needs no closing and has the access EmptyWorkingSet needs.
    unsafe { K32EmptyWorkingSet(GetCurrentProcess()) };
}

#[cfg(not(windows))]
fn trim_working_set() {}

#[path = "shared/limits.rs"]
mod limits;

/// This process's memory, where the OS reports it cheaply.
struct Memory {
    /// The most it ever had resident.
    peak_rss: Option<u64>,
    /// Memory only this process uses, now: what Task Manager and `perf/idle.ps1` call private
    /// bytes (commit). Windows only: on Linux, glibc can keep memory freed after the index
    /// build resident, so anonymous resident memory would measure the allocator as much as the
    /// engine, and it has never been measured against the limit.
    private: Option<u64>,
}

#[cfg(target_os = "linux")]
fn memory() -> Memory {
    let status = std::fs::read_to_string("/proc/self/status").unwrap_or_default();
    let kb = |field: &str| {
        status
            .lines()
            .find_map(|l| l.strip_prefix(field))?
            .trim()
            .trim_end_matches("kB")
            .trim()
            .parse::<u64>()
            .ok()
            .map(|kb| kb * 1024)
    };
    Memory {
        peak_rss: kb("VmHWM:"),
        private: None,
    }
}

#[cfg(windows)]
fn memory() -> Memory {
    /// PROCESS_MEMORY_COUNTERS_EX.
    #[repr(C)]
    #[derive(Default)]
    struct ProcessMemoryCounters {
        cb: u32,
        _page_fault_count: u32,
        peak_working_set_size: usize,
        _working_set_size: usize,
        _quota: [usize; 4],
        _pagefile_usage: usize,
        _peak_pagefile_usage: usize,
        private_usage: usize,
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn GetCurrentProcess() -> isize;
        fn K32GetProcessMemoryInfo(
            process: isize,
            counters: *mut ProcessMemoryCounters,
            cb: u32,
        ) -> i32;
    }
    let mut c = ProcessMemoryCounters {
        cb: std::mem::size_of::<ProcessMemoryCounters>() as u32,
        ..Default::default()
    };
    // SAFETY: the pseudo-handle needs no closing; `c` is a correctly sized
    // PROCESS_MEMORY_COUNTERS_EX that lives for the call.
    let ok = unsafe { K32GetProcessMemoryInfo(GetCurrentProcess(), &mut c, c.cb) } != 0;
    Memory {
        peak_rss: ok.then_some(c.peak_working_set_size as u64),
        private: ok.then_some(c.private_usage as u64),
    }
}

/// Peak resident set size (`ru_maxrss`, in bytes on macOS). Private memory isn't cheap to get.
#[cfg(target_os = "macos")]
fn memory() -> Memory {
    // struct rusage on 64-bit macOS: two 16-byte timevals, then 14 longs; ru_maxrss is first.
    extern "C" {
        fn getrusage(who: i32, usage: *mut i64) -> i32;
    }
    let mut usage = [0i64; 18];
    // SAFETY: RUSAGE_SELF (0) and a buffer the size of struct rusage.
    let ok = unsafe { getrusage(0, usage.as_mut_ptr()) };
    Memory {
        peak_rss: (ok == 0).then_some(usage[4] as u64),
        private: None,
    }
}

#[cfg(not(any(target_os = "linux", target_os = "macos", windows)))]
fn memory() -> Memory {
    Memory {
        peak_rss: None,
        private: None,
    }
}

const HARD: &[&str] = &[
    "interationalization",
    "responsabilities",
    "disctation",
    "abcdefghijklmnopqrstuvwxyzabcdef",
    "qwertyuiopasdfghjklzxcvbnm",
    "eeeeeeeeeeeeeeee",
    "stationaryness",
    "inconsistantly",
    "tou",
    "fro",
    "ta",
    "thier",
    "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    "conditionaly",
    "preformance",
    "comunication",
];
