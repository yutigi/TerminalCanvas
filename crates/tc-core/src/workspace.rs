//! Workspace validation and the card profiles, from `src/workspace.cjs`.
//!
//! Validation works on `serde_json::Value` with hand-written checks in the same order as the
//! JavaScript code, so error messages and format migrations stay identical. A derived
//! `Deserialize` would change both. The typed result serializes to the same JSON the JavaScript
//! host wrote: the same field order, defaults left out, and whole numbers without `.0`.

use std::collections::{HashMap, HashSet};

use serde::Serialize;
use serde::ser::{SerializeMap, Serializer};
use serde_json::{Map, Value, json};

use crate::js::{has_c0_control, serialize_number, trim, truthy, utf16_len};
use crate::session::{SessionMetadata, session_metadata};
use crate::styles::{
    COLORED_TYPES, CUSTOM_THEME_KEYS, Color, FontSize, GROUP_DEPTH, TEXT_TYPES, TerminalTheme, terminal_font_size,
};
use crate::{Result, invalid};

/// The current workspace format. Formats 1 and 2 are migrated on load.
pub const VERSION: u32 = 3;

pub mod limits {
    pub const ITEMS: usize = 1000;
    /// The largest workspace file the host reads.
    pub const BYTES: u64 = 64 * 1024 * 1024;
    pub const COORDINATE: f64 = 100_000.0;
    /// Board text, in UTF-16 units.
    pub const TEXT: usize = 10_000;
    /// The whole text of a note or text label, in UTF-16 units. What exceeds `TEXT` is saved apart
    /// as `moreText`, because older versions reject a workspace with a longer `text`.
    pub const LONG_TEXT: usize = 100_000;
    pub const GROUP_DEPTH: usize = super::GROUP_DEPTH;
}

pub const ITEM_TYPES: [&str; 6] = ["text", "note", "shape", "frame", "image", "line"];
pub const ITEM_SIZE_MIN: f64 = 8.0;
pub const ITEM_SIZE_MAX: f64 = 8000.0;
/// Frames grow to hold what they contain, so one may span the whole board.
pub const FRAME_SIZE_MAX: f64 = 2.0 * limits::COORDINATE;

string_enum! {
    pub enum ProfileId {
        Shell = "shell",
        Claude = "claude",
        Codex = "codex",
        Gemini = "gemini",
        Custom = "custom",
    }
}

string_enum! {
    pub enum Shape {
        Rect = "rect",
        Ellipse = "ellipse",
    }
}

/// A kind of terminal card the UI offers.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct Profile {
    pub id: ProfileId,
    pub name: &'static str,
    pub command: &'static str,
    pub color: &'static str,
    pub initials: &'static str,
}

pub const PROFILES: [Profile; 5] = [
    Profile {
        id: ProfileId::Shell,
        name: "Terminal",
        command: "",
        color: "#94a3b8",
        initials: ">_",
    },
    Profile {
        id: ProfileId::Claude,
        name: "Claude Code",
        command: "claude",
        color: "#d6a181",
        initials: "CC",
    },
    Profile {
        id: ProfileId::Codex,
        name: "Codex",
        command: "codex",
        color: "#8dd9bd",
        initials: "CX",
    },
    Profile {
        id: ProfileId::Gemini,
        name: "Gemini CLI",
        command: "gemini",
        color: "#93b4ff",
        initials: "GM",
    },
    Profile {
        id: ProfileId::Custom,
        name: "Custom command",
        command: "",
        color: "#c4a3ff",
        initials: "AI",
    },
];

impl ProfileId {
    pub fn profile(self) -> &'static Profile {
        PROFILES
            .iter()
            .find(|profile| profile.id == self)
            .expect("every profile ID has a profile")
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct Camera {
    #[serde(serialize_with = "serialize_number")]
    pub x: f64,
    #[serde(serialize_with = "serialize_number")]
    pub y: f64,
    #[serde(serialize_with = "serialize_number")]
    pub z: f64,
}

/// A terminal card. Runtime state such as the process ID or output is never part of it.
#[derive(Debug, Clone, PartialEq)]
pub struct Card {
    pub id: String,
    pub profile: ProfileId,
    pub title: String,
    /// Absent in legacy files: their names remain manual, even when equal to a profile default.
    pub title_mode: Option<crate::titles::TitleMode>,
    pub title_revision: u64,
    pub cwd: String,
    pub command: String,
    pub session: Option<SessionMetadata>,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    /// Text size in CSS pixels. `None` is the default, `terminal_font_size::DEFAULT`.
    pub font_size: Option<u8>,
    /// An absent color preserves the original frame; profile badges are independent.
    pub color: Option<Color>,
    /// `None` inherits the workspace theme; Current is an explicit override.
    pub theme: Option<TerminalTheme>,
    /// The Claude Code account the terminal's shell runs as (see [`crate::accounts`]). `None`
    /// leaves the shell's own `CLAUDE_CONFIG_DIR`, normally `~/.claude`.
    pub claude_account: Option<String>,
    /// Outermost first. Empty when ungrouped.
    pub groups: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

/// One end of a line: attached to another element, or a free point.
#[derive(Debug, Clone, PartialEq)]
pub enum Endpoint {
    Element(String),
    Point { x: f64, y: f64 },
}

#[derive(Debug, Clone, PartialEq)]
pub enum ItemKind {
    Text {
        rect: Rect,
        text: String,
    },
    Note {
        rect: Rect,
        text: String,
    },
    Shape {
        rect: Rect,
        shape: Shape,
        text: String,
    },
    Frame {
        rect: Rect,
        title: String,
    },
    /// `asset` is a content-addressed file name in the assets folder.
    Image {
        rect: Rect,
        asset: String,
    },
    Line {
        start: Endpoint,
        end: Endpoint,
        arrow: bool,
    },
}

impl ItemKind {
    pub fn type_name(&self) -> &'static str {
        match self {
            ItemKind::Text { .. } => "text",
            ItemKind::Note { .. } => "note",
            ItemKind::Shape { .. } => "shape",
            ItemKind::Frame { .. } => "frame",
            ItemKind::Image { .. } => "image",
            ItemKind::Line { .. } => "line",
        }
    }
}

/// A board item: text, a sticky note, a shape, a frame, an image, or a line.
#[derive(Debug, Clone, PartialEq)]
pub struct Item {
    pub hook: Option<crate::pointers::Pointer>,
    /// A note whose text is a web address, shown as a live website card (see [`crate::websites`]).
    /// Versions without website cards drop this field and show the note.
    pub website: bool,
    /// The tabs of a website card. Versions without them drop them and keep the address in front.
    pub website_tabs: Option<crate::websites::Tabs>,
    /// A note whose text is a file's path, shown as an editor card (see [`crate::text_files`]), and
    /// where its view was left. Versions without editor cards drop this field and show the note.
    pub editor: Option<crate::text_files::View>,
    /// A note whose text is a folder's path, shown as an explorer card (see [`crate::explorer`]).
    pub explorer: Option<crate::explorer::View>,
    /// The rest of a note's or text label's text after `limits::TEXT` units. Versions without this
    /// field drop it and show the start of the text.
    pub more_text: Option<String>,
    pub id: String,
    pub kind: ItemKind,
    pub color: Option<Color>,
    pub font_size: Option<FontSize>,
    pub groups: Vec<String>,
}

/// Canvas ownership is optional format-3 metadata. The flat arrays remain authoritative for
/// recovery, portable assets, and older readers; absent metadata retains the legacy serialization.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Canvas {
    pub id: String,
    pub name: String,
    pub camera: Camera,
    pub card_ids: Vec<String>,
    pub item_ids: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub selected: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub focused: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub split: Option<Split>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dock: Option<Dock>,
    /// The whole dock when websites are pinned too. `dock` then holds its terminals only, because
    /// versions without this field reject a dock with anything else in it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub website_dock: Option<Dock>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub bundles: Vec<Bundle>,
    /// The whole of each bundle that holds explorer cards. `bundles` then holds their terminals only,
    /// because versions without this field reject a bundle with anything else in it.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub folder_bundles: Vec<Bundle>,
}

/// Terminals sharing one card on the canvas, in nested splits and tabs laid out like the dock. Each
/// member keeps the card's rectangle as its own, so readers without bundles see overlapping cards.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Bundle {
    pub id: String,
    pub layout: DockNode,
}

/// Terminals pinned beside the canvas in nested splits. `width` is the dock's share of the room it
/// shares with the canvas, from 0.05 to 0.95. Like `focused`, it is optional view state.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Dock {
    #[serde(serialize_with = "serialize_number")]
    pub width: f64,
    pub layout: DockNode,
}

pub type DockNode = PaneNode<DockTerminal>;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DockTerminal {
    pub card_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tabs: Option<Vec<String>>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasPane {
    pub canvas_id: String,
}

/// A leaf or two or more nodes sharing a split's room in proportion to `sizes`.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(untagged)]
pub enum PaneNode<T> {
    Leaf(T),
    Split {
        orientation: SplitOrientation,
        children: Vec<PaneNode<T>>,
        #[serde(serialize_with = "serialize_numbers")]
        sizes: Vec<f64>,
    },
}

/// Location snapshots use the slots 1 to this number, one per digit key.
pub const LOCATION_SLOTS: u8 = 9;

/// A camera position saved to a numbered slot, like a camera bookmark in a strategy game. Jumping
/// to it reveals its canvas, sets its camera, and types in `card_id` when that terminal is running.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Location {
    pub slot: u8,
    pub canvas_id: String,
    pub camera: Camera,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub card_id: Option<String>,
}

