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
    /// Custom is the workspace's own palette, `customTheme`; without one it looks like Current.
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
        DraculaOfficial = "dracula-official",
        OneDark = "one-dark",
        OneLight = "one-light",
        Monokai = "monokai",
        MonokaiPro = "monokai-pro",
        SolarizedDark = "solarized-dark",
        SolarizedLight = "solarized-light",
        Nord = "nord",
        GruvboxDark = "gruvbox-dark",
        GruvboxLight = "gruvbox-light",
        TokyoNight = "tokyo-night",
        TokyoNightStorm = "tokyo-night-storm",
        TokyoNightMoon = "tokyo-night-moon",
        CatppuccinMocha = "catppuccin-mocha",
        CatppuccinMacchiato = "catppuccin-macchiato",
        CatppuccinFrappe = "catppuccin-frappe",
        CatppuccinLatte = "catppuccin-latte",
        GithubDark = "github-dark",
        GithubDarkDimmed = "github-dark-dimmed",
        GithubLight = "github-light",
        RosePine = "rose-pine",
        RosePineMoon = "rose-pine-moon",
        RosePineDawn = "rose-pine-dawn",
        AyuDark = "ayu-dark",
        AyuMirage = "ayu-mirage",
        EverforestDark = "everforest-dark",
        KanagawaWave = "kanagawa-wave",
        NightOwl = "night-owl",
        MaterialDarker = "material-darker",
        DarkPlus = "dark-plus",
        Cobalt2 = "cobalt2",
        TomorrowNight = "tomorrow-night",
        Tomorrow = "tomorrow",
        OceanicNext = "oceanic-next",
        Nightfox = "nightfox",
        IcebergDark = "iceberg-dark",
        ShadesOfPurple = "shades-of-purple",
        Poimandres = "poimandres",
        Horizon = "horizon",
        Snazzy = "snazzy",
        Custom = "custom",
    }
}
/// The colors of a workspace's custom theme, each `#rrggbb`, in the order they are saved.
pub const CUSTOM_THEME_KEYS: [&str; 21] = [
    "background",
    "foreground",
    "cursor",
    "selectionBackground",
    "accent",
    "black",
    "red",
    "green",
    "yellow",
    "blue",
    "magenta",
    "cyan",
    "white",
    "brightBlack",
    "brightRed",
    "brightGreen",
    "brightYellow",
    "brightBlue",
    "brightMagenta",
    "brightCyan",
    "brightWhite",
];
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
