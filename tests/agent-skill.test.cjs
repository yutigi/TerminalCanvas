const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');
const skill = read('skills/terminal-canvas/SKILL.md');
const watchShells = read('skills/terminal-canvas/skills/watch-background-shells/SKILL.md');
const guide = read('docs/agent-launch.md');
const flagsIn = source => new Set([...source.matchAll(/"(--[a-z-]+)"/g)].map(match => match[1]));
const newTerminalFlags = flagsIn(read('crates/tc-hook/src/new_terminal.rs'));
const bridgeFlags = flagsIn(read('crates/tc-hook/src/bridge.rs'));
const profiles = [...read('crates/tc-core/src/workspace.rs')
    .match(/pub enum ProfileId \{([^}]*)\}/)[1].matchAll(/"([a-z]+)"/g)].map(match => match[1]);
// Quoted values (commands, titles, prompts) may mention flags of other programs; only the hook's own count.
const unquote = line => line.replace(/"(?:[^"\\]|\\.)*"/g, '""').replace(/'[^']*'/g, "''");
const section = (text, heading) => {
    const start = text.indexOf(`\n${heading}\n`);
    assert.ok(start >= 0, `Missing section ${heading}`);
    const next = text.indexOf('\n## ', start + heading.length + 2);
    return text.slice(start, next < 0 ? undefined : next);
};
const hookLines = (text, command) => text.split('\n').filter(line => new RegExp(`\\b${command}\\b`).test(line) && /--/.test(line));

test('every documented tc-hook call uses options and profiles the hook accepts', () => {
    assert.ok(newTerminalFlags.has('--log') && bridgeFlags.has('--stdin'), 'The hook sources moved; update this test.');
    for (const [name, text] of [['SKILL.md', skill], ['watch-background-shells', watchShells], ['agent-launch.md', guide]]) {
        for (const line of hookLines(text, 'new-terminal')) {
            for (const [flag] of unquote(line).matchAll(/--[a-z-]+/g)) {
                assert.ok(newTerminalFlags.has(flag), `${name}: new-terminal has no ${flag}: ${line}`);
            }
            for (const [, profile] of line.matchAll(/--profile ([a-z]+)\b/g)) {
                assert.ok(profiles.includes(profile), `${name}: unknown profile ${profile}: ${line}`);
            }
        }
        for (const command of ['send-input', 'send-message', 'receive-messages']) {
            for (const line of hookLines(text, command)) {
                const flags = unquote(line.slice(line.indexOf(command))).match(/--[a-z-]+/g) || [];
                for (const flag of flags) assert.ok(bridgeFlags.has(flag), `${name}: ${command} has no ${flag}: ${line}`);
            }
        }
    }
});

test('the skill starts one linked watcher only on request and stops only the watcher', () => {
    assert.match(skill, /^---\nname: terminal-canvas\n/);
    const description = skill.slice(0, skill.indexOf('\n---\n', 4));
    assert.match(description, /"start watcher"/, 'The description must name the short invocation so agents load the skill.');

    const watcher = section(skill, '## 6. Start a watcher');
    assert.match(watcher, /Only when the user asks for a watcher/);
    assert.match(watcher, /^start watcher$/m);
    assert.match(watcher, /^start watcher <card id>: /m);
    // One shell card per request, titled for its target, with a findable output log.
    const launches = hookLines(watcher, 'new-terminal');
    assert.equal(launches.length, 2, 'One Bash and one PowerShell launch.');
    for (const line of launches) {
        assert.match(line, /--profile shell --title "Watcher: <target>"/);
        assert.match(line, / --log --json/);
        assert.doesNotMatch(line, /--no-wait/, 'The watcher must be confirmed before it is reported.');
    }
    assert.match(watcher, /--parent <card id>/);
    assert.match(watcher, /ask for the card ID rather than guess/);
    assert.match(watcher, /Never retry on your own, and never open a second watcher/);
    assert.match(watcher, /`unconfirmed`/);
    // Stopping addresses the watcher alone and never types into the watched terminal.
    const stops = hookLines(watcher, 'send-input');
    assert.equal(stops.length, 2);
    assert.match(stops[0], /send-input --to "\$WATCHER_CARD_ID" --stdin --json/);
    assert.match(stops[1], /send-input --to \$watcherCardId --stdin --json/);
    assert.match(watcher, /It never types into the watched terminal/);
    assert.match(watcher, /does not replace the interactive cards of section 4/);

    // Delegation keeps opening interactive cards; watchers stay opt-in.
    assert.match(section(skill, '## 4. Delegate to parallel workers'), /Use a background job, `codex exec`, or a watcher only when the user\s+explicitly\s+asks/);
});

test('the launch guide documents watcher setup and one short invocation', () => {
    const watcher = section(guide, '## Start a watcher');
    assert.match(watcher, /Settings → Set up AI agents/);
    assert.match(watcher, /^ {3}start watcher: /m);
    assert.match(watcher, /new-terminal --profile shell --title "Watcher: <target>" --command '<command>' --log --json/);
    assert.match(watcher, /SKILL\.md#6-start-a-watcher/);
    assert.match(guide, /\[starting a watcher\]\(#start-a-watcher\)/);
});

test('the background shell watcher is named terminal-canvas:watch-background-shells and only reads', () => {
    // Claude Code builds the name from the plugin manifest and the nested skill's front matter.
    assert.equal(JSON.parse(read('skills/terminal-canvas/.claude-plugin/plugin.json')).name, 'terminal-canvas');
    assert.match(watchShells, /^---\nname: watch-background-shells\n/);

    const launches = hookLines(watchShells, 'new-terminal');
    assert.equal(launches.length, 2, 'One Bash and one PowerShell launch.');
    for (const line of launches) {
        assert.match(line, /--profile shell --title "Watch: [^"]+" --command "<follow command>" --json$/);
    }
    assert.match(watchShells, /Get-Content -LiteralPath '<output file>' .*-Wait/);
    assert.match(watchShells, /tail -n 200 -f '<output file>'/);
    assert.match(watchShells, /Do not guess a path/);
    assert.match(watchShells, /open nothing/);
    assert.equal(hookLines(watchShells, 'send-input').length, 0, 'Watching never types into a terminal.');

    assert.match(skill, /`\/terminal-canvas:watch-background-shells`/);
    assert.match(section(guide, '## Watch background shells'), /\/terminal-canvas:watch-background-shells/);
});