/// Dock splits nest at most this deep.
pub const DOCK_DEPTH: usize = 32;

/// Focus on several terminals of a canvas at once, side by side (`row`) or stacked (`column`).
/// Like `focused`, it is optional view state: older readers ignore it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Split {
    /// Two to four distinct terminals of the canvas, in the order they are shown.
    pub card_ids: Vec<String>,
    pub orientation: SplitOrientation,
    /// Each terminal's share of the room, from 0.01 to 1. The renderer scales them to fill the view.
    #[serde(serialize_with = "serialize_numbers")]
    pub sizes: Vec<f64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum SplitOrientation {
    Row,
    Column,
}

fn serialize_numbers<S: Serializer>(values: &[f64], serializer: S) -> std::result::Result<S::Ok, S::Error> {
    #[derive(Serialize)]
    struct Number(#[serde(serialize_with = "serialize_number")] f64);
    serializer.collect_seq(values.iter().map(|value| Number(*value)))
}

/// A validated workspace in the current format.
#[derive(Debug, Clone, PartialEq)]
pub struct Workspace {
    pub hooks_paused: bool,
    pub name: String,
    pub camera: Camera,
    pub cards: Vec<Card>,
    pub items: Vec<Item>,
    pub canvases: Vec<Canvas>,
    pub active_canvas: Option<String>,
    pub canvas_layout: Option<PaneNode<CanvasPane>>,
    /// Saved camera positions, at most one per slot, each on one of `canvases`. Optional view state.
    pub locations: Vec<Location>,
    /// `None` uses Current and omits the field when serializing.
    pub terminal_theme: Option<TerminalTheme>,
    /// The palette of the `custom` theme. Kept whether or not a terminal uses it.
    pub custom_theme: Option<CustomTheme>,
}

/// A workspace's own terminal palette: one lowercase `#rrggbb` color for each of
/// [`CUSTOM_THEME_KEYS`], in that order.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CustomTheme(Vec<String>);

impl CustomTheme {
    /// The color named `key`, one of [`CUSTOM_THEME_KEYS`].
    pub fn get(&self, key: &str) -> Option<&str> {
        let index = CUSTOM_THEME_KEYS.iter().position(|known| *known == key)?;
        Some(&self.0[index])
    }
}

impl Serialize for CustomTheme {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.collect_map(CUSTOM_THEME_KEYS.iter().zip(&self.0))
    }
}

impl Workspace {
    pub fn to_value(&self) -> Value {
        serde_json::to_value(self).expect("workspaces serialize")
    }

    /// The text of a workspace file. `assets` holds the embedded images of a portable export.
    pub fn to_file_string(&self, assets: Option<&Map<String, Value>>) -> String {
        let mut value = self.to_value();
        if let (Some(assets), Value::Object(fields)) = (assets, &mut value) {
            fields.insert("assets".to_owned(), Value::Object(assets.clone()));
        }
        serde_json::to_string_pretty(&value).expect("workspaces serialize")
    }
}

/// Serializes a number like `JSON.stringify`.
struct Number(f64);

impl Serialize for Number {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serialize_number(&self.0, serializer)
    }
}

impl Serialize for Workspace {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        let mut map = serializer.serialize_map(None)?;
        map.serialize_entry("version", &VERSION)?;
        map.serialize_entry("name", &self.name)?;
        map.serialize_entry("camera", &self.camera)?;
        map.serialize_entry("cards", &self.cards)?;
        map.serialize_entry("items", &self.items)?;
        if self.hooks_paused {
            map.serialize_entry("hooksPaused", &true)?;
        }
        if !self.canvases.is_empty() {
            map.serialize_entry("canvases", &self.canvases)?;
            map.serialize_entry("activeCanvas", &self.active_canvas)?;
        }
        if let Some(layout) = &self.canvas_layout {
            map.serialize_entry("canvasLayout", layout)?;
        }
        if !self.locations.is_empty() {
            map.serialize_entry("locations", &self.locations)?;
        }
        if let Some(theme) = self.terminal_theme {
            map.serialize_entry("terminalTheme", &theme)?;
        }
        if let Some(theme) = &self.custom_theme {
            map.serialize_entry("customTheme", theme)?;
        }
        map.end()
    }
}

impl Serialize for Card {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        let mut map = serializer.serialize_map(None)?;
        map.serialize_entry("id", &self.id)?;
        map.serialize_entry("type", "terminal")?;
        map.serialize_entry("profile", &self.profile)?;
        map.serialize_entry("title", &self.title)?;
        map.serialize_entry("cwd", &self.cwd)?;
        map.serialize_entry("command", &self.command)?;
        if let Some(session) = &self.session {
            map.serialize_entry("session", session)?;
        }
        map.serialize_entry("x", &Number(self.x))?;
        map.serialize_entry("y", &Number(self.y))?;
        map.serialize_entry("w", &Number(self.w))?;
        map.serialize_entry("h", &Number(self.h))?;
        if let Some(mode) = self.title_mode {
            map.serialize_entry("titleMode", &mode)?;
        }
        if self.title_revision > 0 {
            map.serialize_entry("titleRevision", &self.title_revision)?;
        }
        if let Some(size) = self.font_size {
            map.serialize_entry("fontSize", &size)?;
        }
        if let Some(account) = &self.claude_account {
            map.serialize_entry("claudeAccount", account)?;
        }
        if let Some(color) = self.color {
            map.serialize_entry("color", &color)?;
        }
        if let Some(theme) = self.theme {
            map.serialize_entry("theme", &theme)?;
        }
        if !self.groups.is_empty() {
            map.serialize_entry("groups", &self.groups)?;
        }
        map.end()
    }
}

impl Serialize for Endpoint {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        let mut map = serializer.serialize_map(None)?;
        match self {
            Endpoint::Element(id) => map.serialize_entry("id", id)?,
            Endpoint::Point { x, y } => {
                map.serialize_entry("x", &Number(*x))?;
                map.serialize_entry("y", &Number(*y))?;
            }
        }
        map.end()
    }
}

impl Serialize for Item {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        let mut map = serializer.serialize_map(None)?;
        map.serialize_entry("id", &self.id)?;
        map.serialize_entry("type", self.kind.type_name())?;
        let rect = |map: &mut S::SerializeMap, rect: &Rect| -> Result<(), S::Error> {
            map.serialize_entry("x", &Number(rect.x))?;
            map.serialize_entry("y", &Number(rect.y))?;
            map.serialize_entry("w", &Number(rect.w))?;
            map.serialize_entry("h", &Number(rect.h))
        };
        match &self.kind {
            ItemKind::Line { start, end, arrow } => {
                map.serialize_entry("start", start)?;
                map.serialize_entry("end", end)?;
                map.serialize_entry("arrow", arrow)?;
            }
            ItemKind::Text { rect: r, text } | ItemKind::Note { rect: r, text } => {
                rect(&mut map, r)?;
                map.serialize_entry("text", text)?;
            }
            ItemKind::Shape { rect: r, shape, text } => {
                rect(&mut map, r)?;
                map.serialize_entry("shape", shape)?;
                map.serialize_entry("text", text)?;
            }
            ItemKind::Frame { rect: r, title } => {
                rect(&mut map, r)?;
                map.serialize_entry("title", title)?;
            }
            ItemKind::Image { rect: r, asset } => {
                rect(&mut map, r)?;
                map.serialize_entry("asset", asset)?;
            }
        }
        if let Some(more) = &self.more_text {
            map.serialize_entry("moreText", more)?;
        }
        if let Some(hook) = &self.hook {
            map.serialize_entry("hook", hook)?;
        }
        if self.website {
            map.serialize_entry("website", &true)?;
        }
        if let Some(tabs) = &self.website_tabs {
            map.serialize_entry("tabs", &tabs.tabs)?;
            map.serialize_entry("tab", &tabs.active)?;
            if tabs.vertical {
                map.serialize_entry("tabSide", "left")?;
            }
        }
        if let Some(view) = &self.editor {
            map.serialize_entry("editor", view)?;
        }
        if let Some(view) = &self.explorer {
            map.serialize_entry("explorer", view)?;
        }
        if let Some(color) = self.color {
            map.serialize_entry("color", &color)?;
        }
        if let Some(size) = self.font_size {
            map.serialize_entry("fontSize", &size)?;
        }
        if !self.groups.is_empty() {
            map.serialize_entry("groups", &self.groups)?;
        }
        map.end()
    }
}

/* ---------- Field checks ---------- */

/// `raw.key`: absent for non-objects, like a property read on a JavaScript primitive.
fn field<'a>(raw: Option<&'a Value>, key: &str) -> Option<&'a Value> {
    raw?.as_object()?.get(key)
}

/// A number within `min..=max`. JSON cannot carry `Infinity` or `NaN`.
fn finite(value: Option<&Value>, min: f64, max: f64) -> Option<f64> {
    value?.as_f64().filter(|n| (min..=max).contains(n))
}

/// A single-line string of at most `max` UTF-16 units, trimmed.
fn text(value: Option<&Value>, max: usize, label: &str) -> Result<String> {
    match value {
        Some(Value::String(s)) if utf16_len(s) <= max && !has_c0_control(s) => Ok(trim(s).to_owned()),
        _ => invalid(format!("Invalid {label}.")),
    }
}

