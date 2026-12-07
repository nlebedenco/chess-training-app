#!/usr/bin/env bash
# Creates or updates this repo's tool environment, then activates it in this terminal.
#
#   Usage, from bash:   . scripts/env.sh        (sourced, so that it can activate)
#
#   .venv/                 the environment (ignored by git)
#   requirements-dev.txt   Python packages installed into it, nodeenv among them
#   .node-version          the Node.js version that nodeenv installs into it
#   package-lock.json      the project's packages, installed into node_modules/ with npm ci
#   bin/                   the training command, put on the path
#
# The machine needs only Python 3. Node.js, npm, npm's cache and whatever npm
# installs with -g all live inside .venv: delete that folder and node_modules/
# to remove everything.
# Run this again after changing any file above; it updates only what differs.
# To leave the environment, type: deactivate

if ! (return 0 2>/dev/null); then
    echo "env: source this script instead of running it:  . scripts/env.sh" >&2
    exit 1
fi

_env_setup() {
    local root venv bin py candidate want have

    root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)" || return 1
    venv="$root/.venv"

    if [ ! -f "$venv/bin/activate" ] && [ ! -f "$venv/Scripts/activate" ]; then
        py=
        for candidate in python3 python; do
            if "$candidate" -c 'import sys, venv; sys.exit(sys.version_info < (3,))' >/dev/null 2>&1; then
                py="$candidate"
                break
            fi
        done
        if [ -z "$py" ]; then
            echo "env: Python 3 was not found. Install it, then source this script again." >&2
            return 1
        fi
        echo "env: creating $venv"
        "$py" -m venv "$venv" || return 1
    fi

    # Linux and macOS use bin/; Git Bash on Windows uses Scripts/.
    if [ -f "$venv/bin/activate" ]; then
        bin="$venv/bin"
    else
        bin="$venv/Scripts"
    fi

    # shellcheck disable=SC1091
    . "$bin/activate" || return 1

    python -m pip install --disable-pip-version-check --no-cache-dir \
        -r "$root/requirements-dev.txt" || return 1

    if [ ! -f "$root/.node-version" ]; then
        echo "env: $root/.node-version is missing." >&2
        return 1
    fi
    want=
    read -r want < "$root/.node-version"
    want="${want//[[:space:]]/}"
    if [ -z "$want" ]; then
        echo "env: $root/.node-version is empty." >&2
        return 1
    fi

    have="$("$bin/node" --version 2>/dev/null)"
    if [ "$have" != "v$want" ]; then
        echo "env: installing Node.js $want into $venv"
        nodeenv --python-virtualenv --force --prebuilt --node="$want" || return 1
        # shellcheck disable=SC1091
        . "$bin/activate" || return 1
    fi

    # Keep npm's global installs and its cache inside the environment.
    if [ "$bin" = "$venv/bin" ]; then
        export NPM_CONFIG_PREFIX="$venv"
    else
        export NPM_CONFIG_PREFIX="$venv/Scripts"
    fi
    export NPM_CONFIG_CACHE="$venv/.npm-cache"

    # Install the project's packages when package-lock.json changed since the last install.
    if [ -f "$root/package-lock.json" ] && ! cmp -s "$root/package-lock.json" "$root/node_modules/.env-lock"; then
        echo "env: installing the project's packages"
        (cd "$root" && npm ci --no-audit --no-fund) || return 1
        cp "$root/package-lock.json" "$root/node_modules/.env-lock" || return 1
    fi

    # The training command, bin/training. Deactivating takes it off the path again.
    PATH="$root/bin:$PATH"

    echo "env: ready. Python, Node.js $want and the training command from $root"
}

if _env_setup; then
    unset -f _env_setup
else
    unset -f _env_setup
    echo "env: failed. The environment may be incomplete; fix the problem above and source this again." >&2
    return 1
fi
