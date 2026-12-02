//! Virtual key + modifier state -> [`Key`]. Pure logic, no OS calls, so it is tested on every OS.
//!
//! The Windows hook supplies the raw event, the modifier state and (lazily) the text the key
//! would type under the current layout. Asking for that text is the expensive and stateful part
//! (`ToUnicodeEx`), so it is a closure that only runs when the key could be a character.
//!
//! Dead keys: the hook asks `ToUnicodeEx` *not* to touch the kernel's dead-key buffer, so the
//! user's accents keep working in their app. That buffer is shared by every process, and the
//! lookup reads it: once the app has taken the dead key, the next key's lookup gives what the
//! two type together (`é`, or `'t`). If the app hasn't taken it yet, the lookup gives the key's
//! own character and [`compose`] works the pair out from a table of accents. The keys that
//! come out are [`Translated::Composed`]: the app composes them as it gets this key, so the
//! hook must not swallow it. Whatever neither can settle is a [`Key::Reset`]: the engine forgets
//! the word rather than guessing. Clicks and focus changes don't clear a pending dead key: the
//! app's dead-key state survives them too, so the next key may still compose.

use unflub_core::Key;

/// Virtual-key codes we care about (values from WinUser.h).
pub mod vk {
    pub const BACK: u16 = 0x08;
    pub const TAB: u16 = 0x09;
    pub const RETURN: u16 = 0x0D;
    pub const SHIFT: u16 = 0x10;
    pub const CONTROL: u16 = 0x11;
    pub const MENU: u16 = 0x12;
    pub const CAPITAL: u16 = 0x14;
    pub const ESCAPE: u16 = 0x1B;
    pub const SPACE: u16 = 0x20;
    pub const PRIOR: u16 = 0x21;
    pub const NEXT: u16 = 0x22;
    pub const END: u16 = 0x23;
    pub const HOME: u16 = 0x24;
    pub const LEFT: u16 = 0x25;
    pub const UP: u16 = 0x26;
    pub const RIGHT: u16 = 0x27;
    pub const DOWN: u16 = 0x28;
    pub const INSERT: u16 = 0x2D;
    pub const DELETE: u16 = 0x2E;
    pub const LWIN: u16 = 0x5B;
    pub const RWIN: u16 = 0x5C;
    pub const APPS: u16 = 0x5D;
    pub const F1: u16 = 0x70;
    pub const F24: u16 = 0x87;
    pub const NUMLOCK: u16 = 0x90;
    pub const SCROLL: u16 = 0x91;
    pub const LSHIFT: u16 = 0xA0;
    pub const RMENU: u16 = 0xA5;
    pub const PROCESSKEY: u16 = 0xE5;
    pub const PACKET: u16 = 0xE7;
}

/// One low-level keyboard event, as the hook saw it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RawKey {
    pub vk: u16,
    pub scan: u16,
    /// Key-down (including auto-repeat). Key-ups are ignored.
    pub down: bool,
    /// Injected by another program (not us). Our own injections never reach the translator.
    pub foreign_injected: bool,
}

/// Physical modifier state at the time of the event.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Modifiers {
    pub shift: bool,
    pub ctrl: bool,
    pub alt: bool,
    pub win: bool,
    pub caps_lock: bool,
}

impl Modifiers {
    /// Ctrl and Alt together: that is AltGr on layouts that have it (Windows treats them alike).
    pub fn altgr(&self) -> bool {
        self.ctrl && self.alt
    }

    /// Any modifier that turns a key into a shortcut.
    pub fn shortcut(&self) -> bool {
        self.ctrl || self.alt || self.win
    }
}

/// What the key types under the current layout (the result of `ToUnicodeEx`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Typed {
    /// Exactly one character.
    Char(char),
    /// Exactly two characters: after a dead key the app has taken, the accent and this key's
    /// own character when they don't compose (`'` then `t`). Also two-letter ligatures.
    Pair(char, char),
    /// A dead key (accent waiting for the next key), with the spacing form of its accent
    /// (`'`, `^`, `´`) when the layout gives one.
    Dead(Option<char>),
    /// Nothing, or more than two characters.
    Other,
}

impl Typed {
    /// Interpret `ToUnicodeEx`'s return value and buffer.
    pub fn from_to_unicode(ret: i32, buf: &[u16]) -> Self {
        if ret < 0 {
            // The layout writes the accent's spacing form first, when it has one.
            let accent = char::decode_utf16(buf.iter().copied().take(1))
                .next()
                .and_then(Result::ok)
                .filter(|c| !c.is_control());
            return Typed::Dead(accent);
        }
        let len = (ret as usize).min(buf.len());
        let mut chars = char::decode_utf16(buf[..len].iter().copied());
        match (chars.next(), chars.next(), chars.next()) {
            (Some(Ok(c)), None, _) => Typed::Char(c),
            (Some(Ok(a)), Some(Ok(b)), None) => Typed::Pair(a, b),
            _ => Typed::Other,
        }
    }
}

/// What a dead key and the key after it type together.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Composed {
    /// One character: the accented letter (`'` + `e` = `é`), or the accent alone (`'` + space).
    One(char),
    /// They don't compose: the accent, then the key's own character (`'` + `t` = `'t`).
    Two(char, char),
    /// Can't tell what the app got.
    Unknown,
}

/// One dead-key accent: the letters every Windows layout with it composes, and whether that
/// list is complete.
struct Accent {
    /// The spacing forms layouts report for this dead key.
    dead: &'static [char],
    /// Letters it composes with...
    bases: &'static str,
    /// ...and what each becomes, in the same order.
    composed: &'static str,
    /// Every other printable ASCII key types the accent and then itself. Only for
    /// US-International's own dead keys (`'` and `"`), whose table is known in full; other
    /// accents are shared by layouts that compose different letters (ŵ, ś, č).
    closed: bool,
}

