//! Time that stops while the computer sleeps, for the pipe's deadlines (#228).
//!
//! `Instant` reads `QueryPerformanceCounter`, which keeps counting through sleep and
//! hibernation: a 60 s read deadline set before the lid closed has run out when the computer
//! wakes, although the other process slept too, and the pipe would drop. Wait timeouts
//! (`WaitForSingleObject`) leave sleep out since Windows 8, and deadlines measured on this
//! clock agree with them. A real hang still runs a deadline out while the computer is awake.

use std::ops::Add;
use std::time::Duration;

use windows::Win32::System::WindowsProgramming::QueryUnbiasedInterruptTimePrecise;

/// A point in the time the computer has been awake since it started. Like `Instant`, but it
/// doesn't move while the computer sleeps or hibernates.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub struct Awake(Duration);

impl Awake {
    pub fn now() -> Self {
        // SAFETY: no arguments; reads the unbiased interrupt time (100 ns units, Windows 10+).
        let ticks = unsafe { QueryUnbiasedInterruptTimePrecise() };
        Awake(Duration::from_nanos(ticks.saturating_mul(100)))
    }

    /// The point `awake` after the computer started. For tests that drive their own clock.
    pub const fn after_boot(awake: Duration) -> Self {
        Awake(awake)
    }

    /// Awake time from `earlier` to `self`, zero if `earlier` is later.
    pub fn saturating_duration_since(self, earlier: Awake) -> Duration {
        self.0.saturating_sub(earlier.0)
    }

    /// Awake time since `self`.
    pub fn elapsed(self) -> Duration {
        Awake::now().saturating_duration_since(self)
    }
}

impl Add<Duration> for Awake {
    type Output = Awake;

    fn add(self, rhs: Duration) -> Awake {
        Awake(self.0.saturating_add(rhs))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Instant;

    #[test]
    fn awake_time_keeps_pace_with_instant_while_awake() {
        let (awake, instant) = (Awake::now(), Instant::now());
        std::thread::sleep(Duration::from_millis(200));
        let (a, i) = (awake.elapsed(), instant.elapsed());
        assert!(a >= Duration::from_millis(190), "{a:?}");
        assert!(a.abs_diff(i) < Duration::from_millis(50), "{a:?} vs {i:?}");
        assert!(Awake::now() >= awake + a);
    }

    #[test]
    fn arithmetic_saturates() {
        let t = Awake::after_boot(Duration::from_secs(5));
        assert_eq!(t + Duration::MAX, Awake::after_boot(Duration::MAX));
        assert_eq!(
            t.saturating_duration_since(t + Duration::from_secs(1)),
            Duration::ZERO
        );
        assert_eq!(
            (t + Duration::from_secs(1)).saturating_duration_since(t),
            Duration::from_secs(1)
        );
    }
}