/// Board text of at most `max` UTF-16 units: newlines and tabs are allowed, CR and CRLF become LF,
/// and nothing is trimmed.
fn multiline(value: Option<&Value>, max: usize, label: &str) -> Result<String> {
    let Some(value) = value else { return Ok(String::new()) };
    let Value::String(raw) = value else {
        return invalid(format!("Invalid {label}."));
    };
    let mut normalized = String::with_capacity(raw.len());
    let mut chars = raw.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\r' {
            chars.next_if_eq(&'\n');
            normalized.push('\n');
        } else {
            normalized.push(c);
        }
    }
    let control = normalized.bytes().any(|b| b < 0x20 && b != b'\t' && b != b'\n');
    if utf16_len(&normalized) > max || control {
        return invalid(format!("Invalid {label}."));
    }
    Ok(normalized)
}

fn identifier(value: Option<&Value>, label: &str) -> Result<String> {
    let id = text(value, 80, label)?;
    if id.is_empty() || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') {
        return invalid(format!("Invalid {label}."));
    }
    Ok(id)
}

fn position(raw: Option<&Value>, label: &str) -> Result<(f64, f64)> {
    let axis = |key| {
        finite(field(raw, key), -limits::COORDINATE, limits::COORDINATE)
            .ok_or_else(|| crate::Error::Invalid(format!("Invalid {label} position.")))
    };
    Ok((axis("x")?, axis("y")?))
}

/// `groups` lists an element's groups from the outermost to the innermost. Format 2 stored one `group`.
fn groups(raw: &Value, version: u32) -> Result<Vec<String>> {
    let migrated;
    let groups = if version < 3 {
        match field(Some(raw), "group") {
            None | Some(Value::Null) => return Ok(Vec::new()),
            Some(group) => {
                migrated = Value::Array(vec![group.clone()]);
                &migrated
            }
        }
    } else {
        match field(Some(raw), "groups") {
            None | Some(Value::Null) => return Ok(Vec::new()),
            Some(groups) => groups,
        }
    };
    let Some(list) = groups.as_array().filter(|list| list.len() <= limits::GROUP_DEPTH) else {
        return invalid("Invalid groups.");
    };
    let ids = list
        .iter()
        .map(|group| identifier(Some(group), "group ID"))
        .collect::<Result<Vec<_>>>()?;
    if ids.iter().collect::<HashSet<_>>().len() != ids.len() {
        return invalid("Invalid groups.");
    }
    Ok(ids)
}

fn style(raw: &Value, item_type: &str) -> Result<(Option<Color>, Option<FontSize>)> {
    let set = |key, default| match field(Some(raw), key) {
        None | Some(Value::Null) => None,
        Some(Value::String(s)) if s == default => None,
        Some(value) => Some(value.as_str()),
    };
    let mut color = None;
    if COLORED_TYPES.contains(&item_type)
        && let Some(value) = set("color", "default")
    {
        color = Some(
            value
                .and_then(Color::parse)
                .ok_or_else(|| crate::Error::Invalid("Unsupported item color.".into()))?,
        );
    }
    let mut font_size = None;
    if TEXT_TYPES.contains(&item_type)
        && let Some(value) = set("fontSize", "medium")
    {
        font_size = Some(
            value
                .and_then(FontSize::parse)
                .ok_or_else(|| crate::Error::Invalid("Unsupported text size.".into()))?,
        );
    }
    Ok((color, font_size))
}

/// A terminal's text size: whole pixels within the supported range, or `None` for the default.
/// Like session metadata, a display preference is best effort, so an unusable value falls back to
/// the default instead of discarding the layout. Builds without this field drop it on load.
fn terminal_font(value: Option<&Value>) -> Option<u8> {
    use terminal_font_size::{DEFAULT, MAX, MIN};
    let size = value?
        .as_f64()
        .filter(|n| n.fract() == 0.0 && (f64::from(MIN)..=f64::from(MAX)).contains(n))? as u8;
    (size != DEFAULT).then_some(size)
}

/* ---------- Validation ---------- */

fn terminal_theme(value: Option<&Value>) -> Result<Option<TerminalTheme>> {
    match value {
        None | Some(Value::Null) => Ok(None),
        Some(value) => value
            .as_str()
            .and_then(TerminalTheme::parse)
            .map(Some)
            .ok_or_else(|| crate::Error::Invalid("Unsupported terminal theme.".into())),
    }
}

/// A workspace's custom palette must name every color as `#rrggbb`; other fields are dropped.
fn custom_theme(value: Option<&Value>) -> Result<Option<CustomTheme>> {
    let colors = match value {
        None | Some(Value::Null) => return Ok(None),
        Some(Value::Object(colors)) => colors,
        Some(_) => return invalid("Invalid custom terminal theme."),
    };
    let hex = |value: &Value| {
        value
            .as_str()
            .filter(|text| text.len() == 7 && text.starts_with('#') && text[1..].bytes().all(|b| b.is_ascii_hexdigit()))
            .map(str::to_ascii_lowercase)
    };
    CUSTOM_THEME_KEYS
        .iter()
        .map(|key| colors.get(*key).and_then(hex))
        .collect::<Option<Vec<_>>>()
        .map(|colors| Some(CustomTheme(colors)))
        .ok_or_else(|| crate::Error::Invalid("Invalid custom terminal theme.".into()))
}

/// Validates a terminal card from a workspace in `version`'s format.
pub fn validate_card(card: &Value, version: u32) -> Result<Card> {
    if field(Some(card), "type").and_then(Value::as_str) != Some("terminal") {
        return invalid("Unsupported card type.");
    }
    let raw = Some(card);
    let id = identifier(field(raw, "id"), "card ID")?;
    let Some(profile) = field(raw, "profile").and_then(Value::as_str).and_then(ProfileId::parse) else {
        return invalid("Unknown terminal profile.");
    };
    let mut title = text(field(raw, "title"), 100, "title")?;
    if title.is_empty() {
        "Terminal".clone_into(&mut title);
    }
    let cwd = text(field(raw, "cwd"), 4096, "working directory")?;
    let command = text(field(raw, "command"), 2000, "command")?;
    // Optional recovery metadata is best effort: a bad ID never discards the layout.
    let session = field(raw, "session").and_then(session_metadata);
    let (x, y) = position(raw, "card")?;
    let size = |key, min, max| {
        finite(field(raw, key), min, max).ok_or_else(|| crate::Error::Invalid("Invalid card size.".into()))
    };
    let w = size("w", 400.0, 2400.0)?;
    let h = size("h", 280.0, 1800.0)?;
    let font_size = terminal_font(field(raw, "fontSize"));
    // Like the text size, an unusable account name falls back to the default account.
    let claude_account = field(raw, "claudeAccount")
        .and_then(Value::as_str)
        .and_then(crate::accounts::name);
    let groups = groups(card, version)?;
    let (color, _) = style(card, "terminal")?;
    let theme = terminal_theme(field(raw, "theme"))?;
    Ok(Card {
        id,
        profile,
        title,
        title_mode: field(raw, "titleMode")
            .and_then(Value::as_str)
            .and_then(crate::titles::TitleMode::parse),
        title_revision: field(raw, "titleRevision")
            .and_then(Value::as_u64)
            .filter(|value| *value <= 9_007_199_254_740_991)
            .unwrap_or(0),
        cwd,
        command,
        session,
        x,
        y,
        w,
        h,
        font_size,
        color,
        theme,
        claude_account,
        groups,
    })
}

fn endpoint(raw: Option<&Value>) -> Result<Endpoint> {
    if let Some(Value::Object(fields)) = raw
        && fields.contains_key("id")
    {
        return Ok(Endpoint::Element(identifier(fields.get("id"), "connector target")?));
    }
    let (x, y) = position(raw, "line endpoint")?;
    Ok(Endpoint::Point { x, y })
}

/// Validates a board item from a workspace in `version`'s format.
pub fn validate_item(raw: &Value, version: u32) -> Result<Item> {
    let Some(item_type) = field(Some(raw), "type")
        .and_then(Value::as_str)
        .filter(|t| ITEM_TYPES.contains(t))
    else {
        return invalid("Unsupported canvas item type.");
    };
    let fields = Some(raw);
    let id = identifier(field(fields, "id"), "item ID")?;
    let kind = if item_type == "line" {
        let start = endpoint(field(fields, "start"))?;
        let end = endpoint(field(fields, "end"))?;
        ItemKind::Line {
            start,
            end,
            arrow: field(fields, "arrow") == Some(&Value::Bool(true)),
        }
    } else {
        let (x, y) = position(fields, "item")?;
        let max = if item_type == "frame" {
            FRAME_SIZE_MAX
        } else {
            ITEM_SIZE_MAX
        };
        let size = |key| {
            finite(field(fields, key), ITEM_SIZE_MIN, max)
                .ok_or_else(|| crate::Error::Invalid("Invalid item size.".into()))
        };
        let rect = Rect {
            x,
            y,
            w: size("w")?,
            h: size("h")?,
        };
        match item_type {
            "text" => ItemKind::Text {
                rect,
                text: multiline(field(fields, "text"), limits::TEXT, "text text")?,
            },
            "note" => ItemKind::Note {
                rect,
                text: multiline(field(fields, "text"), limits::TEXT, "note text")?,
            },
            "shape" => {
                let Some(shape) = field(fields, "shape").and_then(Value::as_str).and_then(Shape::parse) else {
                    return invalid("Unsupported shape.");
                };
                ItemKind::Shape {
                    rect,
                    shape,
                    text: multiline(field(fields, "text"), limits::TEXT, "shape text")?,
                }
            }
            "frame" => {
                let empty = Value::String(String::new());
                let title = match field(fields, "title") {
                    None | Some(Value::Null) => &empty,
                    Some(title) => title,
                };
                let mut title = text(Some(title), 100, "frame title")?;
                if title.is_empty() {
                    "Frame".clone_into(&mut title);
                }
                ItemKind::Frame { rect, title }
            }
            _ => {
                let Some(asset) = field(fields, "asset")
                    .and_then(Value::as_str)
                    .filter(|name| is_asset_name(name))
                else {
                    return invalid("Invalid image asset.");
                };
                ItemKind::Image {
                    rect,
                    asset: asset.to_owned(),
                }
            }
        }
    };
    let (color, font_size) = style(raw, item_type)?;
    let groups = groups(raw, version)?;
    let hook = raw
        .get("hook")
        .filter(|value| !value.is_null())
        .map(crate::pointers::validate)
        .transpose()?;
    let more_text = match &kind {
        ItemKind::Text { text, .. } | ItemKind::Note { text, .. } => {
            let max = limits::LONG_TEXT - utf16_len(text);
            let more = field(fields, "moreText").filter(|value| !value.is_null());
            Some(multiline(more, max, &format!("{item_type} text"))?).filter(|more| !more.is_empty())
        }
        _ => None,
    };
    // Best effort, like session metadata: without a usable address the card stays a plain note.
    let website = field(fields, "website") == Some(&Value::Bool(true))
        && more_text.is_none()
        && matches!(&kind, ItemKind::Note { text, .. } if crate::websites::is_web_url(text));
    let website_tabs = match &kind {
        ItemKind::Note { text, .. } if website => crate::websites::Tabs::read(raw, text),
        _ => None,
    };
    let editor = match &kind {
        ItemKind::Note { text, .. } if more_text.is_none() => crate::text_files::View::read(raw, text),
        _ => None,
    };
    let explorer = match &kind {
        ItemKind::Note { text, .. } if more_text.is_none() && editor.is_none() => {
            crate::explorer::View::read(raw, text)
        }
        _ => None,
    };
    Ok(Item {
        hook,
        website,
        website_tabs,
        editor,
        explorer,
        more_text,
        id,
        kind,
        color,
        font_size,
        groups,
    })
}