const ACCENTS: &[Accent] = &[
    // US-International. Its apostrophe composes `c` into `ç`, not `ć`.
    Accent {
        dead: &['\''],
        bases: "aeiouycAEIOUYC",
        composed: "áéíóúýçÁÉÍÓÚÝÇ",
        closed: true,
    },
    Accent {
        dead: &['"'],
        bases: "aeiouyAEIOU",
        composed: "äëïöüÿÄËÏÖÜ",
        closed: true,
    },
    // The rest: European layouts (German, French, Spanish, Portuguese, Nordic, Canadian...)
    // and US-International's grave, circumflex and tilde.
    Accent {
        dead: &['\u{B4}'],
        bases: "aeiouAEIOU",
        composed: "áéíóúÁÉÍÓÚ",
        closed: false,
    },
    Accent {
        dead: &['`'],
        bases: "aeiouAEIOU",
        composed: "àèìòùÀÈÌÒÙ",
        closed: false,
    },
    Accent {
        dead: &['^', '\u{2C6}'],
        bases: "aeiouAEIOU",
        composed: "âêîôûÂÊÎÔÛ",
        closed: false,
    },
    Accent {
        dead: &['~', '\u{2DC}'],
        bases: "aonAON",
        composed: "ãõñÃÕÑ",
        closed: false,
    },
    Accent {
        dead: &['\u{A8}'],
        bases: "aeiouAEIOU",
        composed: "äëïöüÄËÏÖÜ",
        closed: false,
    },
];

/// What the dead key `dead` and the next key type together. `next` is that key's lookup: the
/// layout's own answer once the app has taken the dead key (`é`, or a [`Typed::Pair`]), or the
/// key's plain character if it hasn't yet. Anything the layout didn't settle and the table
/// doesn't cover is [`Composed::Unknown`]: a wrong guess would put the engine's word out of step
/// with the app's. Space is [`compose_space`].
pub fn compose(dead: char, next: Typed) -> Composed {
    let c = match next {
        Typed::Pair(a, b) if a == dead && !b.is_control() => return Composed::Two(a, b),
        Typed::Char(c) if !c.is_control() && c != ' ' => c,
        _ => return Composed::Unknown,
    };
    let Some(accent) = ACCENTS.iter().find(|a| a.dead.contains(&dead)) else {
        return Composed::Unknown;
    };
    // The layout already composed it (the app took the dead key first).
    if accent.composed.contains(c) {
        return Composed::One(c);
    }
    if let Some(i) = accent.bases.chars().position(|b| b == c) {
        return accent
            .composed
            .chars()
            .nth(i)
            .map_or(Composed::Unknown, Composed::One);
    }
    if accent.closed && c.is_ascii_graphic() {
        Composed::Two(dead, c)
    } else {
        Composed::Unknown
    }
}

/// What the dead key `dead` and Space type together. `next` is Space's lookup: the layout's own
/// answer once the app has taken the dead key (usually the accent alone, `'` on
/// US-International), or a plain space if it hasn't yet, and then the accent alone: Windows
/// layouts define Space so.
pub fn compose_space(dead: char, next: Typed) -> Composed {
    match next {
        Typed::Pair(a, b) if a == dead && !b.is_control() => Composed::Two(a, b),
        Typed::Char(' ') => Composed::One(dead),
        Typed::Char(c) if !c.is_control() => Composed::One(c),
        _ => Composed::Unknown,
    }
}

/// First Windows build whose `ToUnicodeEx` honours "don't change keyboard state" (flag `0x4`):
/// Windows 10 1607.
pub const NO_STATE_CHANGE_BUILD: u32 = 14393;

/// May the key after a dead key be looked up on Windows build `build`? Only where the lookup
/// leaves the kernel's dead-key state alone; elsewhere it would clear the accent the user's
/// app is waiting on. An unknown build may not.
pub fn dead_key_lookup_safe(build: Option<u32>) -> bool {
    build.is_some_and(|b| b >= NO_STATE_CHANGE_BUILD)
}

/// What one key-down means to the engine.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Translated {
    /// One key, typed on its own.
    Key(Key),
    /// What a dead key and this key type together: one key, or two when they don't compose.
    /// The app composes them as it gets this key, so the key must reach it: a fix this key
    /// would trigger is skipped.
    Composed(Key, Option<Key>),
}

/// Is this a word character? Letters, digits, apostrophes (straight and typographic) and hyphen.
pub fn is_word_char(c: char) -> bool {
    c.is_alphanumeric() || matches!(c, '\'' | '\u{2019}' | '-')
}

/// Map a typed character to a key: word characters, boundaries, or Reset for control codes.
pub fn classify_char(c: char) -> Key {
    if is_word_char(c) {
        Key::Char(c)
    } else if c == '\r' || c == '\n' {
        Key::Boundary('\n')
    } else if c == ' ' || c == '\t' || !c.is_control() {
        Key::Boundary(c)
    } else {
        Key::Reset
    }
}

/// The A key (select all with Ctrl).
const VK_A: u16 = 0x41;

fn is_modifier(vk: u16) -> bool {
    matches!(
        vk,
        vk::SHIFT
            | vk::CONTROL
            | vk::MENU
            | vk::CAPITAL
            | vk::LWIN
            | vk::RWIN
            | vk::NUMLOCK
            | vk::SCROLL
    ) || (vk::LSHIFT..=vk::RMENU).contains(&vk)
}

