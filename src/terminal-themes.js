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
        // Dracula as its official Visual Studio Code theme shows it: the same terminal palette, with the theme's
        // own interface colors (BG #282A36, BGDark #21222C, BGDarker #191A21, BGLight #343746,
        // BGLighter #424450, Selection #44475A, Comment #6272A4, Pink #FF79C6) instead of mixed ones.
        'dracula-official': Object.freeze({
            background: '#282a36', foreground: '#f8f8f2', cursor: '#f8f8f2', cursorAccent: '#282a36', selectionBackground: '#44475a', accent: '#ff79c6',
            black: '#21222c', red: '#ff5555', green: '#50fa7b', yellow: '#f1fa8c', blue: '#bd93f9', magenta: '#ff79c6', cyan: '#8be9fd', white: '#f8f8f2',
            brightBlack: '#6272a4', brightRed: '#ff6e6e', brightGreen: '#69ff94', brightYellow: '#ffffa5', brightBlue: '#d6acff', brightMagenta: '#ff92df', brightCyan: '#a4ffff', brightWhite: '#ffffff',
            ui: Object.freeze({
                app: Object.freeze({ panel: '#21222c', bar: '#191a21', raised: '#21222c', hover: '#343746', border: '#424450', line: '#191a21',
                    canvas: '#282a36', active: '#44475a', 'active-line': '#6272a4', button: '#44475a', 'button-fg': '#f8f8f2' }),
                card: Object.freeze({ header: '#191a21', strip: '#21222c', line: '#44475a', hover: '#343746' })
            })
        }),
        'one-dark': Object.freeze({
            background: '#282c34', foreground: '#abb2bf', cursor: '#528bff', cursorAccent: '#282c34', selectionBackground: '#3e4451', accent: '#61afef',
            black: '#282c34', red: '#e06c75', green: '#98c379', yellow: '#e5c07b', blue: '#61afef', magenta: '#c678dd', cyan: '#56b6c2', white: '#abb2bf',
            brightBlack: '#5c6370', brightRed: '#e06c75', brightGreen: '#98c379', brightYellow: '#e5c07b', brightBlue: '#61afef', brightMagenta: '#c678dd', brightCyan: '#56b6c2', brightWhite: '#ffffff'
        }),
        'one-light': Object.freeze({
            background: '#fafafa', foreground: '#383a42', cursor: '#526fff', cursorAccent: '#fafafa', selectionBackground: '#d0dffc', accent: '#2f5af3',
            black: '#000000', red: '#de3e35', green: '#3f953a', yellow: '#d2b67c', blue: '#2f5af3', magenta: '#950095', cyan: '#0184bc', white: '#bbbbbb',
            brightBlack: '#000000', brightRed: '#de3e35', brightGreen: '#3f953a', brightYellow: '#d2b67c', brightBlue: '#2f5af3', brightMagenta: '#a00095', brightCyan: '#0184bc', brightWhite: '#ffffff'
        }),
        monokai: Object.freeze({
            background: '#272822', foreground: '#f8f8f2', cursor: '#f8f8f0', cursorAccent: '#272822', selectionBackground: '#49483e', accent: '#a6e22e',
            black: '#272822', red: '#f92672', green: '#a6e22e', yellow: '#f4bf75', blue: '#66d9ef', magenta: '#ae81ff', cyan: '#a1efe4', white: '#f8f8f2',
            brightBlack: '#75715e', brightRed: '#f92672', brightGreen: '#a6e22e', brightYellow: '#f4bf75', brightBlue: '#66d9ef', brightMagenta: '#ae81ff', brightCyan: '#a1efe4', brightWhite: '#f9f8f5'
        }),
        'monokai-pro': Object.freeze({
            background: '#2d2a2e', foreground: '#fcfcfa', cursor: '#c1c0c0', cursorAccent: '#2d2a2e', selectionBackground: '#5b595c', accent: '#ffd866',
            black: '#2d2a2e', red: '#ff6188', green: '#a9dc76', yellow: '#ffd866', blue: '#fc9867', magenta: '#ab9df2', cyan: '#78dce8', white: '#fcfcfa',
            brightBlack: '#727072', brightRed: '#ff6188', brightGreen: '#a9dc76', brightYellow: '#ffd866', brightBlue: '#fc9867', brightMagenta: '#ab9df2', brightCyan: '#78dce8', brightWhite: '#fcfcfa'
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
        'gruvbox-light': Object.freeze({
            background: '#fbf1c7', foreground: '#3c3836', cursor: '#3c3836', cursorAccent: '#fbf1c7', selectionBackground: '#3c3836', selectionForeground: '#fbf1c7', accent: '#076678',
            black: '#fbf1c7', red: '#cc241d', green: '#98971a', yellow: '#d79921', blue: '#458588', magenta: '#b16286', cyan: '#689d6a', white: '#7c6f64',
            brightBlack: '#928374', brightRed: '#9d0006', brightGreen: '#79740e', brightYellow: '#b57614', brightBlue: '#076678', brightMagenta: '#8f3f71', brightCyan: '#427b58', brightWhite: '#3c3836'
        }),
        'tokyo-night': Object.freeze({
            background: '#1a1b26', foreground: '#c0caf5', cursor: '#c0caf5', cursorAccent: '#1a1b26', selectionBackground: '#33467c', accent: '#7aa2f7',
            black: '#15161e', red: '#f7768e', green: '#9ece6a', yellow: '#e0af68', blue: '#7aa2f7', magenta: '#bb9af7', cyan: '#7dcfff', white: '#a9b1d6',
            brightBlack: '#414868', brightRed: '#f7768e', brightGreen: '#9ece6a', brightYellow: '#e0af68', brightBlue: '#7aa2f7', brightMagenta: '#bb9af7', brightCyan: '#7dcfff', brightWhite: '#c0caf5'
        }),
        'tokyo-night-storm': Object.freeze({
            background: '#24283b', foreground: '#c0caf5', cursor: '#c0caf5', cursorAccent: '#24283b', selectionBackground: '#364a82', accent: '#7aa2f7',
            black: '#1d202f', red: '#f7768e', green: '#9ece6a', yellow: '#e0af68', blue: '#7aa2f7', magenta: '#bb9af7', cyan: '#7dcfff', white: '#a9b1d6',
            brightBlack: '#4e5575', brightRed: '#ff899d', brightGreen: '#9fe044', brightYellow: '#faba4a', brightBlue: '#8db0ff', brightMagenta: '#c7a9ff', brightCyan: '#a4daff', brightWhite: '#c0caf5'
        }),
        'tokyo-night-moon': Object.freeze({
            background: '#222436', foreground: '#c8d3f5', cursor: '#c8d3f5', cursorAccent: '#222436', selectionBackground: '#2d3f76', accent: '#82aaff',
            black: '#1b1d2b', red: '#ff757f', green: '#c3e88d', yellow: '#ffc777', blue: '#82aaff', magenta: '#c099ff', cyan: '#86e1fc', white: '#828bb8',
            brightBlack: '#444a73', brightRed: '#ff8d94', brightGreen: '#c7fb6d', brightYellow: '#ffd8ab', brightBlue: '#9ab8ff', brightMagenta: '#caabff', brightCyan: '#b2ebff', brightWhite: '#c8d3f5'
        }),
        'catppuccin-mocha': Object.freeze({
            background: '#1e1e2e', foreground: '#cdd6f4', cursor: '#f5e0dc', cursorAccent: '#1e1e2e', selectionBackground: '#585b70', accent: '#cba6f7',
            black: '#45475a', red: '#f38ba8', green: '#a6e3a1', yellow: '#f9e2af', blue: '#89b4fa', magenta: '#f5c2e7', cyan: '#94e2d5', white: '#bac2de',
            brightBlack: '#585b70', brightRed: '#f38ba8', brightGreen: '#a6e3a1', brightYellow: '#f9e2af', brightBlue: '#89b4fa', brightMagenta: '#f5c2e7', brightCyan: '#94e2d5', brightWhite: '#a6adc8'
        }),
        'catppuccin-macchiato': Object.freeze({
            background: '#24273a', foreground: '#cad3f5', cursor: '#f4dbd6', cursorAccent: '#24273a', selectionBackground: '#5b6078', accent: '#c6a0f6',
            black: '#494d64', red: '#ed8796', green: '#a6da95', yellow: '#eed49f', blue: '#8aadf4', magenta: '#f5bde6', cyan: '#8bd5ca', white: '#b8c0e0',
            brightBlack: '#5b6078', brightRed: '#f2a7b2', brightGreen: '#bde3b0', brightYellow: '#f4e3c1', brightBlue: '#adc5f7', brightMagenta: '#f493da', brightCyan: '#a5ded6', brightWhite: '#a5adcb'
        }),
        'catppuccin-frappe': Object.freeze({
            background: '#303446', foreground: '#c6d0f5', cursor: '#f2d5cf', cursorAccent: '#303446', selectionBackground: '#626880', accent: '#ca9ee6',
            black: '#51576d', red: '#e78284', green: '#a6d189', yellow: '#e5c890', blue: '#8caaee', magenta: '#f4b8e4', cyan: '#81c8be', white: '#b5bfe2',
            brightBlack: '#626880', brightRed: '#eda0a2', brightGreen: '#b9dba2', brightYellow: '#ecd7ae', brightBlue: '#adc2f3', brightMagenta: '#f38ed8', brightCyan: '#98d2ca', brightWhite: '#a5adce'
        }),
        'catppuccin-latte': Object.freeze({
            background: '#eff1f5', foreground: '#4c4f69', cursor: '#dc8a78', cursorAccent: '#eff1f5', selectionBackground: '#acb0be', accent: '#8839ef',
            black: '#bcc0cc', red: '#d20f39', green: '#40a02b', yellow: '#df8e1d', blue: '#1e66f5', magenta: '#ea76cb', cyan: '#179299', white: '#5c5f77',
            brightBlack: '#acb0be', brightRed: '#e7103f', brightGreen: '#46b02f', brightYellow: '#e49931', brightBlue: '#3878f6', brightMagenta: '#ef95d7', brightCyan: '#19a1a8', brightWhite: '#6c6f85'
        }),
        'github-dark': Object.freeze({
            background: '#0d1117', foreground: '#e6edf3', cursor: '#2f81f7', cursorAccent: '#0d1117', selectionBackground: '#264f78', accent: '#2f81f7',
            black: '#484f58', red: '#ff7b72', green: '#3fb950', yellow: '#d29922', blue: '#58a6ff', magenta: '#bc8cff', cyan: '#39c5cf', white: '#b1bac4',
            brightBlack: '#6e7681', brightRed: '#ffa198', brightGreen: '#56d364', brightYellow: '#e3b341', brightBlue: '#79c0ff', brightMagenta: '#d2a8ff', brightCyan: '#56d4dd', brightWhite: '#ffffff'
        }),
        'github-dark-dimmed': Object.freeze({
            background: '#212830', foreground: '#d1d7e0', cursor: '#539bf5', cursorAccent: '#212830', selectionBackground: '#d1d7e0', selectionForeground: '#212830', accent: '#539bf5',
            black: '#2f3742', red: '#f47067', green: '#57ab5a', yellow: '#c69026', blue: '#539bf5', magenta: '#b083f0', cyan: '#39c5cf', white: '#f0f6fc',
            brightBlack: '#656c76', brightRed: '#ff938a', brightGreen: '#6bc46d', brightYellow: '#daaa3f', brightBlue: '#6cb6ff', brightMagenta: '#dcbdfb', brightCyan: '#56d4dd', brightWhite: '#cdd9e5'
        }),
        'github-light': Object.freeze({
            background: '#ffffff', foreground: '#1f2328', cursor: '#0969da', cursorAccent: '#ffffff', selectionBackground: '#1f2328', selectionForeground: '#ffffff', accent: '#0969da',
            black: '#1f2328', red: '#cf222e', green: '#116329', yellow: '#4d2d00', blue: '#0969da', magenta: '#8250df', cyan: '#1b7c83', white: '#59636e',
            brightBlack: '#393f46', brightRed: '#a40e26', brightGreen: '#1a7f37', brightYellow: '#633c01', brightBlue: '#218bff', brightMagenta: '#a475f9', brightCyan: '#3192aa', brightWhite: '#818b98'
        }),
        'rose-pine': Object.freeze({
            background: '#191724', foreground: '#e0def4', cursor: '#e0def4', cursorAccent: '#191724', selectionBackground: '#403d52', accent: '#c4a7e7',
            black: '#26233a', red: '#eb6f92', green: '#31748f', yellow: '#f6c177', blue: '#9ccfd8', magenta: '#c4a7e7', cyan: '#ebbcba', white: '#e0def4',
            brightBlack: '#6e6a86', brightRed: '#eb6f92', brightGreen: '#31748f', brightYellow: '#f6c177', brightBlue: '#9ccfd8', brightMagenta: '#c4a7e7', brightCyan: '#ebbcba', brightWhite: '#e0def4'
        }),
        'rose-pine-moon': Object.freeze({
            background: '#232136', foreground: '#e0def4', cursor: '#e0def4', cursorAccent: '#232136', selectionBackground: '#44415a', accent: '#c4a7e7',
            black: '#393552', red: '#eb6f92', green: '#3e8fb0', yellow: '#f6c177', blue: '#9ccfd8', magenta: '#c4a7e7', cyan: '#ea9a97', white: '#e0def4',
            brightBlack: '#6e6a86', brightRed: '#eb6f92', brightGreen: '#3e8fb0', brightYellow: '#f6c177', brightBlue: '#9ccfd8', brightMagenta: '#c4a7e7', brightCyan: '#ea9a97', brightWhite: '#e0def4'
        }),
        'rose-pine-dawn': Object.freeze({
            background: '#faf4ed', foreground: '#575279', cursor: '#575279', cursorAccent: '#faf4ed', selectionBackground: '#dfdad9', accent: '#286983',
            black: '#f2e9e1', red: '#b4637a', green: '#286983', yellow: '#ea9d34', blue: '#56949f', magenta: '#907aa9', cyan: '#d7827e', white: '#575279',
            brightBlack: '#9893a5', brightRed: '#b4637a', brightGreen: '#286983', brightYellow: '#ea9d34', brightBlue: '#56949f', brightMagenta: '#907aa9', brightCyan: '#d7827e', brightWhite: '#575279'
        }),
        'ayu-dark': Object.freeze({
            background: '#0b0e14', foreground: '#bfbdb6', cursor: '#e6b450', cursorAccent: '#0b0e14', selectionBackground: '#409fff', selectionForeground: '#0b0e14', accent: '#e6b450',
            black: '#11151c', red: '#ea6c73', green: '#7fd962', yellow: '#f9af4f', blue: '#53bdfa', magenta: '#cda1fa', cyan: '#90e1c6', white: '#c7c7c7',
            brightBlack: '#686868', brightRed: '#f07178', brightGreen: '#aad94c', brightYellow: '#ffb454', brightBlue: '#59c2ff', brightMagenta: '#d2a6ff', brightCyan: '#95e6cb', brightWhite: '#ffffff'
        }),
        'ayu-mirage': Object.freeze({
            background: '#1f2430', foreground: '#cccac2', cursor: '#ffcc66', cursorAccent: '#1f2430', selectionBackground: '#409fff', selectionForeground: '#1f2430', accent: '#ffcc66',
            black: '#171b24', red: '#ed8274', green: '#87d96c', yellow: '#facc6e', blue: '#6dcbfa', magenta: '#dabafa', cyan: '#90e1c6', white: '#c7c7c7',
            brightBlack: '#686868', brightRed: '#f28779', brightGreen: '#d5ff80', brightYellow: '#ffd173', brightBlue: '#73d0ff', brightMagenta: '#dfbfff', brightCyan: '#95e6cb', brightWhite: '#ffffff'
        }),
        'everforest-dark': Object.freeze({
            background: '#232a2e', foreground: '#d3c6aa', cursor: '#e69875', cursorAccent: '#232a2e', selectionBackground: '#543a48', accent: '#a7c080',
            black: '#7a8478', red: '#e67e80', green: '#a7c080', yellow: '#dbbc7f', blue: '#7fbbb3', magenta: '#d699b6', cyan: '#83c092', white: '#f2efdf',
            brightBlack: '#a6b0a0', brightRed: '#f85552', brightGreen: '#8da101', brightYellow: '#dfa000', brightBlue: '#3a94c5', brightMagenta: '#df69ba', brightCyan: '#35a77c', brightWhite: '#fffbef'
        }),
        'kanagawa-wave': Object.freeze({
            background: '#1f1f28', foreground: '#dcd7ba', cursor: '#dcd7ba', cursorAccent: '#1f1f28', selectionBackground: '#2d4f67', selectionForeground: '#c8c093', accent: '#7e9cd8',
            black: '#090618', red: '#c34043', green: '#76946a', yellow: '#c0a36e', blue: '#7e9cd8', magenta: '#957fb8', cyan: '#6a9589', white: '#c8c093',
            brightBlack: '#727169', brightRed: '#e82424', brightGreen: '#98bb6c', brightYellow: '#e6c384', brightBlue: '#7fb4ca', brightMagenta: '#938aa9', brightCyan: '#7aa89f', brightWhite: '#dcd7ba'
        }),
        'night-owl': Object.freeze({
            background: '#011627', foreground: '#d6deeb', cursor: '#7e57c2', cursorAccent: '#011627', selectionBackground: '#5f7e97', accent: '#82aaff',
            black: '#011627', red: '#ef5350', green: '#22da6e', yellow: '#addb67', blue: '#82aaff', magenta: '#c792ea', cyan: '#21c7a8', white: '#ffffff',
            brightBlack: '#575656', brightRed: '#ef5350', brightGreen: '#22da6e', brightYellow: '#ffeb95', brightBlue: '#82aaff', brightMagenta: '#c792ea', brightCyan: '#7fdbca', brightWhite: '#ffffff'
        }),
        'material-darker': Object.freeze({
            background: '#212121', foreground: '#eeffff', cursor: '#ffffff', cursorAccent: '#212121', selectionBackground: '#eeffff', selectionForeground: '#212121', accent: '#80cbc4',
            black: '#000000', red: '#ff5370', green: '#c3e88d', yellow: '#ffcb6b', blue: '#82aaff', magenta: '#c792ea', cyan: '#89ddff', white: '#ffffff',
            brightBlack: '#545454', brightRed: '#ff5370', brightGreen: '#c3e88d', brightYellow: '#ffcb6b', brightBlue: '#82aaff', brightMagenta: '#c792ea', brightCyan: '#89ddff', brightWhite: '#ffffff'
        }),
        'dark-plus': Object.freeze({
            background: '#1e1e1e', foreground: '#cccccc', cursor: '#ffffff', cursorAccent: '#1e1e1e', selectionBackground: '#3a3d41', accent: '#3b8eea',
            black: '#000000', red: '#cd3131', green: '#0dbc79', yellow: '#e5e510', blue: '#2472c8', magenta: '#bc3fbc', cyan: '#11a8cd', white: '#e5e5e5',
            brightBlack: '#666666', brightRed: '#f14c4c', brightGreen: '#23d18b', brightYellow: '#f5f543', brightBlue: '#3b8eea', brightMagenta: '#d670d6', brightCyan: '#29b8db', brightWhite: '#e5e5e5'
        }),
        cobalt2: Object.freeze({
            background: '#132738', foreground: '#ffffff', cursor: '#f0cc09', cursorAccent: '#132738', selectionBackground: '#18354f', accent: '#ffc600',
            black: '#000000', red: '#ff0000', green: '#38de21', yellow: '#ffe50a', blue: '#1460d2', magenta: '#ff005d', cyan: '#00bbbb', white: '#bbbbbb',
            brightBlack: '#555555', brightRed: '#f40e17', brightGreen: '#3bd01d', brightYellow: '#edc809', brightBlue: '#5555ff', brightMagenta: '#ff55ff', brightCyan: '#6ae3fa', brightWhite: '#ffffff'
        }),
        'tomorrow-night': Object.freeze({
            background: '#1d1f21', foreground: '#c5c8c6', cursor: '#c5c8c6', cursorAccent: '#1d1f21', selectionBackground: '#373b41', accent: '#81a2be',
            black: '#000000', red: '#cc6666', green: '#b5bd68', yellow: '#f0c674', blue: '#81a2be', magenta: '#b294bb', cyan: '#8abeb7', white: '#ffffff',
            brightBlack: '#4c4c4c', brightRed: '#cc6666', brightGreen: '#b5bd68', brightYellow: '#f0c674', brightBlue: '#81a2be', brightMagenta: '#b294bb', brightCyan: '#8abeb7', brightWhite: '#ffffff'
        }),
        tomorrow: Object.freeze({
            background: '#ffffff', foreground: '#4d4d4c', cursor: '#4d4d4c', cursorAccent: '#ffffff', selectionBackground: '#d6d6d6', accent: '#4271ae',
            black: '#000000', red: '#c82829', green: '#718c00', yellow: '#eab700', blue: '#4271ae', magenta: '#8959a8', cyan: '#3e999f', white: '#bfbfbf',
            brightBlack: '#000000', brightRed: '#c82829', brightGreen: '#718c00', brightYellow: '#eab700', brightBlue: '#4271ae', brightMagenta: '#8959a8', brightCyan: '#3e999f', brightWhite: '#ffffff'
        }),
        'oceanic-next': Object.freeze({
            background: '#162c35', foreground: '#c0c5ce', cursor: '#c0c5ce', cursorAccent: '#162c35', selectionBackground: '#4f5b66', accent: '#6699cc',
            black: '#162c35', red: '#ec5f67', green: '#99c794', yellow: '#fac863', blue: '#6699cc', magenta: '#c594c5', cyan: '#5fb3b3', white: '#ffffff',
            brightBlack: '#65737e', brightRed: '#ec5f67', brightGreen: '#99c794', brightYellow: '#fac863', brightBlue: '#6699cc', brightMagenta: '#c594c5', brightCyan: '#5fb3b3', brightWhite: '#ffffff'
        }),
        nightfox: Object.freeze({
            background: '#192330', foreground: '#cdcecf', cursor: '#cdcecf', cursorAccent: '#192330', selectionBackground: '#2b3b51', accent: '#719cd6',
            black: '#393b44', red: '#c94f6d', green: '#81b29a', yellow: '#dbc074', blue: '#719cd6', magenta: '#9d79d6', cyan: '#63cdcf', white: '#dfdfe0',
            brightBlack: '#575860', brightRed: '#d16983', brightGreen: '#8ebaa4', brightYellow: '#e0c989', brightBlue: '#86abdc', brightMagenta: '#baa1e2', brightCyan: '#7ad5d6', brightWhite: '#e4e4e5'
        }),
        'iceberg-dark': Object.freeze({
            background: '#161821', foreground: '#c6c8d1', cursor: '#c6c8d1', cursorAccent: '#161821', selectionBackground: '#c6c8d1', selectionForeground: '#161821', accent: '#84a0c6',
            black: '#1e2132', red: '#e27878', green: '#b4be82', yellow: '#e2a478', blue: '#84a0c6', magenta: '#a093c7', cyan: '#89b8c2', white: '#c6c8d1',
            brightBlack: '#6b7089', brightRed: '#e98989', brightGreen: '#c0ca8e', brightYellow: '#e9b189', brightBlue: '#91acd1', brightMagenta: '#ada0d3', brightCyan: '#95c4ce', brightWhite: '#d2d4de'
        }),
        'shades-of-purple': Object.freeze({
            background: '#1e1d40', foreground: '#ffffff', cursor: '#fad000', cursorAccent: '#1e1d40', selectionBackground: '#b362ff', accent: '#fad000',
            black: '#000000', red: '#d90429', green: '#3ad900', yellow: '#ffe700', blue: '#6943ff', magenta: '#ff2c70', cyan: '#00c5c7', white: '#c7c7c7',
            brightBlack: '#686868', brightRed: '#f92a1c', brightGreen: '#43d426', brightYellow: '#f1d000', brightBlue: '#6871ff', brightMagenta: '#ff77ff', brightCyan: '#79e8fb', brightWhite: '#ffffff'
        }),
        poimandres: Object.freeze({
            background: '#1a1e28', foreground: '#a6accd', cursor: '#ffffff', cursorAccent: '#1a1e28', selectionBackground: '#a6accd', selectionForeground: '#1a1e28', accent: '#5de4c7',
            black: '#1a1e28', red: '#d0679d', green: '#5de4c7', yellow: '#fffac2', blue: '#89ddff', magenta: '#fcc5e9', cyan: '#add7ff', white: '#ffffff',
            brightBlack: '#a6accd', brightRed: '#d0679d', brightGreen: '#5de4c7', brightYellow: '#fffac2', brightBlue: '#add7ff', brightMagenta: '#fae4fc', brightCyan: '#89ddff', brightWhite: '#ffffff'
        }),
        horizon: Object.freeze({
            background: '#1c1e26', foreground: '#d5d8da', cursor: '#6c6f93', cursorAccent: '#1c1e26', selectionBackground: '#6c6f93', accent: '#e95678',
            black: '#000000', red: '#e95678', green: '#29d398', yellow: '#fab795', blue: '#26bbd9', magenta: '#ee64ac', cyan: '#59e1e3', white: '#e5e5e5',
            brightBlack: '#666666', brightRed: '#ec6a88', brightGreen: '#3fdaa4', brightYellow: '#fbc3a7', brightBlue: '#3fc4de', brightMagenta: '#f075b5', brightCyan: '#6be4e6', brightWhite: '#e5e5e5'
        }),
        snazzy: Object.freeze({
            background: '#1e1f29', foreground: '#ebece6', cursor: '#e4e4e4', cursorAccent: '#1e1f29', selectionBackground: '#81aec6', selectionForeground: '#1e1f29', accent: '#57c7ff',
            black: '#000000', red: '#fc4346', green: '#50fb7c', yellow: '#f0fb8c', blue: '#49baff', magenta: '#fc4cb4', cyan: '#8be9fe', white: '#ededec',
            brightBlack: '#555555', brightRed: '#fc4346', brightGreen: '#50fb7c', brightYellow: '#f0fb8c', brightBlue: '#49baff', brightMagenta: '#fc4cb4', brightCyan: '#8be9fe', brightWhite: '#ededec'
        })
    });
    if (typeof module !== 'undefined' && module.exports) module.exports = themes;
    else root.TerminalCanvasThemes = themes;
})(typeof window === 'undefined' ? globalThis : window);
