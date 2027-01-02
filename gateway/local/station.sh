#!/bin/bash
# Executed in the packaged Station LocalAgent directory inside WSL.
set -eu
# Both background jobs keep their receipts and installation identity private.
case "${1:-}" in presence|sync-history) umask 077 ;; esac
export PATH="$HOME/.local/bin:$PATH"
if ! command -v node >/dev/null || ! node -e 'process.exit(Number(process.versions.node.split(".")[0])>=22?0:1)'; then
  if [[ -s "$HOME/.nvm/nvm.sh" ]]; then
    set +u
    . "$HOME/.nvm/nvm.sh" --no-use
    nvm use --silent default >/dev/null
    set -u
  fi
fi
if ! command -v node >/dev/null; then echo "Install Node.js 22 or later in WSL." >&2; exit 1; fi
exec node ./station.cjs "$@"