/// Keys that move the caret, change mode or otherwise make our view of the text stale.
fn is_reset_key(vk: u16) -> bool {
    matches!(
        vk,
        0x01..=0x07 // mouse buttons, Cancel
            | 0x0C // Clear
            | 0x13 // Pause
            | 0x15..=0x1A // IME keys (Kana/Hangul, Junja, Final, Hanja/Kanji, IME on/off)
            | vk::ESCAPE
            | 0x1C..=0x1F // IME Convert, NonConvert, Accept, ModeChange
            | vk::PRIOR..=vk::DOWN
            | 0x29..=0x2C // Select, Print, Execute, Snapshot
            | vk::INSERT
            | vk::DELETE
            | 0x2F // Help
            | vk::APPS
            | 0x5F // Sleep
            | vk::F1..=vk::F24
            | 0xA6..=0xB7 // browser, volume, media and launch keys
            | vk::PROCESSKEY
            | vk::PACKET
            | 0xF6..=0xFE // Attn, CrSel, ExSel, EraseEOF, Play, Zoom, PA1, OEM Clear
    )
}

/// Turns raw events into [`Key`]s. Holds the only state translation needs: a pending dead key
/// (and its accent), and whether the last key was Ctrl+A.
#[derive(Debug)]
pub struct KeyTranslator {
    /// The key after a dead key may be looked up ([`dead_key_lookup_safe`]). Otherwise it is a
    /// reset, as before #68.
    dead_key_lookup: bool,
    dead_pending: bool,
    dead_accent: Option<char>,
    select_all: bool,
}

impl KeyTranslator {
    /// `dead_key_lookup`: see [`dead_key_lookup_safe`].
    pub fn new(dead_key_lookup: bool) -> Self {
        Self {
            dead_key_lookup,
            dead_pending: false,
            dead_accent: None,
            select_all: false,
        }
    }

    /// True after a dead key until the next non-modifier key.
    pub fn dead_pending(&self) -> bool {
        self.dead_pending
    }

    /// A click or focus change came between: a Delete now deletes what is at the caret, not a
    /// whole selected field.
    pub fn forget_selection(&mut self) {
        self.select_all = false;
    }

    /// Translate one event. `None` means "not interesting, don't tell the engine" (key-ups,
    /// bare modifiers, dead keys). `typed` is only called when the key could type a character.
    pub fn translate(
        &mut self,
        key: RawKey,
        mods: Modifiers,
        typed: impl FnOnce() -> Typed,
    ) -> Option<Translated> {
        if !key.down {
            return None;
        }
        if key.foreign_injected {
            self.dead_pending = false;
            self.select_all = false;
            return Some(Translated::Key(Key::Reset));
        }
        if is_modifier(key.vk) {
            return None;
        }
        if std::mem::take(&mut self.dead_pending) {
            self.select_all = false;
            let accent = self.dead_accent.take().filter(|_| self.dead_key_lookup);
            return Some(after_dead(accent, key, mods, typed));
        }
        self.translate_key(key, mods, typed).map(Translated::Key)
    }

    /// A key with no dead key pending.
    fn translate_key(
        &mut self,
        key: RawKey,
        mods: Modifiers,
        typed: impl FnOnce() -> Typed,
    ) -> Option<Key> {
        let select_all = std::mem::take(&mut self.select_all);
        if mods.win {
            return Some(Key::Reset);
        }
        // Ctrl+A then Delete or Backspace empties the field: the caret is at a word start.
        if select_all && !mods.shift && !mods.shortcut() && matches!(key.vk, vk::DELETE | vk::BACK)
        {
            return Some(Key::DeleteWordLeft);
        }
        if is_reset_key(key.vk) {
            return Some(Key::Reset);
        }
        let any = mods.shift || mods.ctrl || mods.alt;
        match key.vk {
            vk::BACK => {
                return Some(match (mods.ctrl, mods.shift || mods.alt) {
                    // Deletes back to a word start: the next word is fully seen.
                    (true, false) => Key::DeleteWordLeft,
                    (false, false) => Key::Backspace,
                    _ => Key::Reset,
                });
            }
            vk::TAB => return Some(if any { Key::Reset } else { Key::Boundary('\t') }),
            vk::RETURN => {
                return Some(if mods.ctrl || mods.alt {
                    Key::Reset
                } else {
                    Key::Boundary('\n')
                })
            }
            vk::SPACE => {
                return Some(if mods.ctrl || mods.alt {
                    Key::Reset
                } else {
                    Key::Boundary(' ')
                })
            }
            _ => {}
        }
        // Ctrl or Alt alone is a shortcut. Both together may be AltGr typing a character.
        if (mods.ctrl || mods.alt) && !mods.altgr() {
            self.select_all = key.vk == VK_A && mods.ctrl && !mods.shift;
            return Some(Key::Reset);
        }
        match typed() {
            Typed::Dead(accent) => {
                self.dead_pending = true;
                self.dead_accent = accent;
                None
            }
            Typed::Char(c) if !c.is_control() => Some(classify_char(c)),
            Typed::Char(_) | Typed::Pair(..) | Typed::Other => Some(Key::Reset),
        }
    }
}

