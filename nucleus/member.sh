#!/bin/sh
set -eu
umask 077
case "$(uname -m)" in
    x86_64) arch=amd64 ;;
    aarch64|arm64) arch=arm64 ;;
    *) echo "This WSL architecture is unsupported." >&2; exit 1 ;;
esac
bin="$(dirname "$0")/nucleus-linux-$arch"
if [ ! -x "$bin" ]; then
    echo "The Station installation is missing the Nucleus executable for $arch." >&2
    exit 1
fi

config=${XDG_CONFIG_HOME:-"$HOME/.config"}
default_identity() {
    if [ -e "${NUCLEUS_HOME:-$config/nucleus}/state.json" ]; then
        "$bin" identity
    else
        echo '{}'
    fi
}

# Both a local gateway and a separate Nucleus member can use the runtimes
# installed by manage_meld_media.py. Never source units or run their commands.
inventory() {
    identity=$(default_identity 2>/dev/null) || identity=null
    printf '{"identity":%s,"services":[' "$identity"
    separator=
    for unit in "$config"/systemd/user/*.service; do
        [ -f "$unit" ] && [ ! -L "$unit" ] || continue
        name=${unit##*/}
        grep -Eq '^ExecStart=("/[^"]*/nucleus"|/[^[:space:]]*/nucleus)[[:space:]]+("run"|run)([[:space:]]|$)' "$unit" 2>/dev/null || continue
        if printf '%s\n' "$name" | grep -Eq '^nucleus-meld-[0-9a-f]{12}-gateway\.service$'; then
            kind=gateway
        elif grep -Eq '^(Wants|Requires)=(.*[[:space:]])?nucleus-meld-[0-9a-f]{12}-(generation|review|model3d)\.service([[:space:]]|$)' "$unit"; then
            kind=worker
        else
            continue
        fi
        # Only the literal NUCLEUS_HOME value is passed to the bundled identity reader.
        profile=$(sed -n -e 's|^Environment="NUCLEUS_HOME=\(/[^"]*\)"$|\1|p' \
            -e 's|^Environment=NUCLEUS_HOME=\(/[^[:space:]]*\)$|\1|p' "$unit" 2>/dev/null) || profile=
        identity=null
        if [ -n "$profile" ]; then
            identity=$(NUCLEUS_HOME="$profile" "$bin" identity 2>/dev/null) || identity=null
        fi
        state=$(systemctl --user show --property=ActiveState --value -- "$name" 2>/dev/null) || state=unknown
        case "$state" in
            active|inactive|failed|activating|deactivating|reloading) ;;
            *) state=unknown ;;
        esac
        printf '%s{"kind":"%s","state":"%s","identity":%s}' "$separator" "$kind" "$state" "$identity"
        separator=,
    done
    printf ']}\n'
}

case "$1" in
    status) default_identity ;;
    inventory) inventory ;;
    request|accept)
        tmp=$(mktemp -d)
        trap 'rm -rf "$tmp"' EXIT
        cat > "$tmp/input.json"
        if [ "$1" = request ]; then
            "$bin" init > /dev/null
            "$bin" join "$tmp/input.json" --out "$tmp/request.json" > /dev/null
            cat "$tmp/request.json"
        else
            "$bin" join --accept "$tmp/input.json" > /dev/null
            "$bin" identity
        fi ;;
    enroll) set -- cloud connect --no-open ;;
    relay) set -- run --nebula --no-open ;;
    direct) set -- run --no-open ;;
    *) echo "Unknown Station membership action." >&2; exit 2 ;;
esac

case "$1" in
    cloud|run)
        if "$bin" "$@"; then exit 0; else result=$?; fi
        if [ -t 0 ]; then
            printf 'Press Enter to close. '
            read -r answer || true
        fi
        exit "$result" ;;
esac
