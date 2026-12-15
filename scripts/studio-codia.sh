#!/usr/bin/env bash
# Local development only. Use personal CLI profiles and optionally a Workspace Agents channel.
set -eu
cd "$(dirname "$0")/.."
if ! command -v bun >/dev/null; then echo 'Instala Bun desde https://bun.sh/ y vuelve a intentarlo.' >&2; exit 1; fi
# Native accounts are handled directly by the official CLIs on this computer.
export ISYMARKET_CODIA_LOCAL=1 ISYMARKET_CODIA_DESKTOP="${ISYMARKET_CODIA_DESKTOP:-1}"
if [[ -n "${ISYMARKET_CODIA_TRIGGER_ID:-}" && ! "$ISYMARKET_CODIA_TRIGGER_ID" =~ ^agtch_[a-zA-Z0-9_-]{1,128}$ ]]; then
  echo 'Falta un identificador de canal válido.' >&2
  exit 1
fi
umask 077
export ISYMARKET_CODIA_TRIGGER_ID
# This launcher is for the merchant's own accounts. Don't expose server-paid providers here.
unset ISYMARKET_AGENT_AGY ISYMARKET_AGENT_CODEX ISYMARKET_AGENT_CLAUDE_CODE
unset ISYMARKET_NIM_API_KEY NVIDIA_API_KEY OPENAI_API_KEY ANTHROPIC_API_KEY XAI_API_KEY
export ISYMARKET_DB="${XDG_DATA_HOME:-$HOME/.local/share}/isymarket/codia-local/studio.sqlite"
export HOST=127.0.0.1 PORT=18837 ISYMARKET_DEV_SIGNUP=1 PEY_MODE=fixture
echo 'Studio local de prueba en http://127.0.0.1:18837/studio'
exec bun --no-env-file run src/api/main.ts
