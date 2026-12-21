# Codex's alternate screen keeps no scrollback for a trackpad to scroll.
if status is-interactive; and not functions -q codex
    function codex --wraps codex
        if string match -q -- --no-alt-screen $argv; or string match -q -- '*tui.alternate_screen*' $argv
            command codex $argv
        else if test (count $argv) -eq 0
            command codex --no-alt-screen
        else if test "$argv[1]" = resume
            command codex resume --no-alt-screen $argv[2..]
        else
            command codex $argv
        end
    end
end