/// `ASSET_NAME`: a lowercase SHA-256 hex digest and an image extension.
pub fn is_asset_name(name: &str) -> bool {
    let Some((hash, extension)) = name.split_once('.') else {
        return false;
    };
    hash.len() == 64
        && hash.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
        && matches!(extension, "png" | "jpg" | "gif" | "webp")
}

/// Nested groups form a tree: every member of a group shares the same enclosing groups.
fn check_group_nesting<'a>(elements: impl IntoIterator<Item = &'a [String]>) -> Result<()> {
    let mut parents: HashMap<&str, String> = HashMap::new();
    for groups in elements {
        for (index, group) in groups.iter().enumerate() {
            let path = groups[..index].join("/");
            if parents.get(group.as_str()).is_some_and(|parent| *parent != path) {
                return invalid("Inconsistent group nesting.");
            }
            parents.insert(group.as_str(), path);
        }
    }
    Ok(())
}

/// Validates a workspace in format 1, 2, or 3 and returns it in the current format.
pub fn validate_workspace(raw: &Value) -> Result<Workspace> {
    let version = field(Some(raw), "version")
        .and_then(Value::as_f64)
        .filter(|v| [1.0, 2.0, 3.0].contains(v));
    let cards = field(Some(raw), "cards").and_then(Value::as_array);
    let (Some(version), Some(raw_cards)) = (version, cards) else {
        return invalid("Unsupported workspace format or too many terminals.");
    };
    let version = version as u32;
    let raw_items: &[Value] = match (version, field(Some(raw), "items")) {
        (1, _) | (_, None | Some(Value::Null)) => &[],
        (_, Some(Value::Array(items))) if items.len() <= limits::ITEMS => items,
        _ => return invalid("Invalid canvas items or too many items."),
    };
    let camera = field(Some(raw), "camera").filter(|camera| truthy(Some(camera)));
    let coordinate = |key| finite(field(camera, key), -limits::COORDINATE, limits::COORDINATE);
    let (Some(x), Some(y), Some(z)) = (coordinate("x"), coordinate("y"), finite(field(camera, "z"), 0.35, 1.5)) else {
        return invalid("Invalid canvas camera.");
    };
    let cards = raw_cards
        .iter()
        .map(|card| validate_card(card, version))
        .collect::<Result<Vec<_>>>()?;
    let mut ids: HashSet<&str> = cards.iter().map(|card| card.id.as_str()).collect();
    if ids.len() != cards.len() {
        return invalid("Duplicate terminal IDs.");
    }
    let items = raw_items
        .iter()
        .map(|item| validate_item(item, version))
        .collect::<Result<Vec<_>>>()?;
    for item in &items {
        if !ids.insert(item.id.as_str()) {
            return invalid("Duplicate canvas item IDs.");
        }
    }
    // Connectors may attach to any element except another line or themselves.
    let targets: HashSet<&str> = cards
        .iter()
        .map(|card| card.id.as_str())
        .chain(
            items
                .iter()
                .filter(|item| !matches!(item.kind, ItemKind::Line { .. }))
                .map(|item| item.id.as_str()),
        )
        .collect();
    for item in &items {
        if let ItemKind::Line { start, end, .. } = &item.kind {
            for endpoint in [start, end] {
                if let Endpoint::Element(id) = endpoint
                    && !targets.contains(id.as_str())
                {
                    return invalid("Connector references a missing item.");
                }
            }
        }
    }
    check_group_nesting(
        cards
            .iter()
            .map(|card| &card.groups[..])
            .chain(items.iter().map(|item| &item.groups[..])),
    )?;
    let mut name = text(field(Some(raw), "name"), 100, "workspace name")?;
    if name.is_empty() {
        "Untitled workspace".clone_into(&mut name);
    }
    let terminal_theme =
        terminal_theme(field(Some(raw), "terminalTheme"))?.filter(|theme| *theme != TerminalTheme::Current);
    let custom_theme = custom_theme(field(Some(raw), "customTheme"))?;
    // Run canvas extension validation after main's checks to preserve their error precedence.
    let (canvases, active_canvas) = validate_canvases(raw, &cards, &items)?;
    let hooks_paused = match raw.get("hooksPaused") {
        None | Some(Value::Null) => false,
        Some(Value::Bool(value)) => *value,
        _ => return invalid("Invalid global hook pause."),
    };
    let mut board = Workspace {
        hooks_paused,
        name,
        camera: Camera { x, y, z },
        cards,
        items,
        canvases,
        active_canvas,
        canvas_layout: None,
        locations: Vec::new(),
        terminal_theme,
        custom_theme,
    };
    crate::pointers::validate_graph(&board)?;
    board.canvas_layout = canvas_layout(raw.get("canvasLayout"), &board.canvases, board.active_canvas.as_deref())?;
    board.locations = locations(raw.get("locations"), &board.canvases)?;
    Ok(board)
}

/// The workspace a new window starts with.
pub fn create_workspace() -> Workspace {
    Workspace {
        hooks_paused: false,
        name: "My AI workspace".to_owned(),
        camera: Camera {
            x: 48.0,
            y: 48.0,
            z: 1.0,
        },
        cards: Vec::new(),
        items: Vec::new(),
        canvases: Vec::new(),
        active_canvas: None,
        canvas_layout: None,
        locations: Vec::new(),
        terminal_theme: None,
        custom_theme: None,
    }
}

/// A canvas's split view: two to four distinct terminals of `card_ids`, a known orientation, and one
/// share of the room for each.
fn split(raw: &Value, card_ids: &[String]) -> Result<Split> {
    let fail = || invalid("Invalid canvas split.");
    let Some(ids) = raw
        .get("cardIds")
        .and_then(Value::as_array)
        .filter(|ids| (2..=4).contains(&ids.len()))
    else {
        return fail();
    };
    let mut members = Vec::with_capacity(ids.len());
    for value in ids {
        let id = identifier(Some(value), "canvas split")?;
        if !card_ids.contains(&id) || members.contains(&id) {
            return fail();
        }
        members.push(id);
    }
    let orientation = match raw.get("orientation").and_then(Value::as_str) {
        Some("row") => SplitOrientation::Row,
        Some("column") => SplitOrientation::Column,
        _ => return fail(),
    };
    let sizes = raw
        .get("sizes")
        .and_then(Value::as_array)
        .filter(|sizes| sizes.len() == members.len())
        .and_then(|sizes| {
            sizes
                .iter()
                .map(|size| finite(Some(size), 0.01, 1.0))
                .collect::<Option<Vec<_>>>()
        });
    let Some(sizes) = sizes else {
        return fail();
    };
    Ok(Split {
        card_ids: members,
        orientation,
        sizes,
    })
}

/// A canvas's dock: a width and a layout pinning each terminal of `card_ids` at most once.
fn canvas_dock(raw: &Value, card_ids: &[String]) -> Result<Dock> {
    let width = finite(raw.get("width"), 0.05, 0.95);
    let mut available: HashSet<_> = card_ids.iter().map(String::as_str).collect();
    match (
        width,
        pane_node(
            raw.get("layout"),
            "cardId",
            &mut |raw| dock_terminal_leaf(&mut available, raw),
            0,
        ),
    ) {
        (Some(width), Some(layout)) => Ok(Dock { width, layout }),
        _ => invalid("Invalid canvas dock."),
    }
}

/// The dock with its websites, editor cards, and explorer cards, or `None` when it does not fit the canvas or the terminals in `dock`.
/// It only adds to `dock`, so one that is out of date never makes a workspace unreadable.
fn canvas_website_dock(
    raw: Option<&Value>,
    card_ids: &[String],
    item_ids: &[String],
    dock: Option<&Dock>,
) -> Option<Dock> {
    let whole = canvas_dock(raw?, &[card_ids, item_ids].concat()).ok()?;
    let (items, terminals): (HashSet<&str>, HashSet<&str>) = dock_terminals(&whole.layout)
        .into_iter()
        .partition(|id| item_ids.iter().any(|item| item == id));
    let pinned = dock.map(|dock| dock_terminals(&dock.layout)).unwrap_or_default();
    let fits = !items.is_empty() && terminals == pinned && !tabs_include(&whole.layout, &items);
    fits.then_some(whole)
}

