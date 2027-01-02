/* The text editor inside an editor card: CodeMirror 6, set up for small edits. The script with the
   CodeMirror packages is large, so editors.js loads it with the first card that needs it.

   CodeMirror keeps one kind of line break. A file's own line endings are kept beside the text: the
   usual one, and a marker at every line that ends differently, which moves with the text. */
(function (root) {
    'use strict';
    const LEGACY = name => `@codemirror/legacy-modes/mode/${name}`;
    const stream = (mode, name = mode) => require => {
        const { StreamLanguage } = require('@codemirror/language');
        return StreamLanguage.define(require(LEGACY(mode))[name]);
    };
    // The package suggests keywords and snippets; names declared around the cursor are a separate source.
    const javascript = options => require => {
        const lang = require('@codemirror/lang-javascript');
        return [lang.javascript(options), lang.javascriptLanguage.data.of({ autocomplete: lang.localCompletionSource })];
    };
    const LANGUAGES = [
        [['js', 'mjs', 'cjs', 'jsx'], javascript({ jsx: true })],
        [['ts', 'mts', 'cts'], javascript({ typescript: true })],
        [['tsx'], javascript({ jsx: true, typescript: true })],
        [['html', 'htm', 'vue', 'svelte'], require => require('@codemirror/lang-html').html()],
        [['css'], require => require('@codemirror/lang-css').css()],
        [['md', 'markdown', 'mdx'], require => require('@codemirror/lang-markdown').markdown()],
        [['json', 'jsonc', 'json5', 'webmanifest', 'terminalcanvas'], stream('javascript', 'json')],
        [['scss'], stream('css', 'sCSS')], [['less'], stream('css', 'less')],
        [['c', 'h'], stream('clike', 'c')], [['cpp', 'cc', 'cxx', 'hpp', 'hh', 'hxx', 'ino'], stream('clike', 'cpp')],
        [['cs'], stream('clike', 'csharp')], [['java'], stream('clike', 'java')], [['kt', 'kts'], stream('clike', 'kotlin')],
        [['scala', 'sbt'], stream('clike', 'scala')], [['dart'], stream('clike', 'dart')],
        [['m', 'mm'], stream('clike', 'objectiveC')], [['glsl', 'vert', 'frag'], stream('clike', 'shader')],
        [['rs'], stream('rust')], [['go'], stream('go')], [['py', 'pyw', 'pyi'], stream('python')],
        [['rb', 'rake', 'gemspec'], stream('ruby')], [['swift'], stream('swift')], [['lua'], stream('lua')],
        [['pl', 'pm'], stream('perl')], [['r'], stream('r')], [['hs'], stream('haskell')],
        [['groovy', 'gradle'], stream('groovy')], [['proto'], stream('protobuf')], [['cmake'], stream('cmake')],
        [['sh', 'bash', 'zsh', 'ksh', 'fish'], stream('shell')], [['ps1', 'psm1', 'psd1'], stream('powershell', 'powerShell')],
        [['sql'], stream('sql', 'standardSQL')], [['toml', 'lock'], stream('toml')],
        [['ini', 'cfg', 'conf', 'properties', 'env', 'editorconfig', 'gitconfig', 'npmrc'], stream('properties')],
        [['xml', 'svg', 'xsd', 'xsl', 'plist', 'csproj', 'props', 'targets', 'xaml'], stream('xml')],
        [['diff', 'patch'], stream('diff')], [['dockerfile', 'containerfile'], stream('dockerfile', 'dockerFile')]
    ];
    const NAMES = { 'cmakelists.txt': 'cmake', gemfile: 'rb', rakefile: 'rb', '.bashrc': 'sh', '.zshrc': 'sh', '.profile': 'sh', '.bash_profile': 'sh' };
    const WRAPPED = new Set(['md', 'markdown', 'mdx', 'txt', '']);
    // The part of a file's name that says what it holds: `rs` in `main.rs`, `dockerfile` in `Dockerfile`.
    function fileType(path) {
        const name = path.split(/[\\/]/).at(-1).toLowerCase();
        if (Object.hasOwn(NAMES, name)) return NAMES[name];
        if (/^\.env(?:\.|$)/.test(name)) return 'env';
        if (/^(?:docker|container)file(?:\.|$)/.test(name)) return 'dockerfile';
        return name.includes('.') ? name.split('.').at(-1) : '';
    }
    const languageFor = type => LANGUAGES.find(([types]) => types.includes(type))?.[1] || null;

    // The text with plain line breaks, its most frequent ending, and the lines that end in another way,
    // by the position of their break in that text.
    function readLines(text) {
        const counts = { '\n': 0, '\r\n': 0, '\r': 0 }, breaks = [];
        let removed = 0;
        for (const { 0: ending, index } of text.matchAll(/\r\n?|\n/g)) {
            counts[ending]++; breaks.push([index - removed, ending]);
            removed += ending.length - 1;
        }
        const usual = Object.keys(counts).reduce((best, ending) => (counts[ending] > counts[best] ? ending : best));
        return { text: text.replace(/\r\n?/g, '\n'), usual, others: breaks.filter(([, ending]) => ending !== usual) };
    }
    // Spaces or a tab, as the file's own lines are indented.
    function indentation(text) {
        let tabs = 0, spaces = 0, width = 8;
        for (const [, indent] of text.slice(0, 50000).matchAll(/^([\t ]+)\S/gm)) {
            if (indent[0] === '\t') tabs++;
            else if (indent.length > 1) { spaces++; width = Math.min(width, indent.length); }
        }
        return tabs > spaces ? '\t' : ' '.repeat(spaces ? width : 4);
    }
    // The smallest change from `before` to `after`, so the cursor and view stay where they are.
    function difference(before, after) {
        const shorter = Math.min(before.length, after.length);
        let start = 0, end = 0;
        while (start < shorter && before.charCodeAt(start) === after.charCodeAt(start)) start++;
        while (end < shorter - start && before.charCodeAt(before.length - 1 - end) === after.charCodeAt(after.length - 1 - end)) end++;
        return { from: start, to: before.length - end, insert: after.slice(start, after.length - end) };
    }

    // `ignoreKey(event)` names the app's own shortcuts, which the editor leaves alone. `onChange` follows
    // every change to the text, and `onPlace` every move of the cursor or the view.
    function create(require, { text, path, label, place = {}, readOnly = false, ignoreKey, onChange, onPlace }) {
        const { EditorState, StateEffect, StateField, RangeSet, RangeValue, MapMode, Compartment, Transaction, Prec } = require('@codemirror/state');
        const view = require('@codemirror/view'), language = require('@codemirror/language');
        const { defaultKeymap, history, historyKeymap, indentWithTab, invertedEffects } = require('@codemirror/commands');
        const { search, searchKeymap, highlightSelectionMatches, openSearchPanel } = require('@codemirror/search');
        const { autocompletion, acceptCompletion, completeAnyWord } = require('@codemirror/autocomplete');
        const { classHighlighter } = require('@lezer/highlight');
        const { EditorView, keymap } = view;

        // Sits just before a line break, and goes when that break is deleted.
        class Ending extends RangeValue {
            constructor(ending) { super(); this.ending = ending; }
            eq(other) { return this.ending === other.ending; }
        }
        Ending.prototype.startSide = Ending.prototype.endSide = 1;
        Ending.prototype.mapMode = MapMode.TrackAfter;
        const marks = {};
        const endings = ({ usual, others }) => ({ usual, others: RangeSet.of(others.map(([at, ending]) => (marks[ending] ??= new Ending(ending)).range(at))) });
        const setEndings = StateEffect.define({ map: (value, changes) => ({ ...value, others: value.others.map(changes) }) });
        const first = readLines(text);
        const lineEndings = StateField.define({
            create: () => endings(first),
            update(value, transaction) {
                // Undoing several steps at once lists the oldest one last.
                const set = transaction.effects.findLast(effect => effect.is(setEndings));
                if (set) return set.value;
                return transaction.docChanged && value.others.size ? { ...value, others: value.others.map(transaction.changes) } : value;
            }
        });
        // Undoing a reload brings back the line endings along with the text.
        const undoEndings = invertedEffects.of(transaction => (transaction.effects.some(effect => effect.is(setEndings))
            ? [setEndings.of(transaction.startState.field(lineEndings))] : []));
        function fileText(state) {
            const { usual, others } = state.field(lineEndings), { doc } = state;
            let result = '', from = 0;
            for (const mark = others.iter(); mark.value; mark.next()) {
                if (doc.sliceString(mark.from, mark.from + 1) !== '\n') continue;
                result += doc.sliceString(from, mark.from, usual) + mark.value.ending;
                from = mark.from + 1;
            }
            return result + doc.sliceString(from, doc.length, usual);
        }

        const type = fileType(path), mode = languageFor(type), locked = new Compartment();
        // Words already in the file, for any kind of code. In prose, Enter would take one by surprise.
        // Without a type of their own, they merge with the same word from the language.
        const words = context => {
            const found = completeAnyWord(context);
            return found && { ...found, options: found.options.map(({ label }) => ({ label })) };
        };
        const wordData = [{ autocomplete: words }];
        const lock = value => locked.reconfigure(EditorState.readOnly.of(value));
        const lineAt = (doc, line) => doc.line(Math.max(1, Math.min(doc.lines, line || 1)));
        const state = EditorState.create({
            doc: first.text,
            extensions: [
                Prec.highest(EditorView.domEventHandlers({
                    keydown: event => !!ignoreKey?.(event),
                    // Files dropped on the board are images; CodeMirror would insert their contents.
                    drop: event => !!event.dataTransfer?.files?.length
                })),
                locked.of(EditorState.readOnly.of(readOnly)), lineEndings, undoEndings,
                view.lineNumbers(), view.highlightActiveLineGutter(), view.highlightActiveLine(), view.highlightSpecialChars(),
                view.drawSelection(), view.dropCursor(), EditorState.allowMultipleSelections.of(true),
                EditorState.phrases.of(PHRASES), history(), search({ top: true }), highlightSelectionMatches(),
                language.indentOnInput(), language.bracketMatching(), language.indentUnit.of(indentation(first.text)), EditorState.tabSize.of(4),
                language.syntaxHighlighting(classHighlighter),
                mode ? mode(require) : [], WRAPPED.has(type) ? EditorView.lineWrapping : [],
                autocompletion(), WRAPPED.has(type) ? [] : EditorState.languageData.of(() => wordData),
                // The list stays inside the editor, so it zooms with the card and is not cut off by it.
                view.tooltips({ position: 'absolute', tooltipSpace: shown => shown.dom.getBoundingClientRect() }),
                keymap.of([{ key: 'Tab', run: acceptCompletion }, ...searchKeymap, ...historyKeymap, ...defaultKeymap, indentWithTab]),
                EditorView.contentAttributes.of({ 'aria-label': label, spellcheck: 'false' }),
                EditorView.theme(THEME),
                EditorView.updateListener.of(update => {
                    if (update.docChanged) onChange?.();
                    if (update.selectionSet || update.docChanged) onPlace?.();
                })
            ]
        });
        const editor = new EditorView({ state });
        {
            const line = lineAt(state.doc, place.line), at = Math.min(line.to, line.from + Math.max(0, (place.column || 1) - 1));
            editor.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(lineAt(state.doc, place.top).from, { y: 'start', yMargin: 0 }) });
        }
        // Moving an element in the document loses how far it was scrolled.
        let scrolled = null;
        editor.scrollDOM.addEventListener('scroll', () => {
            if (!editor.dom.isConnected || !editor.scrollDOM.clientHeight) return;
            scrolled = editor.scrollSnapshot(); onPlace?.();
        });
        let saved = editor.state.doc;
        return {
            dom: editor.dom,
            focus: () => editor.focus(),
            goTo(line, column) {
                const target = lineAt(editor.state.doc, line), at = Math.min(target.to, target.from + Math.max(0, (column || 1) - 1));
                editor.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: 'center' }) });
                editor.focus();
            },
            hasFocus: () => editor.dom.contains(editor.dom.ownerDocument.activeElement),
            // What to write to the file. `mark` stands for this text in `setSaved`.
            content: () => ({ text: fileText(editor.state), mark: editor.state.doc }),
            // `null` when the file holds something else, so that nothing typed here counts as saved.
            setSaved(mark) { saved = mark; },
            changed: () => !saved || !editor.state.doc.eq(saved),
            // Shows `text`, which is what the file holds now. `undoable` lets Undo bring back what was here.
            reload(text, { undoable = false } = {}) {
                const lines = readLines(text), { doc } = editor.state, change = difference(doc.toString(), lines.text);
                editor.dispatch({ changes: change, effects: setEndings.of(endings(lines)), annotations: undoable ? [] : Transaction.addToHistory.of(false) });
                saved = editor.state.doc;
            },
            setReadOnly(value) { editor.dispatch({ effects: lock(value) }); },
            lineEndings() {
                const { usual, others } = editor.state.field(lineEndings);
                return others.size ? 'Mixed' : { '\n': 'LF', '\r\n': 'CRLF', '\r': 'CR' }[usual];
            },
            // The cursor, and the first line in view. Lines and columns count from one.
            place() {
                const { doc, selection } = editor.state, line = doc.lineAt(selection.main.head);
                const top = editor.scrollDOM.scrollTop ? editor.lineBlockAtHeight(editor.scrollDOM.scrollTop + 1).from : 0;
                return { top: doc.lineAt(Math.min(top, doc.length)).number, line: line.number, column: selection.main.head - line.from + 1 };
            },
            // After the card's elements were moved or shown again.
            settle() { editor.requestMeasure(); if (scrolled) editor.dispatch({ effects: scrolled }); },
            find() { editor.focus(); openSearchPanel(editor); },
            destroy: () => editor.destroy()
        };
    }
    const PHRASES = { next: 'Next', previous: 'Previous', all: 'All', 'match case': 'Match case', regexp: 'Regular expression', 'by word': 'Whole word', replace: 'Replace', 'replace all': 'Replace all', go: 'Go' };
    // Colors are the variables of `.editor-content` in styles.css, so app themes set them.
    const THEME = {
        '&': { height: '100%', color: 'var(--code-text)', backgroundColor: 'var(--code-background)', fontSize: '13px' },
        '&.cm-focused': { outline: 'none' },
        '.cm-scroller': { fontFamily: "'Cascadia Code', 'Cascadia Mono', Consolas, monospace", lineHeight: '1.5', overscrollBehavior: 'contain' },
        '.cm-content': { caretColor: 'var(--accent)' },
        '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--accent)', borderLeftWidth: '2px' },
        '.cm-gutters': { color: 'var(--code-faint)', backgroundColor: 'var(--code-background)', borderRight: '1px solid var(--code-line)' },
        '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'var(--code-active)' },
        '.cm-activeLineGutter': { color: 'var(--code-text)' },
        '.cm-selectionBackground, &.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground': { background: 'var(--code-selection)' },
        '.cm-selectionMatch': { backgroundColor: 'var(--code-match)' },
        '.cm-searchMatch': { backgroundColor: 'var(--code-match)', outline: '1px solid var(--code-faint)' },
        '.cm-searchMatch-selected': { backgroundColor: 'var(--code-selection)', outline: '1px solid var(--accent)' },
        '&.cm-focused .cm-matchingBracket': { backgroundColor: 'var(--code-selection)', outline: '1px solid var(--code-faint)' },
        '&.cm-focused .cm-nonmatchingBracket': { backgroundColor: 'transparent', color: 'var(--code-invalid)' },
        '.cm-specialChar': { color: 'var(--code-invalid)' },
        '.cm-panels': { color: 'var(--code-text)', backgroundColor: 'var(--code-panel)', zIndex: '2' },
        '.cm-panels.cm-panels-top': { borderBottom: '1px solid var(--code-line)' },
        '.cm-panel.cm-search': { padding: '6px 30px 6px 8px', fontFamily: 'inherit', fontSize: '12px' },
        '.cm-panel.cm-search label': { display: 'inline-flex', alignItems: 'center', fontSize: '12px' },
        '.cm-panel.cm-search [name=close]': { top: '6px', right: '8px', width: '20px', height: '20px', color: 'var(--code-text)', fontSize: '16px' },
        '.cm-textfield': { height: '26px', margin: '2px 6px 2px 0', padding: '0 7px', fontSize: '12px', color: 'var(--code-text)', backgroundColor: 'var(--code-background)', border: '1px solid var(--code-faint)', borderRadius: '5px' },
        '.cm-button': { height: '26px', margin: '2px 4px 2px 0', padding: '0 9px', fontSize: '12px', color: 'var(--code-text)', backgroundImage: 'none', backgroundColor: 'var(--code-background)', border: '1px solid var(--code-line)', borderRadius: '5px' },
        '.cm-button:active': { backgroundImage: 'none', backgroundColor: 'var(--code-active)' },
        '.cm-panel.cm-gotoLine': { padding: '6px 8px' },
        '.cm-tooltip': { color: 'var(--code-text)', backgroundColor: 'var(--code-panel)', border: '1px solid var(--code-line)', borderRadius: '5px' },
        '.cm-tooltip.cm-tooltip-autocomplete > ul': { fontFamily: 'inherit', fontSize: '12px', maxHeight: '11em' },
        '.cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]': { color: 'var(--code-text)', backgroundColor: 'var(--code-selection)' }
    };

    const api = { create, fileType, languageFor, readLines, indentation, difference };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    else root.TerminalCanvasCodeEditor = api;
})(typeof window === 'undefined' ? globalThis : window);
