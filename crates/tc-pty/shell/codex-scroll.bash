# Codex's alternate screen keeps no scrollback for a trackpad to scroll.
codex() {
    local argument
    for argument in "$@"; do
        case $argument in --no-alt-screen|*tui.alternate_screen*) __tc_agent codex "$@"; return;; esac
    done
    if [ "$#" -eq 0 ]; then __tc_agent codex --no-alt-screen
    elif [ "$1" = resume ]; then __tc_agent codex resume "${@:2}" --no-alt-screen
    else __tc_agent codex "$@"
    fi
}