/// Whether a pane with tabs holds any of `ids`. Only terminals share a pane.
fn tabs_include(node: &DockNode, ids: &HashSet<&str>) -> bool {
    match node {
        PaneNode::Leaf(DockTerminal { tabs, .. }) => tabs.iter().flatten().any(|id| ids.contains(id.as_str())),
        PaneNode::Split { children, .. } => children.iter().any(|child| tabs_include(child, ids)),
    }
}

/// A pane of a dock or bundle layout: one terminal, or two or more tabs, each taken from `available`.
fn dock_terminal_leaf(available: &mut HashSet<&str>, raw: &Map<String, Value>) -> Option<DockTerminal> {
    let id = raw.get("cardId")?.as_str()?;
    let tabs = match raw.get("tabs") {
        None | Some(Value::Null) if available.remove(id) => None,
        Some(Value::Array(tabs)) if tabs.len() >= 2 => {
            let ids = tabs.iter().map(Value::as_str).collect::<Option<Vec<_>>>()?;
            if !ids.contains(&id) || !ids.iter().all(|id| available.remove(*id)) {
                return None;
            }
            Some(ids.into_iter().map(str::to_owned).collect())
        }
        _ => return None,
    };
    Some(DockTerminal {
        card_id: id.to_owned(),
        tabs,
    })
}

/// A canvas's bundles: distinct IDs, each holding two or more terminals of `card_ids`. A terminal
/// belongs to at most one bundle and is never pinned in the dock at the same time.
fn canvas_bundles(raw: Option<&Value>, card_ids: &[String], dock: Option<&Dock>) -> Result<Vec<Bundle>> {
    let fail = || invalid("Invalid canvas bundle.");
    let list = match raw {
        None | Some(Value::Null) => return Ok(Vec::new()),
        Some(Value::Array(list)) => list,
        Some(_) => return fail(),
    };
    let pinned: HashSet<&str> = dock.map(|dock| dock_terminals(&dock.layout)).unwrap_or_default();
    let mut available: HashSet<&str> = card_ids
        .iter()
        .map(String::as_str)
        .filter(|id| !pinned.contains(id))
        .collect();
    let mut ids = HashSet::new();
    let mut bundles = Vec::with_capacity(list.len());
    for raw in list {
        let id = identifier(raw.get("id"), "canvas bundle")?;
        if !ids.insert(id.clone()) {
            return fail();
        }
        let Some(layout) = pane_node(
            raw.get("layout"),
            "cardId",
            &mut |raw| dock_terminal_leaf(&mut available, raw),
            0,
        ) else {
            return fail();
        };
        if dock_terminals(&layout).len() < 2 {
            return fail();
        }
        bundles.push(Bundle { id, layout });
    }
    Ok(bundles)
}

/// The bundles with explorer or editor cards, leaving out any that do not fit the canvas or its `bundles`. They
/// only add to `bundles`, so one that is out of date never makes a workspace unreadable.
fn canvas_folder_bundles(
    raw: Option<&Value>,
    card_ids: &[String],
    folder_ids: &[String],
    dock: Option<&Dock>,
    bundles: &[Bundle],
) -> Vec<Bundle> {
    let pinned: HashSet<&str> = dock.map(|dock| dock_terminals(&dock.layout)).unwrap_or_default();
    let folders: HashSet<&str> = folder_ids.iter().map(String::as_str).collect();
    let mut available: HashSet<&str> = card_ids
        .iter()
        .chain(folder_ids)
        .map(String::as_str)
        .filter(|id| !pinned.contains(id))
        .collect();
    let mut ids = HashSet::new();
    let mut result = Vec::new();
    for raw in raw.and_then(Value::as_array).into_iter().flatten() {
        let Ok(id) = identifier(raw.get("id"), "canvas bundle") else {
            continue;
        };
        let mut remaining = available.clone();
        let Some(layout) = pane_node(
            raw.get("layout"),
            "cardId",
            &mut |raw| dock_terminal_leaf(&mut remaining, raw),
            0,
        ) else {
            continue;
        };
        let (with_folders, terminals): (HashSet<&str>, HashSet<&str>) =
            dock_terminals(&layout).into_iter().partition(|id| folders.contains(id));
        // A terminal's place in `bundles` must agree with its place here.
        let agrees = match bundles.iter().find(|bundle| bundle.id == id) {
            Some(plain) => dock_terminals(&plain.layout) == terminals,
            None => {
                terminals.len() < 2
                    && !bundles
                        .iter()
                        .any(|plain| !dock_terminals(&plain.layout).is_disjoint(&terminals))
            }
        };
        let fits = !with_folders.is_empty()
            && with_folders.len() + terminals.len() >= 2
            && !tabs_include(&layout, &with_folders);
        if fits && agrees && ids.insert(id.clone()) {
            available.retain(|id| !with_folders.contains(id) && !terminals.contains(id));
            result.push(Bundle { id, layout });
        }
    }
    result
}

/// Every terminal of a dock or bundle layout, hidden tabs included.
fn dock_terminals(node: &DockNode) -> HashSet<&str> {
    match node {
        PaneNode::Leaf(DockTerminal { card_id, tabs }) => match tabs {
            Some(tabs) => tabs.iter().map(String::as_str).collect(),
            None => HashSet::from([card_id.as_str()]),
        },
        PaneNode::Split { children, .. } => children.iter().flat_map(dock_terminals).collect(),
    }
}

fn canvas_layout(
    raw: Option<&Value>,
    canvases: &[Canvas],
    active: Option<&str>,
) -> Result<Option<PaneNode<CanvasPane>>> {
    let Some(raw) = raw.filter(|value| !value.is_null()) else {
        return Ok(None);
    };
    let mut available: HashSet<_> = canvases.iter().map(|canvas| canvas.id.as_str()).collect();
    let mut leaf = |raw: &Map<String, Value>| {
        let id = raw.get("canvasId")?.as_str()?;
        available.remove(id).then(|| CanvasPane {
            canvas_id: id.to_owned(),
        })
    };
    let layout = pane_node(Some(raw), "canvasId", &mut leaf, 0);
    match layout {
        Some(layout @ PaneNode::Split { .. }) if active.is_some_and(|id| !available.contains(id)) => Ok(Some(layout)),
        _ => invalid("Invalid canvas layout."),
    }
}

/// Location snapshots: distinct slots from 1 to 9, each with a canvas ID, a camera within the canvas
/// limits, an optional name, and an optional terminal. A slot whose canvas is gone is dropped, and so
/// is a terminal no longer on its canvas, so deleting either never makes a workspace unreadable.
fn locations(raw: Option<&Value>, canvases: &[Canvas]) -> Result<Vec<Location>> {
    let fail = || invalid("Invalid location snapshot.");
    let list = match raw {
        None | Some(Value::Null) => return Ok(Vec::new()),
        Some(Value::Array(list)) if list.len() <= usize::from(LOCATION_SLOTS) => list,
        Some(_) => return fail(),
    };
    let mut slots = HashSet::new();
    let mut locations = Vec::with_capacity(list.len());
    for raw in list {
        let slot = raw
            .get("slot")
            .and_then(Value::as_u64)
            .filter(|slot| (1..=u64::from(LOCATION_SLOTS)).contains(slot));
        let Some(slot) = slot.and_then(|slot| u8::try_from(slot).ok()) else {
            return fail();
        };
        if !slots.insert(slot) {
            return fail();
        }
        let canvas_id = identifier(raw.get("canvasId"), "location snapshot")?;
        let camera = raw.get("camera");
        let coordinate = |key| finite(field(camera, key), -limits::COORDINATE, limits::COORDINATE);
        let (Some(x), Some(y), Some(z)) = (coordinate("x"), coordinate("y"), finite(field(camera, "z"), 0.35, 1.5))
        else {
            return fail();
        };
        let name = match raw.get("name") {
            None | Some(Value::Null) => None,
            value => Some(text(value, 100, "location snapshot")?).filter(|name| !name.is_empty()),
        };
        let card_id = match raw.get("cardId") {
            None | Some(Value::Null) => None,
            value => Some(identifier(value, "location snapshot")?),
        };
        let Some(canvas) = canvases.iter().find(|canvas| canvas.id == canvas_id) else {
            continue;
        };
        locations.push(Location {
            slot,
            card_id: card_id.filter(|id| canvas.card_ids.contains(id)),
            canvas_id,
            camera: Camera { x, y, z },
            name,
        });
    }
    Ok(locations)
}

/// `depth` splits enclose `raw`. Shares are positive and at most 1; the renderer scales them.
fn pane_node<T>(
    raw: Option<&Value>,
    leaf_key: &str,
    parse_leaf: &mut impl FnMut(&Map<String, Value>) -> Option<T>,
    depth: usize,
) -> Option<PaneNode<T>> {
    let raw = raw?.as_object()?;
    if raw.contains_key(leaf_key) {
        return parse_leaf(raw).map(PaneNode::Leaf);
    }
    if depth >= DOCK_DEPTH {
        return None;
    }
    let orientation = match raw.get("orientation")?.as_str()? {
        "row" => SplitOrientation::Row,
        "column" => SplitOrientation::Column,
        _ => return None,
    };
    let children = raw.get("children")?.as_array()?;
    let sizes = raw.get("sizes")?.as_array()?;
    if children.len() < 2 || sizes.len() != children.len() {
        return None;
    }
    let sizes = sizes
        .iter()
        .map(|size| size.as_f64().filter(|share| *share > 0.0 && *share <= 1.0))
        .collect::<Option<Vec<_>>>()?;
    let children = children
        .iter()
        .map(|child| pane_node(Some(child), leaf_key, parse_leaf, depth + 1))
        .collect::<Option<Vec<_>>>()?;
    Some(PaneNode::Split {
        orientation,
        children,
        sizes,
    })
}