/// The key after a dead key (`accent`, if the layout named it and the lookup is safe). Only
/// plain typing composes: shortcuts, AltGr, Backspace, Tab, Enter and navigation reset, since
/// apps treat them differently after an accent.
fn after_dead(
    accent: Option<char>,
    key: RawKey,
    mods: Modifiers,
    typed: impl FnOnce() -> Typed,
) -> Translated {
    let reset = Translated::Key(Key::Reset);
    let Some(accent) = accent else {
        return reset;
    };
    if mods.ctrl || mods.alt || mods.win || is_reset_key(key.vk) {
        return reset;
    }
    let composed = match key.vk {
        vk::BACK | vk::TAB | vk::RETURN => return reset,
        vk::SPACE => compose_space(accent, typed()),
        _ => compose(accent, typed()),
    };
    match composed {
        Composed::One(c) => Translated::Composed(classify_char(c), None),
        Composed::Two(a, b) => Translated::Composed(classify_char(a), Some(classify_char(b))),
        Composed::Unknown => reset,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    impl KeyTranslator {
        /// Test shorthand: [`KeyTranslator::translate`] for a key typed on its own.
        fn key(
            &mut self,
            key: RawKey,
            mods: Modifiers,
            typed: impl FnOnce() -> Typed,
        ) -> Option<Key> {
            self.translate(key, mods, typed).map(|t| match t {
                Translated::Key(k) => k,
                other => panic!("composed with a dead key: {other:?}"),
            })
        }
    }

    fn down(vk: u16) -> RawKey {
        RawKey {
            vk,
            scan: 0,
            down: true,
            foreign_injected: false,
        }
    }

    const NONE: Modifiers = Modifiers {
        shift: false,
        ctrl: false,
        alt: false,
        win: false,
        caps_lock: false,
    };
    const SHIFT: Modifiers = Modifiers {
        shift: true,
        ..NONE
    };
    const CTRL: Modifiers = Modifiers { ctrl: true, ..NONE };
    const ALT: Modifiers = Modifiers { alt: true, ..NONE };
    const WIN: Modifiers = Modifiers { win: true, ..NONE };
    const ALTGR: Modifiers = Modifiers {
        ctrl: true,
        alt: true,
        ..NONE
    };

    fn tr(vk: u16, mods: Modifiers, typed: Typed) -> Option<Key> {
        KeyTranslator::new(true).key(down(vk), mods, || typed)
    }

    #[test]
    fn letters_digits_apostrophe_hyphen_are_chars() {
        assert_eq!(tr(0x41, NONE, Typed::Char('a')), Some(Key::Char('a')));
        assert_eq!(tr(0x41, SHIFT, Typed::Char('A')), Some(Key::Char('A')));
        assert_eq!(tr(0x35, NONE, Typed::Char('5')), Some(Key::Char('5')));
        assert_eq!(tr(0xDE, NONE, Typed::Char('\'')), Some(Key::Char('\'')));
        assert_eq!(tr(0xBD, NONE, Typed::Char('-')), Some(Key::Char('-')));
        assert_eq!(tr(0xBA, NONE, Typed::Char('ü')), Some(Key::Char('ü')));
    }

    #[test]
    fn whitespace_enter_and_punctuation_are_boundaries() {
        assert_eq!(tr(vk::SPACE, NONE, Typed::Other), Some(Key::Boundary(' ')));
        assert_eq!(tr(vk::SPACE, SHIFT, Typed::Other), Some(Key::Boundary(' ')));
        assert_eq!(tr(vk::TAB, NONE, Typed::Other), Some(Key::Boundary('\t')));
        assert_eq!(
            tr(vk::RETURN, NONE, Typed::Other),
            Some(Key::Boundary('\n'))
        );
        assert_eq!(
            tr(vk::RETURN, SHIFT, Typed::Other),
            Some(Key::Boundary('\n'))
        );
        assert_eq!(tr(0xBE, NONE, Typed::Char('.')), Some(Key::Boundary('.')));
        assert_eq!(tr(0xBF, SHIFT, Typed::Char('?')), Some(Key::Boundary('?')));
        assert_eq!(tr(0x31, SHIFT, Typed::Char('!')), Some(Key::Boundary('!')));
    }

    #[test]
    fn backspace_only_without_modifiers() {
        assert_eq!(tr(vk::BACK, NONE, Typed::Other), Some(Key::Backspace));
        assert_eq!(tr(vk::BACK, CTRL, Typed::Other), Some(Key::DeleteWordLeft));
        let ctrl_shift = Modifiers {
            shift: true,
            ..CTRL
        };
        assert_eq!(tr(vk::BACK, ctrl_shift, Typed::Other), Some(Key::Reset));
        assert_eq!(tr(vk::BACK, SHIFT, Typed::Other), Some(Key::Reset));
        assert_eq!(tr(vk::TAB, SHIFT, Typed::Other), Some(Key::Reset));
    }

    #[test]
    fn navigation_editing_and_function_keys_reset() {
        for vk in [
            vk::LEFT,
            vk::RIGHT,
            vk::UP,
            vk::DOWN,
            vk::HOME,
            vk::END,
            vk::PRIOR,
            vk::NEXT,
            vk::DELETE,
            vk::INSERT,
            vk::ESCAPE,
            vk::F1,
            0x7B,
            vk::F24,
            vk::APPS,
            vk::PROCESSKEY,
        ] {
            let typed_called = std::cell::Cell::new(false);
            let got = KeyTranslator::new(true).key(down(vk), NONE, || {
                typed_called.set(true);
                Typed::Other
            });
            assert_eq!(got, Some(Key::Reset), "vk {vk:#x}");
            assert!(!typed_called.get(), "vk {vk:#x} must not call ToUnicodeEx");
        }
    }

    /// #112: Ctrl+A then Delete or Backspace empties the field, so the next word is fully seen.
    #[test]
    fn select_all_then_delete_is_a_word_start() {
        for del in [vk::DELETE, vk::BACK] {
            let mut t = KeyTranslator::new(true);
            assert_eq!(
                t.key(down(0x41), CTRL, || panic!("not called")),
                Some(Key::Reset)
            );
            // A bare modifier in between changes nothing.
            assert_eq!(t.key(down(0xA2), NONE, || Typed::Other), None);
            assert_eq!(
                t.key(down(del), NONE, || Typed::Other),
                Some(Key::DeleteWordLeft),
                "vk {del:#x}"
            );
            // Only once: the next Delete is a plain one again.
            assert_eq!(
                t.key(down(vk::DELETE), NONE, || Typed::Other),
                Some(Key::Reset)
            );
        }
        // Anything else in between, or a click (the hook forgets the selection), ends it.
        let mut t = KeyTranslator::new(true);
        t.key(down(0x41), CTRL, || Typed::Other);
        t.key(down(vk::LEFT), NONE, || Typed::Other);
        assert_eq!(
            t.key(down(vk::DELETE), NONE, || Typed::Other),
            Some(Key::Reset)
        );
        let mut t = KeyTranslator::new(true);
        t.key(down(0x41), CTRL, || Typed::Other);
        t.forget_selection();
        assert_eq!(
            t.key(down(vk::BACK), NONE, || Typed::Other),
            Some(Key::Backspace)
        );
        // Ctrl+Shift+A is not select all, and Shift+Delete after it is a cut, left as a reset.
        let mut t = KeyTranslator::new(true);
        let ctrl_shift = Modifiers {
            shift: true,
            ..CTRL
        };
        t.key(down(0x41), ctrl_shift, || Typed::Other);
        assert_eq!(
            t.key(down(vk::DELETE), NONE, || Typed::Other),
            Some(Key::Reset)
        );
        let mut t = KeyTranslator::new(true);
        t.key(down(0x41), CTRL, || Typed::Other);
        assert_eq!(
            t.key(down(vk::DELETE), SHIFT, || Typed::Other),
            Some(Key::Reset)
        );
    }

    #[test]
    fn shortcuts_reset_but_altgr_characters_type() {
        assert_eq!(tr(0x43, CTRL, Typed::Char('\u{3}')), Some(Key::Reset));
        assert_eq!(tr(0x46, ALT, Typed::Char('f')), Some(Key::Reset));
        assert_eq!(tr(0x41, WIN, Typed::Char('a')), Some(Key::Reset));
        assert_eq!(tr(vk::SPACE, CTRL, Typed::Other), Some(Key::Reset));
        assert_eq!(tr(vk::RETURN, ALT, Typed::Other), Some(Key::Reset));
        // German layout: AltGr+Q = '@', AltGr+E = '€'.
        assert_eq!(tr(0x51, ALTGR, Typed::Char('@')), Some(Key::Boundary('@')));
        assert_eq!(tr(0x45, ALTGR, Typed::Char('€')), Some(Key::Boundary('€')));
        // Polish programmer layout: AltGr+A = 'ą'.
        assert_eq!(tr(0x41, ALTGR, Typed::Char('ą')), Some(Key::Char('ą')));
        // Ctrl+Alt on a layout without AltGr types nothing.
        assert_eq!(tr(0x41, ALTGR, Typed::Other), Some(Key::Reset));
    }

    #[test]
    fn ctrl_alone_never_calls_to_unicode() {
        let got = KeyTranslator::new(true).key(down(0x41), CTRL, || panic!("called"));
        assert_eq!(got, Some(Key::Reset));
    }

    #[test]
    fn key_ups_and_bare_modifiers_are_ignored() {
        let up = RawKey {
            down: false,
            ..down(0x41)
        };
        assert_eq!(
            KeyTranslator::new(true).key(up, NONE, || Typed::Char('a')),
            None
        );
        for vk in [
            vk::SHIFT,
            vk::LSHIFT,
            0xA1,
            0xA2,
            0xA3,
            0xA4,
            vk::RMENU,
            vk::LWIN,
            vk::CAPITAL,
        ] {
            assert_eq!(tr(vk, NONE, Typed::Other), None, "vk {vk:#x}");
        }
    }

    #[test]
    fn foreign_injection_resets_but_its_key_ups_are_ignored() {
        let mut t = KeyTranslator::new(true);
        let injected = RawKey {
            foreign_injected: true,
            ..down(0x56)
        };
        assert_eq!(t.key(injected, CTRL, || Typed::Other), Some(Key::Reset));
        let up = RawKey {
            down: false,
            ..injected
        };
        assert_eq!(t.key(up, CTRL, || Typed::Other), None);
    }

    const VK_QUOTE: u16 = 0xDE;
    const VK_E: u16 = 0x45;
    const VK_T: u16 = 0x54;

    /// A dead key with accent `accent`, then a key whose lookup gives `next`.
    fn after(accent: char, vk: u16, mods: Modifiers, next: Typed) -> Option<Translated> {
        let mut t = KeyTranslator::new(true);
        assert_eq!(
            t.translate(down(VK_QUOTE), NONE, || Typed::Dead(Some(accent))),
            None
        );
        assert!(t.dead_pending());
        t.translate(down(vk), mods, || next)
    }

    fn one(k: Key) -> Option<Translated> {
        Some(Translated::Composed(k, None))
    }

    fn two(a: Key, b: Key) -> Option<Translated> {
        Some(Translated::Composed(a, Some(b)))
    }

    const RESET: Option<Translated> = Some(Translated::Key(Key::Reset));

    /// #68: the key after a dead key is no longer a reset. The accent and the letter reach the
    /// engine as the app types them, so contractions and quoted words are checked.
    #[test]
    fn dead_key_composes_with_the_next_key() {
        let mut t = KeyTranslator::new(true);
        assert_eq!(
            t.translate(down(0xDD), NONE, || Typed::Dead(Some('\u{B4}'))),
            None
        );
        assert!(t.dead_pending());
        // Shift between the accent and the letter doesn't consume the dead key.
        assert_eq!(t.translate(down(vk::LSHIFT), SHIFT, || Typed::Other), None);
        assert!(t.dead_pending());
        // German ´ then Shift+E: the app hasn't taken the dead key yet, so the table composes.
        assert_eq!(
            t.translate(down(VK_E), SHIFT, || Typed::Char('E')),
            one(Key::Char('É'))
        );
        assert!(!t.dead_pending());
        // And typing carries on normally.
        assert_eq!(
            t.translate(down(VK_E), NONE, || Typed::Char('e')),
            Some(Translated::Key(Key::Char('e')))
        );
    }

    /// US-International: what `doesn't`, `'teh'` and `café` give the engine, whether or not
    /// the app took the dead key before the hook looked up the next key.
    #[test]
    fn us_international_apostrophe() {
        let apostrophe = Key::Char('\'');
        // ' then t: the app took the dead key (the layout says `'t`), or not yet (the table).
        assert_eq!(
            after('\'', VK_T, NONE, Typed::Pair('\'', 't')),
            two(apostrophe, Key::Char('t'))
        );
        assert_eq!(
            after('\'', VK_T, NONE, Typed::Char('t')),
            two(apostrophe, Key::Char('t'))
        );
        // ' then e is é either way.
        assert_eq!(
            after('\'', VK_E, NONE, Typed::Char('\u{E9}')),
            one(Key::Char('é'))
        );
        assert_eq!(
            after('\'', VK_E, NONE, Typed::Char('e')),
            one(Key::Char('é'))
        );
        // ' then space is a plain apostrophe, still part of the word, either way.
        assert_eq!(
            after('\'', vk::SPACE, NONE, Typed::Char('\'')),
            one(apostrophe)
        );
        assert_eq!(
            after('\'', vk::SPACE, NONE, Typed::Char(' ')),
            one(apostrophe)
        );
        // " then space is a quote: a word boundary.
        assert_eq!(
            after('"', vk::SPACE, SHIFT, Typed::Char('"')),
            one(Key::Boundary('"'))
        );
        // " then t: the quote ends any word before it, and t starts the next one.
        assert_eq!(
            after('"', VK_T, NONE, Typed::Pair('"', 't')),
            two(Key::Boundary('"'), Key::Char('t'))
        );
        // ' then . ends the word.
        assert_eq!(
            after('\'', 0xBE, NONE, Typed::Pair('\'', '.')),
            two(apostrophe, Key::Boundary('.'))
        );
    }

    #[test]
    fn dead_key_then_anything_but_typing_resets() {
        for (vk, mods) in [
            (vk::BACK, NONE),
            (vk::TAB, NONE),
            (vk::RETURN, NONE),
            (vk::LEFT, NONE),
            (vk::ESCAPE, NONE),
            (vk::DELETE, NONE),
            (0x41, CTRL),
            (vk::SPACE, CTRL),
            (0x41, ALT),
            (0x41, WIN),
            // AltGr+E is é on US-International: Windows types `'é`, but a key that types an
            // accented letter of its own can't be told from a composed one.
            (VK_E, ALTGR),
        ] {
            let mut t = KeyTranslator::new(true);
            t.translate(down(VK_QUOTE), NONE, || Typed::Dead(Some('\'')));
            assert_eq!(
                t.translate(down(vk), mods, || panic!("not called")),
                RESET,
                "vk {vk:#x} {mods:?}"
            );
            assert!(!t.dead_pending());
        }
        // A dead key the layout didn't name an accent for, another dead key, or a lookup that
        // gives nothing.
        let mut t = KeyTranslator::new(true);
        t.translate(down(VK_QUOTE), NONE, || Typed::Dead(None));
        assert_eq!(t.translate(down(VK_E), NONE, || Typed::Char('e')), RESET);
        assert_eq!(after('\'', VK_QUOTE, SHIFT, Typed::Dead(Some('"'))), RESET);
        assert_eq!(after('\'', VK_E, NONE, Typed::Other), RESET);
        // A click doesn't clear it, a key another program injected does.
        let mut t = KeyTranslator::new(true);
        t.translate(down(VK_QUOTE), NONE, || Typed::Dead(Some('\'')));
        t.forget_selection();
        assert!(t.dead_pending());
        let injected = RawKey {
            foreign_injected: true,
            ..down(VK_E)
        };
        assert_eq!(t.translate(injected, NONE, || Typed::Other), RESET);
        assert!(!t.dead_pending());
    }

    /// `compose` for US-International, French AZERTY and German. Each case is the dead key's
    /// accent, the next key's lookup, and what the app types.
    #[test]
    fn compose_table() {
        use Composed::{One, Two, Unknown};
        let cases: &[(char, Typed, Composed)] = &[
            // US-International apostrophe (acute).
            ('\'', Typed::Char('e'), One('é')),
            ('\'', Typed::Char('E'), One('É')),
            ('\'', Typed::Char('é'), One('é')),
            ('\'', Typed::Char('c'), One('ç')),
            ('\'', Typed::Char('y'), One('ý')),
            ('\'', Typed::Char('t'), Two('\'', 't')),
            ('\'', Typed::Char('s'), Two('\'', 's')),
            ('\'', Typed::Char('n'), Two('\'', 'n')),
            ('\'', Typed::Char('1'), Two('\'', '1')),
            ('\'', Typed::Char('.'), Two('\'', '.')),
            ('\'', Typed::Pair('\'', 's'), Two('\'', 's')),
            // US-International quote (diaeresis), grave, circumflex and tilde.
            ('"', Typed::Char('o'), One('ö')),
            ('"', Typed::Char('t'), Two('"', 't')),
            ('`', Typed::Char('a'), One('à')),
            ('~', Typed::Char('n'), One('ñ')),
            ('~', Typed::Char('N'), One('Ñ')),
            ('~', Typed::Char('ñ'), One('ñ')),
            ('^', Typed::Pair('^', 'x'), Two('^', 'x')),
            // French AZERTY circumflex and diaeresis.
            ('^', Typed::Char('e'), One('ê')),
            ('^', Typed::Char('ê'), One('ê')),
            ('^', Typed::Char('O'), One('Ô')),
            ('^', Typed::Pair('^', 't'), Two('^', 't')),
            ('\u{A8}', Typed::Char('i'), One('ï')),
            // German acute, grave and circumflex.
            ('\u{B4}', Typed::Char('e'), One('é')),
            ('\u{B4}', Typed::Char('á'), One('á')),
            ('\u{B4}', Typed::Pair('\u{B4}', 's'), Two('\u{B4}', 's')),
            ('`', Typed::Char('E'), One('È')),
            ('^', Typed::Char('u'), One('û')),
            // Not settled: the app hasn't taken the dead key and the letter composes on some
            // layouts with this accent (Czech ´ + s = ś, UK Extended ^ + w = ŵ), the French é
            // key after ^ (Windows types `^é`), a layout's own composition the table lacks, an
            // accent the table lacks, and a pair that doesn't start with the accent.
            ('^', Typed::Char('x'), Unknown),
            ('\u{B4}', Typed::Char('s'), Unknown),
            ('^', Typed::Char('w'), Unknown),
            ('^', Typed::Char('é'), Unknown),
            ('^', Typed::Char('\u{175}'), Unknown),
            ('\u{2C7}', Typed::Char('c'), Unknown),
            ('\'', Typed::Pair('a', 'b'), Unknown),
            ('\'', Typed::Pair('\'', '\r'), Unknown),
            ('\'', Typed::Char('\u{1b}'), Unknown),
            ('\'', Typed::Dead(Some('\'')), Unknown),
            ('\'', Typed::Other, Unknown),
        ];
        for &(dead, next, want) in cases {
            assert_eq!(compose(dead, next), want, "{dead:?} + {next:?}");
        }
        // A layout the table doesn't know still works once the app has taken the dead key.
        assert_eq!(
            compose('\u{2C7}', Typed::Pair('\u{2C7}', 'x')),
            Two('\u{2C7}', 'x')
        );
    }

    /// Space after a dead key: the layout's own answer once the app has taken the dead key,
    /// else the accent alone.
    #[test]
    fn compose_space_table() {
        use Composed::{One, Two, Unknown};
        let cases: &[(char, Typed, Composed)] = &[
            // The app took the dead key: the layout says what Space gives.
            ('\'', Typed::Char('\''), One('\'')),
            ('"', Typed::Char('"'), One('"')),
            ('`', Typed::Char('`'), One('`')),
            ('\u{2DC}', Typed::Char('~'), One('~')),
            ('^', Typed::Pair('^', ' '), Two('^', ' ')),
            // Not yet: a plain space, so the accent alone.
            ('\'', Typed::Char(' '), One('\'')),
            ('^', Typed::Char(' '), One('^')),
            ('\u{A8}', Typed::Char(' '), One('\u{A8}')),
            ('\u{B4}', Typed::Char(' '), One('\u{B4}')),
            // Nothing usable.
            ('\'', Typed::Other, Unknown),
            ('\'', Typed::Dead(Some('\'')), Unknown),
            ('\'', Typed::Pair('x', ' '), Unknown),
            ('\'', Typed::Char('\u{0}'), Unknown),
        ];
        for &(dead, next, want) in cases {
            assert_eq!(compose_space(dead, next), want, "{dead:?} + {next:?}");
        }
        // compose leaves Space to compose_space.
        assert_eq!(compose('\'', Typed::Char(' ')), Unknown);
    }

    /// Review of #68: before Windows 10 1607 the lookup would clear the user's accent, so the
    /// key after a dead key is a reset there, without a lookup. Unknown builds count as old.
    #[test]
    fn dead_key_lookup_needs_windows_10_1607() {
        assert!(!dead_key_lookup_safe(None));
        assert!(!dead_key_lookup_safe(Some(10586)));
        assert!(!dead_key_lookup_safe(Some(14392)));
        assert!(dead_key_lookup_safe(Some(14393)));
        assert!(dead_key_lookup_safe(Some(26300)));
        for vk in [VK_E, VK_T, vk::SPACE] {
            let mut t = KeyTranslator::new(false);
            t.translate(down(VK_QUOTE), NONE, || Typed::Dead(Some('\'')));
            assert_eq!(
                t.translate(down(vk), NONE, || panic!("looked up")),
                RESET,
                "vk {vk:#x}"
            );
            assert!(!t.dead_pending());
            assert_eq!(
                t.translate(down(VK_E), NONE, || Typed::Char('e')),
                Some(Translated::Key(Key::Char('e')))
            );
        }
    }

    /// One key-down through the translator and the engine, as the hook feeds them: the fixes
    /// the engine asks for (the word as typed), each with the hook's veto. A vetoed fix resets
    /// the engine, as the hook's `skip` does.
    fn hook_feed(
        t: &mut KeyTranslator,
        engine: &mut unflub_core::Engine,
        vk: u16,
        mods: Modifiers,
        typed: Typed,
    ) -> Vec<(String, Option<&'static str>)> {
        use unflub_core::{Action, Context};
        let (keys, after_dead_key) = match t.translate(down(vk), mods, || typed) {
            None => (Vec::new(), false),
            Some(Translated::Key(k)) => (vec![k], false),
            Some(Translated::Composed(a, b)) => (std::iter::once(a).chain(b).collect(), true),
        };
        let ctx = Context::default();
        let mut fixes = Vec::new();
        for key in keys {
            if let Action::Replace(r) = engine.on_key(key, &ctx) {
                let veto = crate::policy::injection_veto(key, mods, false, false, after_dead_key);
                if veto.is_some() {
                    engine.on_key(Key::Reset, &ctx);
                }
                fixes.push((r.original, veto));
            }
        }
        fixes
    }

    /// Plain lowercase letters, one key-down each.
    fn hook_type(
        t: &mut KeyTranslator,
        engine: &mut unflub_core::Engine,
        letters: &str,
    ) -> Vec<(String, Option<&'static str>)> {
        letters
            .chars()
            .flat_map(|c| {
                let vk = c.to_ascii_uppercase() as u16;
                hook_feed(t, engine, vk, NONE, Typed::Char(c))
            })
            .collect()
    }

    fn engine(rules: &[(&str, &str)]) -> unflub_core::Engine {
        use unflub_core::{Config, Context, Engine, EngineMode};
        let mut engine = Engine::new(
            Config {
                mode: EngineMode::BundledOnly,
                user_rules: rules
                    .iter()
                    .map(|(a, b)| (a.to_string(), b.to_string()))
                    .collect(),
                ..Config::default()
            },
            None,
        );
        // A field that starts at a known boundary, so the first word counts as fully seen.
        engine.on_key(Key::Boundary('\n'), &Context::default());
        engine
    }

    /// #68 end to end, without a hook: US-International keys through the translator reach the
    /// bundled engine as the app types them.
    #[test]
    fn dead_keys_reach_the_engine() {
        // `doesn` + ' + t: a rule on `doesn't` fires only if the engine saw the whole word.
        let mut e = engine(&[("doesn't", "does not")]);
        let mut t = KeyTranslator::new(true);
        let apostrophe = Typed::Dead(Some('\''));
        let mut fixes = hook_type(&mut t, &mut e, "doesn");
        fixes.extend(hook_feed(&mut t, &mut e, VK_QUOTE, NONE, apostrophe));
        // The app took the dead key: the layout says `'t`.
        fixes.extend(hook_feed(
            &mut t,
            &mut e,
            VK_T,
            NONE,
            Typed::Pair('\'', 't'),
        ));
        fixes.extend(hook_feed(&mut t, &mut e, vk::SPACE, NONE, Typed::Char(' ')));
        assert_eq!(fixes, vec![("doesn't".to_string(), None)]);

        // `"teh"` then Space: that Space only completes the closing quote, so the fix is
        // skipped; the second Space is a plain one after the reset.
        let mut e = engine(&[]);
        let mut t = KeyTranslator::new(true);
        let quote = Typed::Dead(Some('"'));
        let mut fixes = hook_feed(&mut t, &mut e, VK_QUOTE, SHIFT, quote);
        fixes.extend(hook_feed(&mut t, &mut e, VK_T, NONE, Typed::Pair('"', 't')));
        fixes.extend(hook_type(&mut t, &mut e, "eh"));
        fixes.extend(hook_feed(&mut t, &mut e, VK_QUOTE, SHIFT, quote));
        fixes.extend(hook_feed(&mut t, &mut e, vk::SPACE, NONE, Typed::Char('"')));
        fixes.extend(hook_feed(&mut t, &mut e, vk::SPACE, NONE, Typed::Char(' ')));
        assert_eq!(fixes, vec![("teh".to_string(), Some("dead key"))]);

        // `'teh` then a plain Space: the word after an opening apostrophe is fixed (the app
        // has the whole word, so nothing is vetoed). The engine itself leaves `'teh'` alone,
        // with or without dead keys: it never fixes a word ending in an apostrophe.
        let mut e = engine(&[]);
        let mut t = KeyTranslator::new(true);
        let mut fixes = hook_feed(&mut t, &mut e, VK_QUOTE, NONE, apostrophe);
        // The app hasn't taken the dead key yet: the table says `'t`.
        fixes.extend(hook_feed(&mut t, &mut e, VK_T, NONE, Typed::Char('t')));
        fixes.extend(hook_type(&mut t, &mut e, "eh"));
        fixes.extend(hook_feed(&mut t, &mut e, vk::SPACE, NONE, Typed::Char(' ')));
        assert_eq!(fixes, vec![("teh".to_string(), None)]);
    }

    #[test]
    fn unknown_or_multi_char_output_resets() {
        assert_eq!(tr(0xE2, NONE, Typed::Other), Some(Key::Reset));
        assert_eq!(tr(0x41, NONE, Typed::Char('\u{7f}')), Some(Key::Reset));
    }

    #[test]
    fn typed_from_to_unicode_results() {
        assert_eq!(
            Typed::from_to_unicode(-1, &[0xB4]),
            Typed::Dead(Some('\u{B4}'))
        );
        assert_eq!(Typed::from_to_unicode(-1, &[0]), Typed::Dead(None));
        assert_eq!(Typed::from_to_unicode(-1, &[]), Typed::Dead(None));
        assert_eq!(Typed::from_to_unicode(0, &[0; 4]), Typed::Other);
        assert_eq!(
            Typed::from_to_unicode(1, &[b'a' as u16, 0]),
            Typed::Char('a')
        );
        // A dead key that doesn't compose, measured on Canadian French: ` then t.
        assert_eq!(
            Typed::from_to_unicode(2, &[0x60, b't' as u16, 0]),
            Typed::Pair('`', 't')
        );
        assert_eq!(
            Typed::from_to_unicode(3, &[b'a' as u16, b'b' as u16, b'c' as u16]),
            Typed::Other
        );
        // A surrogate pair is one character.
        assert_eq!(
            Typed::from_to_unicode(2, &[0xD83D, 0xDE00]),
            Typed::Char('\u{1F600}')
        );
        // A lone surrogate is not.
        assert_eq!(Typed::from_to_unicode(1, &[0xD83D]), Typed::Other);
        // Return value larger than the buffer is clamped.
        assert_eq!(Typed::from_to_unicode(9, &[b'x' as u16]), Typed::Char('x'));
    }

    #[test]
    fn classify_chars() {
        assert_eq!(classify_char('\u{2019}'), Key::Char('\u{2019}'));
        assert_eq!(classify_char('\r'), Key::Boundary('\n'));
        assert_eq!(classify_char(','), Key::Boundary(','));
        assert_eq!(classify_char('\u{1b}'), Key::Reset);
    }
}
