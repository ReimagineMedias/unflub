//! Noisy-channel ranking of dictionary candidates for a typed word.
//!
//! score(c) = ln P(c | previous word) - edit_weight * cost(typed -> c)
//!
//! A correction wins only if it beats every rival by a margin: other candidates, the typed word
//! itself when it is a known word, and the hypothesis that an unknown word was meant.

use crate::dict::{Dictionary, Successors};
use crate::distance::{self, MAX_LEN};
use crate::layout::Adjacency;

/// Candidates costing more than this are never considered...
const MAX_COST: f32 = 2.0;
/// ...and short words allow less: this much per typed letter.
const MAX_COST_PER_LETTER: f32 = 0.35;
/// Weight of the bigram estimate when the previous word is known.
const BIGRAM_WEIGHT: f32 = 0.5;
/// Extra edit cost for a candidate that drops the plural or past ending the user typed
/// (`jumsp` to `jump`, `happend` to `happens`): a slip rarely adds a whole inflection.
const DROPPED_INFLECTION: f32 = 0.5;
/// From this many typed letters such a candidate is never taken: a long word's inflected form
/// is often missing from the list (`counterrevolutionarys`), and its stem is the wrong word.
const NO_DROPPED_INFLECTION_FROM: usize = 12;

/// Whether `cand` loses an `-s` or `-ed` that `typed` has. Plural: the candidate doesn't end in
/// `s` but the typed word does (`returs`, not `-ss`), or has it second to last and the
/// candidate is shorter (`jumsp`).
/// Past: typed ends in `ed` (or a consonant and `d`, five letters or more: `happend`) and the
/// candidate doesn't end in `d`.
fn drops_inflection(typed: &[u8], cand: &[u8]) -> bool {
    let n = typed.len();
    if n < 4 {
        return false;
    }
    let tail = &typed[n - 2..];
    let plural = cand.last() != Some(&b's')
        && match tail {
            [b's', b's'] => false,
            [_, b's'] => true,
            [b's', _] => cand.len() < n,
            _ => false,
        };
    let consonant_d = n >= 5 && tail[1] == b'd' && !b"aeiouy".contains(&tail[0]);
    let past = (tail == b"ed" || consonant_d) && cand.last() != Some(&b'd');
    plural || past
}

#[derive(Debug, Clone, Copy)]
pub struct Tuning {
    /// Nats per unit of edit cost.
    pub edit_weight: f32,
    /// Log probability that an unknown four-letter typed word is intentional (a name, jargon,
    /// a new word).
    pub oov_log_p: f32,
    /// How much less likely that is per extra letter: short unknown words are often
    /// abbreviations, long ones usually typos.
    pub oov_per_letter: f32,
}

/// Fitted on the owner's typo corpus, a held-out list of common typos and a list of jargon and
/// names that must stay unchanged.
pub const TUNING: Tuning = Tuning {
    edit_weight: 6.5,
    oov_log_p: -17.0,
    oov_per_letter: 3.0,
};

/// Two or three typed letters are more likely shorthand than a slip, so they are never cut to
/// fewer (`qa` to `a`, `okr` to `or`, `aws` to `as`) unless a letter was doubled (`iss`).
fn cuts_short_word(typed: &[u8], cand: &[u8]) -> bool {
    let n = typed.len();
    n <= 3 && cand.len() < n && !typed.windows(2).any(|w| w[0] == w[1])
}

pub struct Choice {
    pub id: u32,
    /// Score lead over the runner-up (another candidate, the typed word itself, or "leave it").
    pub margin: f32,
}

pub struct Ranker {
    pub tuning: Tuning,
    adj: Adjacency,
    scratch: Vec<u32>,
    /// The candidates of a plausible length.
    near: Vec<u32>,
    table: distance::Scratch,
}

impl Ranker {
    pub fn new(adj: Adjacency) -> Self {
        Self {
            tuning: TUNING,
            adj,
            scratch: Vec::with_capacity(4096),
            near: Vec::with_capacity(4096),
            table: distance::Scratch::default(),
        }
    }

    pub(crate) fn set_adjacency(&mut self, adjacency: Adjacency) {
        self.adj = adjacency;
    }

    /// `next` holds the words that may follow the previous word, if there is one. Calls with
    /// the same `next` must come with ascending ids.
    fn context_log_p(dict: &Dictionary, id: u32, next: Option<&mut Successors<'_>>) -> f32 {
        match next {
            None => dict.log_p(id),
            Some(next) => {
                let uni = dict.log_p(id).exp();
                let bi = next.get(id).unwrap_or(0.0);
                (BIGRAM_WEIGHT * bi + (1.0 - BIGRAM_WEIGHT) * uni).ln()
            }
        }
    }