fn validate_canvases(raw: &Value, cards: &[Card], items: &[Item]) -> Result<(Vec<Canvas>, Option<String>)> {
    let Some(list) = raw.get("canvases") else {
        if raw.get("activeCanvas").is_some() {
            return invalid("Invalid active canvas.");
        }
        return Ok((Vec::new(), None));
    };
    let Some(list) = list.as_array().filter(|list| !list.is_empty()) else {
        return invalid("Invalid canvases.");
    };
    let mut canvas_ids = HashSet::new();
    let mut owners = HashMap::new();
    let card_ids: HashSet<_> = cards.iter().map(|card| card.id.as_str()).collect();
    let item_ids: HashSet<_> = items.iter().map(|item| item.id.as_str()).collect();
    let mut canvases = Vec::with_capacity(list.len());
    for canvas in list {
        let id = identifier(canvas.get("id"), "canvas ID")?;
        if !canvas_ids.insert(id.clone()) {
            return invalid("Duplicate canvas IDs.");
        }
        let mut name = text(canvas.get("name"), 100, "canvas name")?;
        if name.is_empty() {
            "Untitled canvas".clone_into(&mut name);
        }
        let camera = canvas.get("camera");
        let coordinate = |key| finite(field(camera, key), -limits::COORDINATE, limits::COORDINATE);
        let (Some(x), Some(y), Some(z)) = (coordinate("x"), coordinate("y"), finite(field(camera, "z"), 0.35, 1.5))
        else {
            return invalid("Invalid canvas camera.");
        };
        let mut members = |key, allowed: &HashSet<&str>| -> Result<Vec<String>> {
            let Some(list) = canvas.get(key).and_then(Value::as_array) else {
                return invalid("Invalid canvas ownership.");
            };
            list.iter()
                .map(|value| {
                    let member = identifier(Some(value), "canvas member ID")?;
                    if !allowed.contains(member.as_str()) || owners.insert(member.clone(), id.clone()).is_some() {
                        return invalid("Invalid canvas ownership.");
                    }
                    Ok(member)
                })
                .collect()
        };
        let card_ids = members("cardIds", &card_ids)?;
        let item_ids = members("itemIds", &item_ids)?;
        let preference = |key, allowed: &[String]| -> Result<Option<String>> {
            match canvas.get(key) {
                None | Some(Value::Null) => Ok(None),
                Some(value) => {
                    let member = identifier(Some(value), "canvas focus")?;
                    if !allowed.contains(&member) {
                        return invalid("Invalid canvas focus.");
                    }
                    Ok(Some(member))
                }
            }
        };
        let selected = preference("selected", &[card_ids.clone(), item_ids.clone()].concat())?;
        let focused = preference("focused", &card_ids)?;
        let split = match canvas.get("split") {
            None | Some(Value::Null) => None,
            Some(value) => Some(split(value, &card_ids)?),
        };
        let dock = match canvas.get("dock") {
            None | Some(Value::Null) => None,
            Some(value) => Some(canvas_dock(value, &card_ids)?),
        };
        let pinnable_ids: Vec<String> = items
            .iter()
            .filter(|item| {
                (item.website || item.editor.is_some() || item.explorer.is_some()) && item_ids.contains(&item.id)
            })
            .map(|item| item.id.clone())
            .collect();
        let website_dock = canvas_website_dock(canvas.get("websiteDock"), &card_ids, &pinnable_ids, dock.as_ref());
        let bundles = canvas_bundles(canvas.get("bundles"), &card_ids, dock.as_ref())?;
        let folder_ids: Vec<String> = items
            .iter()
            .filter(|item| (item.explorer.is_some() || item.editor.is_some()) && item_ids.contains(&item.id))
            .map(|item| item.id.clone())
            .collect();
        let folder_bundles = canvas_folder_bundles(
            canvas.get("folderBundles"),
            &card_ids,
            &folder_ids,
            website_dock.as_ref().or(dock.as_ref()),
            &bundles,
        );
        canvases.push(Canvas {
            id,
            name,
            camera: Camera { x, y, z },
            card_ids,
            item_ids,
            selected,
            focused,
            split,
            dock,
            website_dock,
            bundles,
            folder_bundles,
        });
    }
    if owners.len() != cards.len() + items.len() {
        return invalid("Invalid canvas ownership.");
    }
    // Neither connectors nor groups can cross a canvas boundary.
    let mut group_owners = HashMap::new();
    for (id, groups) in cards
        .iter()
        .map(|card| (&card.id, &card.groups))
        .chain(items.iter().map(|item| (&item.id, &item.groups)))
    {
        for group in groups {
            if group_owners
                .insert(group, &owners[id])
                .is_some_and(|owner| owner != &owners[id])
            {
                return invalid("Groups cannot span canvases.");
            }
        }
    }
    for item in items {
        if let ItemKind::Line { start, end, .. } = &item.kind {
            for endpoint in [start, end] {
                if let Endpoint::Element(id) = endpoint
                    && owners[id] != owners[&item.id]
                {
                    return invalid("Connectors cannot span canvases.");
                }
            }
        }
    }
    let active = identifier(raw.get("activeCanvas"), "active canvas")?;
    if !canvas_ids.contains(&active) {
        return invalid("Invalid active canvas.");
    }
    Ok((canvases, Some(active)))
}

