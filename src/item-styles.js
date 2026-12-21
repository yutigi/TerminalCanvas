/* Item style palettes, terminal theme IDs, the group nesting limit, and terminal text sizes, shared by the
   renderer and the desktop host's workspace validation so the two can never disagree. An absent
   `color` or `fontSize` is the default. A terminal card's `fontSize` is in whole CSS pixels. */
(function (root) {
    'use strict';
    const styles = Object.freeze({
        COLORS: Object.freeze(['red', 'orange', 'yellow', 'green', 'blue', 'purple', 'gray']),
        FONT_SIZES: Object.freeze(['small', 'large', 'huge']),
        COLORED_TYPES: Object.freeze(['text', 'note', 'shape', 'frame', 'line', 'terminal']),
        TERMINAL_THEMES: Object.freeze(['current', 'midnight', 'paper', 'ocean', 'forest', 'ember', 'plum', 'graphite', 'sand', 'mist',
            'dracula', 'dracula-official', 'one-dark', 'one-light', 'monokai', 'monokai-pro', 'solarized-dark', 'solarized-light', 'nord', 'gruvbox-dark',
            'gruvbox-light', 'tokyo-night', 'tokyo-night-storm', 'tokyo-night-moon', 'catppuccin-mocha', 'catppuccin-macchiato', 'catppuccin-frappe', 'catppuccin-latte', 'github-dark', 'github-dark-dimmed',
            'github-light', 'rose-pine', 'rose-pine-moon', 'rose-pine-dawn', 'ayu-dark', 'ayu-mirage', 'everforest-dark', 'kanagawa-wave', 'night-owl', 'material-darker',
            'dark-plus', 'cobalt2', 'tomorrow-night', 'tomorrow', 'oceanic-next', 'nightfox', 'iceberg-dark', 'shades-of-purple', 'poimandres', 'horizon', 'snazzy', 'custom']),
        // `custom` uses the workspace's own `customTheme`, which names each of these colors as #rrggbb.
        CUSTOM_THEME_KEYS: Object.freeze(['background', 'foreground', 'cursor', 'selectionBackground', 'accent',
            'black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white',
            'brightBlack', 'brightRed', 'brightGreen', 'brightYellow', 'brightBlue', 'brightMagenta', 'brightCyan', 'brightWhite']),
        TEXT_TYPES: Object.freeze(['text', 'note', 'shape']),
        GROUP_DEPTH: 8,
        TERMINAL_FONT_SIZE: Object.freeze({ MIN: 8, DEFAULT: 12, MAX: 32 })
    });
    if (typeof module !== 'undefined' && module.exports) module.exports = styles;
    else root.TerminalCanvasItemStyles = styles;
})(typeof window === 'undefined' ? globalThis : window);
