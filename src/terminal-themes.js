/* Complete xterm palettes. Current preserves the original theme, including its subdued black.
   Theme IDs are shared with host validation through item-styles.js and its Rust parity test. */
(function (root) {
    'use strict';
    const themes = Object.freeze({
        current: Object.freeze({
            background: '#15191f', foreground: '#c8d1dc', cursor: '#c8ecb5', selectionBackground: '#52694e80',
            black: '#29313d', red: '#e59a91', green: '#b5d69a', yellow: '#dfc68c', blue: '#94b5e8', magenta: '#baa0da', cyan: '#91cbc7', white: '#d5dce5',
            brightBlack: '#667486', brightRed: '#f0b2a9', brightGreen: '#c8ecb5', brightYellow: '#f1dbab', brightBlue: '#b2cdff', brightMagenta: '#d8bcf6', brightCyan: '#b1e4df', brightWhite: '#f0f4fa'
        }),
        midnight: Object.freeze({
            background: '#101827', foreground: '#dae4f2', cursor: '#b7d5ff', cursorAccent: '#101827', selectionBackground: '#334d73', selectionForeground: '#ffffff',
            black: '#7c899e', red: '#ff9eaa', green: '#9ddbb1', yellow: '#efcf90', blue: '#9fc5ff', magenta: '#d4b3ff', cyan: '#8fd9e5', white: '#d6dfec',
            brightBlack: '#94a3b8', brightRed: '#ffb9c2', brightGreen: '#b8ebc7', brightYellow: '#ffe2a7', brightBlue: '#bdd8ff', brightMagenta: '#e6ceff', brightCyan: '#b3edf5', brightWhite: '#f4f7ff'
        }),
        paper: Object.freeze({
            background: '#faf7f0', foreground: '#252c36', cursor: '#174b83', cursorAccent: '#faf7f0', selectionBackground: '#c6d9ee', selectionForeground: '#252c36',
            black: '#27313e', red: '#a02e39', green: '#286139', yellow: '#725311', blue: '#245791', magenta: '#78418d', cyan: '#21616b', white: '#525c69',
            brightBlack: '#5a626e', brightRed: '#ad3241', brightGreen: '#316c40', brightYellow: '#795818', brightBlue: '#2b60a0', brightMagenta: '#874a9b', brightCyan: '#286b75', brightWhite: '#495464'
        }),
        ocean: Object.freeze({
            background: '#0d1e24', foreground: '#d3e6ea', cursor: '#7fe0d6', cursorAccent: '#0d1e24', selectionBackground: '#2a5360', selectionForeground: '#ffffff',
            black: '#7b939a', red: '#f29a8f', green: '#8fd8a8', yellow: '#e8d08a', blue: '#8ec4f0', magenta: '#d1a9e8', cyan: '#7fd9d6', white: '#cfdfe3',
            brightBlack: '#98aeb4', brightRed: '#ffb4aa', brightGreen: '#aeeac2', brightYellow: '#f6e2a8', brightBlue: '#b0d8ff', brightMagenta: '#e3c5f5', brightCyan: '#a6ece8', brightWhite: '#f2fafb'
        }),
        forest: Object.freeze({
            background: '#111c15', foreground: '#d6e3d4', cursor: '#a9dc8f', cursorAccent: '#111c15', selectionBackground: '#34513d', selectionForeground: '#ffffff',
            black: '#7f9584', red: '#f0a08f', green: '#9fd88a', yellow: '#e3cf86', blue: '#94bfe0', magenta: '#cfaad8', cyan: '#8fd3bf', white: '#ccdacb',
            brightBlack: '#9aae9e', brightRed: '#ffb8a9', brightGreen: '#bcecaa', brightYellow: '#f2e2a5', brightBlue: '#b3d5f0', brightMagenta: '#e1c5e8', brightCyan: '#addfd2', brightWhite: '#f1f7ef'
        }),
        ember: Object.freeze({
            background: '#1d1512', foreground: '#ecdcd0', cursor: '#f5b27a', cursorAccent: '#1d1512', selectionBackground: '#5a3a2c', selectionForeground: '#ffffff',
            black: '#9a8579', red: '#f39a86', green: '#b8d58e', yellow: '#f0c77e', blue: '#9dbbe6', magenta: '#dfa6c6', cyan: '#93d0c4', white: '#e1d1c5',
            brightBlack: '#b3a093', brightRed: '#ffb3a1', brightGreen: '#cfe6a9', brightYellow: '#ffd99c', brightBlue: '#bdd3f6', brightMagenta: '#efc1da', brightCyan: '#b1e3d8', brightWhite: '#fbf2ea'
        }),
        plum: Object.freeze({
            background: '#1b1424', foreground: '#e5dcef', cursor: '#d7b4ff', cursorAccent: '#1b1424', selectionBackground: '#4a3963', selectionForeground: '#ffffff',
            black: '#918aa0', red: '#f6a0b0', green: '#a8daa8', yellow: '#ecd08f', blue: '#a5bdf5', magenta: '#dfaef2', cyan: '#96d6df', white: '#d9d0e4',
            brightBlack: '#aaa2b9', brightRed: '#ffbac7', brightGreen: '#c2ecc1', brightYellow: '#f8e1aa', brightBlue: '#c2d3ff', brightMagenta: '#edc8fb', brightCyan: '#b6e9ef', brightWhite: '#f7f2fc'
        }),
        graphite: Object.freeze({
            background: '#000000', foreground: '#f2f2f2', cursor: '#ffd166', cursorAccent: '#000000', selectionBackground: '#3a3f47', selectionForeground: '#ffffff',
            black: '#8c8c8c', red: '#ff8477', green: '#83e08b', yellow: '#f0cb62', blue: '#82c2ff', magenta: '#d4adff', cyan: '#7fe0e6', white: '#d9d9d9',
            brightBlack: '#a8a8a8', brightRed: '#ffa69b', brightGreen: '#a9efae', brightYellow: '#ffdf8e', brightBlue: '#aad7ff', brightMagenta: '#e4c8ff', brightCyan: '#a8eef2', brightWhite: '#ffffff'
        }),
        sand: Object.freeze({
            background: '#f4ecdc', foreground: '#2f2a22', cursor: '#8a4b12', cursorAccent: '#f4ecdc', selectionBackground: '#e0cfae', selectionForeground: '#2f2a22',
            black: '#2f2a22', red: '#9b2f25', green: '#3f6324', yellow: '#6e5310', blue: '#2c5687', magenta: '#7f3f7a', cyan: '#24636a', white: '#5b544a',
            brightBlack: '#5f574c', brightRed: '#a8382c', brightGreen: '#48702a', brightYellow: '#78591a', brightBlue: '#33609a', brightMagenta: '#8c4886', brightCyan: '#2a6e75', brightWhite: '#4e473d'
        }),
        mist: Object.freeze({
            background: '#eef2f6', foreground: '#1f2933', cursor: '#1d5fa8', cursorAccent: '#eef2f6', selectionBackground: '#c8d8ea', selectionForeground: '#1f2933',
            black: '#27313d', red: '#a3303d', green: '#2a6339', yellow: '#6d5410', blue: '#22599a', magenta: '#76428f', cyan: '#1f6370', white: '#545e6b',
            brightBlack: '#59626f', brightRed: '#b0364a', brightGreen: '#2f6e40', brightYellow: '#785c16', brightBlue: '#2a64aa', brightMagenta: '#84499c', brightCyan: '#256e7c', brightWhite: '#4a5563'
        }),
        // Ports of popular editor and terminal themes, with their published palettes unchanged.
        // `accent` colors the app around the canvas; it is not part of the xterm palette.
        dracula: Object.freeze({
            background: '#282a36', foreground: '#f8f8f2', cursor: '#f8f8f2', cursorAccent: '#282a36', selectionBackground: '#44475a', accent: '#bd93f9',
            black: '#21222c', red: '#ff5555', green: '#50fa7b', yellow: '#f1fa8c', blue: '#bd93f9', magenta: '#ff79c6', cyan: '#8be9fd', white: '#f8f8f2',
            brightBlack: '#6272a4', brightRed: '#ff6e6e', brightGreen: '#69ff94', brightYellow: '#ffffa5', brightBlue: '#d6acff', brightMagenta: '#ff92df', brightCyan: '#a4ffff', brightWhite: '#ffffff'
        }),
        'one-dark': Object.freeze({
            background: '#282c34', foreground: '#abb2bf', cursor: '#528bff', cursorAccent: '#282c34', selectionBackground: '#3e4451', accent: '#61afef',
            black: '#282c34', red: '#e06c75', green: '#98c379', yellow: '#e5c07b', blue: '#61afef', magenta: '#c678dd', cyan: '#56b6c2', white: '#abb2bf',
            brightBlack: '#5c6370', brightRed: '#e06c75', brightGreen: '#98c379', brightYellow: '#e5c07b', brightBlue: '#61afef', brightMagenta: '#c678dd', brightCyan: '#56b6c2', brightWhite: '#ffffff'
        }),
        monokai: Object.freeze({
            background: '#272822', foreground: '#f8f8f2', cursor: '#f8f8f0', cursorAccent: '#272822', selectionBackground: '#49483e', accent: '#a6e22e',
            black: '#272822', red: '#f92672', green: '#a6e22e', yellow: '#f4bf75', blue: '#66d9ef', magenta: '#ae81ff', cyan: '#a1efe4', white: '#f8f8f2',
            brightBlack: '#75715e', brightRed: '#f92672', brightGreen: '#a6e22e', brightYellow: '#f4bf75', brightBlue: '#66d9ef', brightMagenta: '#ae81ff', brightCyan: '#a1efe4', brightWhite: '#f9f8f5'
        }),
        'solarized-dark': Object.freeze({
            background: '#002b36', foreground: '#839496', cursor: '#93a1a1', cursorAccent: '#002b36', selectionBackground: '#073642', accent: '#2aa198',
            black: '#073642', red: '#dc322f', green: '#859900', yellow: '#b58900', blue: '#268bd2', magenta: '#d33682', cyan: '#2aa198', white: '#eee8d5',
            brightBlack: '#002b36', brightRed: '#cb4b16', brightGreen: '#586e75', brightYellow: '#657b83', brightBlue: '#839496', brightMagenta: '#6c71c4', brightCyan: '#93a1a1', brightWhite: '#fdf6e3'
        }),
        'solarized-light': Object.freeze({
            background: '#fdf6e3', foreground: '#657b83', cursor: '#586e75', cursorAccent: '#fdf6e3', selectionBackground: '#eee8d5', accent: '#586e75',
            black: '#073642', red: '#dc322f', green: '#859900', yellow: '#b58900', blue: '#268bd2', magenta: '#d33682', cyan: '#2aa198', white: '#eee8d5',
            brightBlack: '#002b36', brightRed: '#cb4b16', brightGreen: '#586e75', brightYellow: '#657b83', brightBlue: '#839496', brightMagenta: '#6c71c4', brightCyan: '#93a1a1', brightWhite: '#fdf6e3'
        }),
        nord: Object.freeze({
            background: '#2e3440', foreground: '#d8dee9', cursor: '#d8dee9', cursorAccent: '#2e3440', selectionBackground: '#434c5e', accent: '#88c0d0',
            black: '#3b4252', red: '#bf616a', green: '#a3be8c', yellow: '#ebcb8b', blue: '#81a1c1', magenta: '#b48ead', cyan: '#88c0d0', white: '#e5e9f0',
            brightBlack: '#4c566a', brightRed: '#bf616a', brightGreen: '#a3be8c', brightYellow: '#ebcb8b', brightBlue: '#81a1c1', brightMagenta: '#b48ead', brightCyan: '#8fbcbb', brightWhite: '#eceff4'
        }),
        'gruvbox-dark': Object.freeze({
            background: '#282828', foreground: '#ebdbb2', cursor: '#ebdbb2', cursorAccent: '#282828', selectionBackground: '#504945', accent: '#fabd2f',
            black: '#282828', red: '#cc241d', green: '#98971a', yellow: '#d79921', blue: '#458588', magenta: '#b16286', cyan: '#689d6a', white: '#a89984',
            brightBlack: '#928374', brightRed: '#fb4934', brightGreen: '#b8bb26', brightYellow: '#fabd2f', brightBlue: '#83a598', brightMagenta: '#d3869b', brightCyan: '#8ec07c', brightWhite: '#ebdbb2'
        }),
        'tokyo-night': Object.freeze({
            background: '#1a1b26', foreground: '#c0caf5', cursor: '#c0caf5', cursorAccent: '#1a1b26', selectionBackground: '#33467c', accent: '#7aa2f7',
            black: '#15161e', red: '#f7768e', green: '#9ece6a', yellow: '#e0af68', blue: '#7aa2f7', magenta: '#bb9af7', cyan: '#7dcfff', white: '#a9b1d6',
            brightBlack: '#414868', brightRed: '#f7768e', brightGreen: '#9ece6a', brightYellow: '#e0af68', brightBlue: '#7aa2f7', brightMagenta: '#bb9af7', brightCyan: '#7dcfff', brightWhite: '#c0caf5'
        }),
        'catppuccin-mocha': Object.freeze({
            background: '#1e1e2e', foreground: '#cdd6f4', cursor: '#f5e0dc', cursorAccent: '#1e1e2e', selectionBackground: '#585b70', accent: '#cba6f7',
            black: '#45475a', red: '#f38ba8', green: '#a6e3a1', yellow: '#f9e2af', blue: '#89b4fa', magenta: '#f5c2e7', cyan: '#94e2d5', white: '#bac2de',
            brightBlack: '#585b70', brightRed: '#f38ba8', brightGreen: '#a6e3a1', brightYellow: '#f9e2af', brightBlue: '#89b4fa', brightMagenta: '#f5c2e7', brightCyan: '#94e2d5', brightWhite: '#a6adc8'
        }),
        'github-dark': Object.freeze({
            background: '#0d1117', foreground: '#e6edf3', cursor: '#2f81f7', cursorAccent: '#0d1117', selectionBackground: '#264f78', accent: '#2f81f7',
            black: '#484f58', red: '#ff7b72', green: '#3fb950', yellow: '#d29922', blue: '#58a6ff', magenta: '#bc8cff', cyan: '#39c5cf', white: '#b1bac4',
            brightBlack: '#6e7681', brightRed: '#ffa198', brightGreen: '#56d364', brightYellow: '#e3b341', brightBlue: '#79c0ff', brightMagenta: '#d2a8ff', brightCyan: '#56d4dd', brightWhite: '#ffffff'
        })
    });
    if (typeof module !== 'undefined' && module.exports) module.exports = themes;
    else root.TerminalCanvasThemes = themes;
})(typeof window === 'undefined' ? globalThis : window);