/// A new card from the UI's options: `profile`, `title`, `cwd`, `command`, `x`, and `y`.
pub fn create_card(options: &Value) -> Result<Card> {
    let option = |key| field(Some(options), key);
    let profile = option("profile")
        .and_then(Value::as_str)
        .and_then(ProfileId::parse)
        .unwrap_or(ProfileId::Shell)
        .profile();
    let or = |key, fallback: &str| {
        if truthy(option(key)) {
            option(key).cloned().unwrap_or_default()
        } else {
            Value::from(fallback)
        }
    };
    let unless_null = |key, fallback: Value| match option(key) {
        None | Some(Value::Null) => fallback,
        Some(value) => value.clone(),
    };
    let raw = json!({
        "id": uuid::Uuid::new_v4().to_string(),
        "type": "terminal",
        "profile": profile.id.as_str(),
        "title": or("title", profile.name),
        "cwd": or("cwd", ""),
        "command": unless_null("command", Value::from(profile.command)),
        "x": unless_null("x", Value::from(0)),
        "y": unless_null("y", Value::from(0)),
        "w": 660,
        "h": 430,
    });
    let mut card = validate_card(&raw, VERSION)?;
    card.title_mode = option("titleMode")
        .and_then(Value::as_str)
        .and_then(crate::titles::TitleMode::parse);
    if card.title_mode == Some(crate::titles::TitleMode::Automatic) {
        card.title = crate::titles::fallback(&card);
    }
    Ok(card)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn title_intent_is_explicit_and_roundtrips_without_changing_legacy_defaults() {
        use crate::titles::TitleMode;
        let legacy = create_card(&json!({ "profile": "codex" })).unwrap();
        assert_eq!(legacy.title_mode, None);
        assert!(!json!(legacy).as_object().unwrap().contains_key("titleMode"));
        let automatic =
            create_card(&json!({ "profile": "codex", "cwd": "C:\\repo", "titleMode": "automatic" })).unwrap();
        assert_eq!(automatic.title, "repo · Codex");
        for version in [1, 2, 3] {
            let mut board = create_workspace().to_value();
            board["version"] = json!(version);
            board["cards"] = json!([legacy, automatic]);
            let saved = validate_workspace(&board).unwrap();
            assert_eq!(saved.cards[0].title_mode, None);
            assert_eq!(saved.cards[1].title_mode, Some(TitleMode::Automatic));
            assert_eq!(validate_workspace(&saved.to_value()).unwrap(), saved);
        }
        for mode in [json!(null), json!(true), json!("AUTO"), json!({})] {
            let mut card = json!(legacy);
            card["titleMode"] = mode;
            card["titleRevision"] = json!("1");
            let card = validate_card(&card, VERSION).unwrap();
            assert_eq!(card.title_mode, None);
            assert_eq!(card.title_revision, 0);
        }
    }

    #[test]
    fn frames_may_span_the_board_while_other_items_keep_their_size_limit() {
        let item = |kind: &str, w: f64| {
            let mut raw =
                json!({ "id": "a", "type": kind, "x": 0, "y": 0, "w": w, "h": 100, "title": "Frame", "text": "" });
            if kind == "shape" {
                raw["shape"] = json!("rect");
            }
            validate_item(&raw, VERSION)
        };
        assert!(item("frame", ITEM_SIZE_MAX + 1.0).is_ok());
        assert!(item("frame", FRAME_SIZE_MAX).is_ok());
        assert_eq!(
            item("frame", FRAME_SIZE_MAX + 1.0).unwrap_err().to_string(),
            "Invalid item size."
        );
        for kind in ["text", "note", "shape"] {
            assert!(item(kind, ITEM_SIZE_MAX).is_ok(), "{kind}");
            assert_eq!(
                item(kind, ITEM_SIZE_MAX + 1.0).unwrap_err().to_string(),
                "Invalid item size.",
                "{kind}"
            );
        }
    }

    #[test]
    fn whole_number_versions_written_as_floats_are_accepted() {
        let board: Value =
            serde_json::from_str(r#"{"version":3.0,"name":"x","camera":{"x":0,"y":0,"z":1.0},"cards":[]}"#).unwrap();
        assert_eq!(
            validate_workspace(&board).unwrap().to_value()["camera"],
            json!({ "x": 0, "y": 0, "z": 1 })
        );
    }

    #[test]
    fn new_cards_follow_their_profile() {
        let claude = create_card(&json!({ "profile": "claude" })).unwrap();
        assert_eq!(
            (claude.title.as_str(), claude.command.as_str()),
            ("Claude Code", "claude")
        );
        assert_eq!(
            create_card(&json!({ "profile": "codex", "command": "" }))
                .unwrap()
                .command,
            ""
        );
        assert_eq!(create_card(&Value::Null).unwrap().profile, ProfileId::Shell);
        assert_eq!(
            create_card(&json!({ "profile": "nope", "title": "" })).unwrap().title,
            "Terminal"
        );
        assert!(uuid::Uuid::parse_str(&create_card(&json!({})).unwrap().id).is_ok());
        assert_eq!(
            create_card(&json!({ "title": 5 })).unwrap_err().to_string(),
            "Invalid title."
        );
        assert_eq!(
            create_card(&json!({ "command": "a\nb" })).unwrap_err().to_string(),
            "Invalid command."
        );
    }

    #[test]
    fn terminal_text_sizes_are_kept_in_range_and_dropped_otherwise() {
        let card = |size: Value| {
            let mut raw = json!(create_card(&json!({ "title": "Sized" })).unwrap());
            raw["fontSize"] = size;
            raw["groups"] = json!(["g"]);
            validate_card(&raw, VERSION).unwrap()
        };
        for (size, kept) in [
            (json!(8), Some(8)),
            (json!(16), Some(16)),
            (json!(32), Some(32)),
            (json!(20.0), Some(20)),
        ] {
            assert_eq!(card(size).font_size, kept);
        }
        // The default, and anything unusable, leave the card at the default without rejecting it.
        for size in [
            json!(12),
            json!(7),
            json!(33),
            json!(14.5),
            json!(-16),
            json!("16"),
            json!(null),
            json!([16]),
        ] {
            let validated = card(size.clone());
            assert_eq!(validated.font_size, None, "{size}");
            assert!(
                !json!(validated).as_object().unwrap().contains_key("fontSize"),
                "{size}"
            );
        }
        assert_eq!(create_card(&json!({ "fontSize": 20 })).unwrap().font_size, None);
        let saved = json!(card(json!(20)));
        let keys: Vec<&str> = saved.as_object().unwrap().keys().map(String::as_str).collect();
        assert_eq!(keys[keys.len() - 3..], ["h", "fontSize", "groups"]);
        assert_eq!(saved["fontSize"], json!(20));
    }

    #[test]
    fn terminal_text_sizes_survive_a_workspace_roundtrip_in_every_format() {
        for version in [1, 2, 3] {
            let mut board = create_workspace().to_value();
            board["version"] = json!(version);
            let mut sized = json!(create_card(&json!({})).unwrap());
            sized["fontSize"] = json!(18);
            board["cards"] = json!([sized, create_card(&json!({})).unwrap()]);
            let validated = validate_workspace(&board).unwrap();
            assert_eq!(
                validated.cards.iter().map(|card| card.font_size).collect::<Vec<_>>(),
                [Some(18), None]
            );
            let saved: Value = serde_json::from_str(&validated.to_file_string(None)).unwrap();
            assert_eq!(validate_workspace(&saved).unwrap(), validated);
        }
    }

    #[test]
    fn claude_accounts_are_kept_when_valid_and_dropped_otherwise() {
        let card = |account: Value| {
            let mut raw = json!(create_card(&json!({})).unwrap());
            raw["fontSize"] = json!(16);
            raw["claudeAccount"] = account;
            raw["groups"] = json!(["g"]);
            validate_card(&raw, VERSION).unwrap()
        };
        assert_eq!(card(json!(" Work ")).claude_account.as_deref(), Some("Work"));
        for account in [json!(""), json!("a/b"), json!("con"), json!(5), json!(null)] {
            let validated = card(account.clone());
            assert_eq!(validated.claude_account, None, "{account}");
            assert!(!json!(validated).as_object().unwrap().contains_key("claudeAccount"));
        }
        let saved = json!(card(json!("Work")));
        let keys: Vec<&str> = saved.as_object().unwrap().keys().map(String::as_str).collect();
        assert_eq!(keys[keys.len() - 3..], ["fontSize", "claudeAccount", "groups"]);
        for version in [1, 2, 3] {
            let mut board = create_workspace().to_value();
            board["version"] = json!(version);
            let mut raw = json!(create_card(&json!({})).unwrap());
            raw["claudeAccount"] = json!("Work");
            board["cards"] = json!([raw]);
            let validated = validate_workspace(&board).unwrap();
            assert_eq!(validated.cards[0].claude_account.as_deref(), Some("Work"));
            let saved: Value = serde_json::from_str(&validated.to_file_string(None)).unwrap();
            assert_eq!(validate_workspace(&saved).unwrap(), validated);
        }
    }

    #[test]
    fn a_bundle_with_a_folder_card_is_saved_apart_from_the_bundles_older_versions_read() {
        let mut board = create_workspace().to_value();
        let cards: Vec<Value> = (0..2).map(|_| json!(create_card(&json!({})).unwrap())).collect();
        let (one, two) = (cards[0]["id"].clone(), cards[1]["id"].clone());
        let path = if cfg!(windows) { r"C:\code" } else { "/code" };
        board["cards"] = json!(cards);
        board["items"] = json!([{ "id": "folder", "type": "note", "x": 0, "y": 0, "w": 400, "h": 300, "text": path, "explorer": {} },
            { "id": "note", "type": "note", "x": 0, "y": 0, "w": 400, "h": 300, "text": "plain" }]);
        board["activeCanvas"] = json!("c");
        let leaf = |id: &Value| json!({ "cardId": id });
        let bundle = |ids: &[&Value]| {
            json!({ "id": "b", "layout": { "orientation": "row", "sizes": vec![1.0 / ids.len() as f64; ids.len()],
                "children": ids.iter().map(|id| leaf(id)).collect::<Vec<_>>() } })
        };
        let open = |bundles: Value, folder_bundles: Value| {
            let mut board = board.clone();
            board["canvases"] = json!([{ "id": "c", "name": "C", "camera": { "x": 0, "y": 0, "z": 1 },
                "cardIds": [one, two], "itemIds": ["folder", "note"], "bundles": bundles, "folderBundles": folder_bundles }]);
            json!(validate_workspace(&board).unwrap())["canvases"][0]["folderBundles"].clone()
        };
        let (folder, note) = (json!("folder"), json!("note"));
        let pair = json!([bundle(&[&one, &folder])]);
        assert_eq!(open(json!([]), pair.clone())[0]["id"], "b");
        let three = json!([bundle(&[&one, &folder, &two])]);
        assert_eq!(open(json!([bundle(&[&one, &two])]), three.clone())[0]["id"], "b");
        // One that no longer matches `bundles`, or holds anything else, is left out.
        for (bundles, folder_bundles) in [
            (json!([]), three),
            (json!([bundle(&[&one, &two])]), pair),
            (json!([]), json!([bundle(&[&one, &note])])),
            (json!([]), json!([bundle(&[&one, &two])])),
            (json!([]), json!("nonsense")),
        ] {
            assert_eq!(open(bundles, folder_bundles.clone()), Value::Null, "{folder_bundles}");
        }
    }

    #[test]
    fn a_pinned_website_is_saved_apart_from_the_dock_older_versions_read() {
        let mut board = create_workspace().to_value();
        let card = json!(create_card(&json!({})).unwrap());
        let id = card["id"].clone();
        board["cards"] = json!([card]);
        let note = |id: &str, website: bool| json!({ "id": id, "type": "note", "x": 0, "y": 0, "w": 400, "h": 300, "text": "https://example.com/", "website": website });
        board["items"] = json!([note("site", true), note("note", false)]);
        board["activeCanvas"] = json!("one");
        let open = |dock: Value, website_dock: Value| {
            let mut board = board.clone();
            board["canvases"] = json!([{ "id": "one", "name": "One", "camera": { "x": 0, "y": 0, "z": 1 },
                "cardIds": [id], "itemIds": ["site", "note"], "dock": dock, "websiteDock": website_dock }]);
            validate_workspace(&board).map(|board| json!(board)["canvases"][0].clone())
        };
        let dock = |layout: Value| json!({ "width": 0.4, "layout": layout });
        let both = |other: &str| {
            dock(
                json!({ "orientation": "row", "children": [{ "cardId": id }, { "cardId": other }], "sizes": [0.5, 0.5] }),
            )
        };
        let terminal = dock(json!({ "cardId": id }));
        let canvas = open(terminal.clone(), both("site")).unwrap();
        assert_eq!((&canvas["dock"], &canvas["websiteDock"]), (&terminal, &both("site")));
        let alone = dock(json!({ "cardId": "site" }));
        let canvas = open(Value::Null, alone.clone()).unwrap();
        assert_eq!((canvas.get("dock"), &canvas["websiteDock"]), (None, &alone));
        // One that does not fit is dropped, and the terminals stay pinned.
        for (dock, website_dock) in [
            (terminal.clone(), both("note")),
            (terminal.clone(), both("gone")),
            (terminal.clone(), alone),
            (Value::Null, both("site")),
            (terminal.clone(), terminal.clone()),
            (terminal.clone(), dock(json!({ "cardId": id, "tabs": [id, "site"] }))),
            (terminal.clone(), json!("wrong")),
        ] {
            let canvas = open(dock.clone(), website_dock.clone()).unwrap();
            assert_eq!(canvas.get("websiteDock"), None, "{website_dock}");
            assert_eq!(canvas.get("dock").unwrap_or(&Value::Null), &dock);
        }
        // The plain dock still holds terminals only.
        assert!(open(both("site"), Value::Null).is_err());
    }

    #[test]
    fn editor_and_explorer_cards_can_be_pinned_or_bundled() {
        let mut board = create_workspace().to_value();
        let card = json!(create_card(&json!({})).unwrap());
        let id = card["id"].clone();
        board["cards"] = json!([card]);
        let note = |id: &str, mark: &str| {
            let mut note =
                json!({ "id": id, "type": "note", "x": 0, "y": 0, "w": 400, "h": 300, "text": "C:\\work\\a.txt" });
            note[mark] = json!({});
            note
        };
        board["items"] = json!([note("file", "editor"), note("folder", "explorer")]);
        board["activeCanvas"] = json!("one");
        let open = |extra: Value| {
            let mut canvas = json!({ "id": "one", "name": "One", "camera": { "x": 0, "y": 0, "z": 1 },
                "cardIds": [id], "itemIds": ["file", "folder"] });
            canvas
                .as_object_mut()
                .unwrap()
                .extend(extra.as_object().unwrap().clone());
            let mut board = board.clone();
            board["canvases"] = json!([canvas]);
            json!(validate_workspace(&board).unwrap())["canvases"][0].clone()
        };
        let pair = |a: &str, b: &str| json!({ "orientation": "row", "children": [{ "cardId": a }, { "cardId": b }], "sizes": [0.5, 0.5] });
        let dock = json!({ "width": 0.4, "layout": pair("file", "folder") });
        assert_eq!(open(json!({ "websiteDock": dock }))["websiteDock"], dock);
        let bundles = json!([{ "id": "b", "layout": pair("file", "folder") }]);
        assert_eq!(open(json!({ "folderBundles": bundles }))["folderBundles"], bundles);
        // A pinned card is not bundled as well.
        let canvas = open(json!({ "websiteDock": dock, "folderBundles": bundles }));
        assert_eq!(canvas.get("folderBundles"), None);
    }

    #[test]
    fn long_text_is_saved_in_two_parts_that_older_versions_can_open() {
        let item = |kind: &str, text: &str, more: Value| {
            validate_item(
                &json!({ "id": "long", "type": kind, "x": 1, "y": 2, "w": 600, "h": 800,
                    "text": text, "shape": "rect", "moreText": more }),
                VERSION,
            )
        };
        let start = "a".repeat(limits::TEXT);
        let rest = "b".repeat(limits::LONG_TEXT - limits::TEXT);
        for kind in ["note", "text"] {
            let long = item(kind, &start, json!(rest)).unwrap();
            let saved = json!(long);
            assert_eq!((&saved["text"], &saved["moreText"]), (&json!(start), &json!(rest)));
            assert_eq!(validate_item(&saved, VERSION).unwrap(), long);
            // Absent, null, and empty all mean the text fits in one part.
            for more in [Value::Null, json!("")] {
                assert!(json!(item(kind, "short", more).unwrap()).get("moreText").is_none());
            }
            // Lines and indentation survive, and line endings are normalized as in `text`.
            let lines = item(kind, &start, json!("\r\n    code\r\tend")).unwrap();
            assert_eq!(lines.more_text.as_deref(), Some("\n    code\n\tend"));
            for more in [json!(format!("{rest}b")), json!("\u{7}"), json!(1)] {
                assert_eq!(
                    item(kind, &start, more).unwrap_err().to_string(),
                    format!("Invalid {kind} text.")
                );
            }
        }
        assert!(
            json!(item("shape", &start, json!("more")).unwrap())
                .get("moreText")
                .is_none()
        );
    }

    #[test]
    fn website_cards_are_notes_that_older_versions_can_open() {
        let item = |kind: &str, text: &str, website: Value| {
            let raw = json!({ "id": "site", "type": kind, "x": 1, "y": 2, "w": 720, "h": 520,
                "text": text, "shape": "rect", "website": website });
            validate_item(&raw, VERSION).unwrap()
        };
        let site = item("note", "https://example.com/docs?q=1#top", json!(true));
        assert!(site.website);
        assert_eq!(
            json!(site),
            json!({ "id": "site", "type": "note", "x": 1, "y": 2, "w": 720, "h": 520,
                "text": "https://example.com/docs?q=1#top", "website": true })
        );
        assert_eq!(validate_item(&json!(site), VERSION).unwrap(), site);
        // Anything else is an ordinary item, never a reason to reject the workspace.
        for (kind, text, website) in [
            ("note", "https://example.com/", json!(false)),
            ("note", "https://example.com/", json!("true")),
            ("note", "file:///C:/Windows", json!(true)),
            ("note", "javascript:alert(1)", json!(true)),
            ("note", "https://user:secret@example.com/", json!(true)),
            ("note", "shopping list", json!(true)),
            ("text", "https://example.com/", json!(true)),
            ("shape", "https://example.com/", json!(true)),
        ] {
            let other = item(kind, text, website);
            assert!(!other.website, "{kind} {text}");
            assert!(json!(other).get("website").is_none());
            assert_eq!(json!(other)["text"], text);
        }
    }

    #[test]
    fn editor_cards_are_notes_that_older_versions_can_open() {
        let item = |kind: &str, text: &str, editor: Value, more: Value| {
            let raw = json!({ "id": "file", "type": kind, "x": 1, "y": 2, "w": 720, "h": 520,
                "text": text, "shape": "rect", "editor": editor, "moreText": more });
            validate_item(&raw, VERSION).unwrap()
        };
        let path = r"C:\code\ไฟล์ one.rs";
        let view = json!({ "top": 3, "line": 12, "column": 4 });
        let card = item("note", path, view.clone(), Value::Null);
        // The path is the note's text, which is what versions without editor cards show.
        assert_eq!(
            json!(card),
            json!({ "id": "file", "type": "note", "x": 1, "y": 2, "w": 720, "h": 520, "text": path, "editor": view })
        );
        assert_eq!(validate_item(&json!(card), VERSION).unwrap(), card);
        // A position that makes no sense is left out, and the card stays an editor.
        for editor in [
            json!({}),
            json!({ "top": -1, "line": 1.5, "column": "x", "text": "secret" }),
        ] {
            assert_eq!(json!(item("note", path, editor, Value::Null))["editor"], json!({}));
        }
        // Anything else stays what it is, without an error.
        for (kind, text, editor, more) in [
            ("note", "notes.txt", json!({}), Value::Null),
            ("note", "https://example.com/", json!({}), Value::Null),
            ("note", path, json!(true), Value::Null),
            ("note", path, Value::Null, Value::Null),
            ("note", path, json!({}), json!("more")),
            ("text", path, json!({}), Value::Null),
            ("shape", path, json!({}), Value::Null),
        ] {
            assert_eq!(item(kind, text, editor, more).editor, None, "{kind} {text}");
        }
    }

    #[test]
    fn website_tabs_are_saved_only_when_they_fit_their_card() {
        let url = "https://example.com/";
        let item = |tabs: Value, tab: Value, side: Value| {
            let raw = json!({ "id": "site", "type": "note", "x": 1, "y": 2, "w": 720, "h": 520,
                "text": url, "website": true, "tabs": tabs, "tab": tab, "tabSide": side });
            (json!(validate_item(&raw, VERSION).unwrap()), raw)
        };
        let two = json!([{ "id": 0, "url": "https://other.example/" }, { "id": 3, "url": url }]);
        let (saved, raw) = item(two.clone(), json!(3), json!("left"));
        assert_eq!(saved, raw);
        let (saved, _) = item(two.clone(), json!(3), json!("elsewhere"));
        assert_eq!((&saved["tabs"], saved.get("tabSide")), (&two, None));
        // Anything else leaves a card with its one address.
        let many: Vec<Value> = (0..=crate::websites::TAB_LIMIT)
            .map(|id| json!({ "id": id, "url": url }))
            .collect();
        for (tabs, tab) in [
            (two.clone(), json!(0)),
            (two.clone(), json!(9)),
            (two.clone(), json!("3")),
            (json!([]), json!(0)),
            (json!("tabs"), json!(0)),
            (json!([{ "id": 0, "url": url }, { "id": 0, "url": url }]), json!(0)),
            (
                json!([{ "id": 0, "url": url }, { "id": 1, "url": "file:///C:/" }]),
                json!(0),
            ),
            (json!([{ "id": -1, "url": url }]), json!(-1)),
            (json!(many), json!(0)),
        ] {
            let (saved, _) = item(tabs.clone(), tab, Value::Null);
            assert_eq!(saved["website"], true);
            assert_eq!((saved.get("tabs"), saved.get("tab")), (None, None), "{tabs}");
        }
    }

    #[test]
    fn files_keep_the_field_order_and_put_embedded_images_last() {
        let mut assets = Map::new();
        assets.insert("a".into(), Value::from("data:"));
        let text = create_workspace().to_file_string(Some(&assets));
        let keys: Vec<String> = serde_json::from_str::<Map<String, Value>>(&text)
            .unwrap()
            .keys()
            .cloned()
            .collect();
        assert_eq!(keys, ["version", "name", "camera", "cards", "items", "assets"]);
        assert!(text.contains("\n  \"camera\": {\n    \"x\": 48,"));
    }
}
