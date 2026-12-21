# Terminal Canvas points ZDOTDIR here. Hand it back, then load the user's own file.
if [[ -n ${TC_USER_ZDOTDIR+x} ]]; then
    export ZDOTDIR=$TC_USER_ZDOTDIR
    unset TC_USER_ZDOTDIR
else
    unset ZDOTDIR
fi
if [[ -f ${ZDOTDIR:-$HOME}/.zshenv ]]; then source ${ZDOTDIR:-$HOME}/.zshenv; fi
# Defined at the first prompt, after the user's files, so their own `codex` wins.
if [[ -o interactive ]]; then
    function __tc_codex_scroll {
        precmd_functions=(${precmd_functions:#__tc_codex_scroll})
        if (( ${+aliases[codex]} || ${+functions[codex]} )); then return; fi
        # Codex's alternate screen keeps no scrollback for a trackpad to scroll.
        function codex {
            local argument
            for argument in "$@"; do
                case $argument in --no-alt-screen|*tui.alternate_screen*) command codex "$@"; return;; esac
            done
            if (( $# == 0 )); then command codex --no-alt-screen
            elif [[ $1 == resume ]]; then command codex resume --no-alt-screen "${@:2}"
            else command codex "$@"
            fi
        }
    }
    precmd_functions+=(__tc_codex_scroll)
fi
