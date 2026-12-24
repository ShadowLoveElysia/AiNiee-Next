#!/bin/bash
set -euo pipefail
task_root="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$task_root"
source "$task_root/Tools/Bootstrap/unix_environment.sh"
detect_environment
if ! find_uv; then
    install_uv
    find_uv
fi
select_python
"$task_uv" run --python "${task_python:-3.12}" ainiee_cli.py manga prepare "$@"