    /// Best correction for `typed` (lowercase ASCII). A known typed word always competes as
    /// itself. `leave_alone`, if set, adds the hypothesis that an unknown word was typed on
    /// purpose, made more likely by the given number of nats (for example for a capitalised
    /// word mid-sentence, which is probably a name).
    pub fn best(
        &mut self,
        dict: &Dictionary,
        typed: &[u8],
        prev: Option<u32>,
        leave_alone: Option<f32>,
    ) -> Option<Choice> {
        if typed.len() > MAX_LEN {
            return None;
        }
        let own = dict.id(typed);
        let rival = match own {
            Some(own) => Self::context_log_p(dict, own, prev.map(|p| dict.successors(p)).as_mut()),
            None => match leave_alone {
                Some(bonus) => {
                    let extra = typed.len() as f32 - 4.0;
                    let context = if prev.is_some() {
                        (1.0 - BIGRAM_WEIGHT).ln()
                    } else {
                        0.0
                    };
                    self.tuning.oov_log_p - self.tuning.oov_per_letter * extra + context + bonus
                }
                None => f32::NEG_INFINITY,
            },
        };
        let limit =
            (typed.len() as f32 * MAX_COST_PER_LETTER).min(MAX_COST) + 2.0 * distance::EDIT_BASE;
        let weight = self.tuning.edit_weight;
        let del = distance::DeleteCosts::new(&self.adj, typed);
        dict.candidates(typed, &mut self.scratch);
        // Hundreds of candidates sit at random places in the index. This first pass reads each
        // one's entry and the first byte of its text: independent loads the CPU overlaps. In the
        // ranking pass each would wait behind the distance before it, which is most of the cost
        // when typing resumes after a pause and the index is no longer in the CPU caches.
        self.near.clear();
        let mut touched = 0u8;
        for &id in &self.scratch {
            if Some(id) == own {
                continue;
            }
            let word = dict.word(id).as_bytes();
            if word.len().abs_diff(typed.len()) > 3 || cuts_short_word(typed, word) {
                continue;
            }
            touched ^= word.first().copied().unwrap_or_default();
            self.near.push(id);
        }
        std::hint::black_box(touched);
        let mut next = prev.map(|p| dict.successors(p));
        let mut best: Option<(u32, f32)> = None;
        let mut second = f32::NEG_INFINITY;
        // Ids run from frequent to rare, so the bar rises quickly and most rare candidates are
        // dismissed on frequency alone, before computing a distance.
        for &id in &self.near {
            let word = dict.word(id).as_bytes();
            let lp = Self::context_log_p(dict, id, next.as_mut());
            let bar = second.max(rival);
            let room = if bar.is_finite() {
                ((lp - bar) / weight).min(limit)
            } else {
                limit
            };
            if room <= 0.0 {
                continue;
            }
            let Some(mut cost) = self.table.weighted(&self.adj, &del, word, room) else {
                continue;
            };
            if drops_inflection(typed, word) {
                if typed.len() >= NO_DROPPED_INFLECTION_FROM {
                    continue;
                }
                cost += DROPPED_INFLECTION;
            }
            let score = lp - weight * cost;
            match best {
                Some((_, b)) if score <= b => second = second.max(score),
                _ => {
                    if let Some((_, b)) = best {
                        second = second.max(b);
                    }
                    best = Some((id, score));
                }
            }
        }
        let (id, score) = best?;
        let margin = score - second.max(rival);
        Some(Choice { id, margin })
    }
}

#[cfg(test)]
mod tests {
    use super::drops_inflection;

    #[test]
    fn dropped_inflections() {
        let drops = |t: &str, c: &str| drops_inflection(t.as_bytes(), c.as_bytes());
        assert!(drops("jumsp", "jump"));
        assert!(drops("returs", "return"));
        assert!(drops("happend", "happens"));
        assert!(drops("happend", "happen"));
        assert!(!drops("jumsp", "jumps"));
        assert!(!drops("happend", "happened"));
        assert!(
            !drops("cast", "cart"),
            "an s second to last needs a shorter candidate"
        );
        assert!(!drops("classs", "class"), "a doubled s");
        assert!(!drops("its", "it"), "too short to tell");
        assert!(!drops("alredad", "already"), "a vowel before the d");
    }

    #[test]
    fn short_words_are_not_cut() {
        let cuts = |t: &str, c: &str| super::cuts_short_word(t.as_bytes(), c.as_bytes());
        assert!(cuts("qa", "a"));
        assert!(cuts("okr", "or"));
        assert!(!cuts("iss", "is"), "a doubled letter");
        assert!(!cuts("thw", "the"), "same length");
        assert!(!cuts("thje", "the"), "four letters");
    }
}
