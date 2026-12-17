//! Item style palettes, the group nesting limit, and the terminal text size range, from
//! `src/item-styles.js`.
//!
//! The renderer keeps using the JavaScript file. A parity test (`tests/item_styles_parity.rs`) loads it
//! with Node and compares it with these constants, so the two can never disagree.

string_enum! {
    /// An item color. An absent color is the default.
    pub enum Color {
        Red = "red",
        Orange = "orange",
        Yellow = "yellow",
        Green = "green",
        Blue = "blue",
        Purple = "purple",
        Gray = "gray",
    }
}

string_enum! {
    /// A text size. An absent size is the default, `medium`.
    pub enum FontSize {
        Small = "small",
        Large = "large",
        Huge = "huge",
    }
}

/// Item types that keep a color.
pub const COLORED_TYPES: [&str; 6] = ["text", "note", "shape", "frame", "line", "terminal"];

string_enum! {
    /// A built-in xterm palette. Cards may explicitly select Current over a workspace default.
    pub enum TerminalTheme {
        Current = "current",
        Midnight = "midnight",
        Paper = "paper",
        Ocean = "ocean",
        Forest = "forest",
        Ember = "ember",
        Plum = "plum",
        Graphite = "graphite",
        Sand = "sand",
        Mist = "mist",
        Dracula = "dracula",
        OneDark = "one-dark",
        Monokai = "monokai",
        SolarizedDark = "solarized-dark",
        SolarizedLight = "solarized-light",
        Nord = "nord",
        GruvboxDark = "gruvbox-dark",
        TokyoNight = "tokyo-night",
        CatppuccinMocha = "catppuccin-mocha",
        GithubDark = "github-dark",
    }
}
/// Item types that keep a text size.
pub const TEXT_TYPES: [&str; 3] = ["text", "note", "shape"];
/// How deeply groups may nest.
pub const GROUP_DEPTH: usize = 8;

/// A terminal card's text size, in whole CSS pixels. An absent size is the default.
pub mod terminal_font_size {
    pub const MIN: u8 = 8;
    pub const DEFAULT: u8 = 12;
    pub const MAX: u8 = 32;
}
