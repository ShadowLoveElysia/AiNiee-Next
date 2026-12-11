#!/bin/bash
set -euo pipefail
printf '%s\n' 'The built-in manga engine has been retired. The ainiee-manga extension is not connected yet.' 'Existing projects, output, models and profiles are preserved. Use the pre-retirement version for legacy projects.' >&2
exit 1
