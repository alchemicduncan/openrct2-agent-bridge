#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BRIDGE_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
REPO_ROOT="$(cd "${BRIDGE_DIR}/.." && pwd)"
OPENRCT2_BUILD="${REPO_ROOT}/OpenRCT2/build"

MODE="gui"
PORT="9876"
USER_DATA="${HOME}/Library/Application Support/OpenRCT2"
RCT2_DATA=""
PARK_PATH=""
HOT_RELOAD="false"
BRIDGE_MODE=""
AUTO_FOLLOW=""
ALLOW_TIME_CONTROL=""

usage() {
  cat <<EOF
Usage: $(basename "$0") [options]

Options:
  --mode gui|headless          Run OpenRCT2.app GUI (default) or openrct2-cli --headless
  --port <port>                TCP port for Agent Bridge plugin (default: 9876)
  --user-data <dir>            OpenRCT2 --user-data-path (default: ~/Library/Application Support/OpenRCT2)
  --isolated                   Use isolated workspace user-data dir (rct-agent-bridge/.openrct2-user-data)
  --rct2-data <dir>            Path to original RCT2 Data folder (optional; uses config.ini by default)
  --park <file>                Scenario (.sc6) or save (.park/.sv6) to open directly
  --hot-reload                 Enable plugin hot-reloading in config.ini
  --bridge-mode <mode>         Pre-set agentBridge.mode (disabled | observe_only | enabled)
  --auto-follow true|false     Pre-set Auto-Follow Camera (default: false)
  --allow-time-control t|f     Pre-set Allow Time/Speed Control (default: false in GUI, true in headless)
  -h, --help                   Show this help
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --mode) MODE="$2"; shift 2 ;;
    --port) PORT="$2"; shift 2 ;;
    --user-data) USER_DATA="$2"; shift 2 ;;
    --isolated) USER_DATA="${BRIDGE_DIR}/.openrct2-user-data"; shift ;;
    --rct2-data) RCT2_DATA="$2"; shift 2 ;;
    --park) PARK_PATH="$2"; shift 2 ;;
    --hot-reload) HOT_RELOAD="true"; shift ;;
    --bridge-mode) BRIDGE_MODE="$2"; shift 2 ;;
    --auto-follow) AUTO_FOLLOW="$2"; shift 2 ;;
    --allow-time-control) ALLOW_TIME_CONTROL="$2"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage; exit 1 ;;
  esac
done

PLUGIN_BUNDLE="${BRIDGE_DIR}/dist/openrct2-agent-bridge.js"
if [[ ! -f "${PLUGIN_BUNDLE}" ]]; then
  echo "Plugin bundle missing; building first..."
  (cd "${BRIDGE_DIR}" && npm run build:plugin)
fi

mkdir -p "${USER_DATA}/plugin" "${USER_DATA}/screenshot"
cp "${PLUGIN_BUNDLE}" "${USER_DATA}/plugin/openrct2-agent-bridge.js"

# Write/merge plugin.store.json for port and optional initial menu settings
node -e '
const fs = require("fs");
const storePath = process.argv[1];
const port = Number(process.argv[2]);
const bridgeMode = process.argv[3];
const autoFollow = process.argv[4];
const allowTime = process.argv[5];

let data = {};
if (fs.existsSync(storePath)) {
  try { data = JSON.parse(fs.readFileSync(storePath, "utf8")); } catch {}
}
data.agentBridge = data.agentBridge || {};
data.agentBridge.port = port;
if (bridgeMode) data.agentBridge.mode = bridgeMode;
if (autoFollow === "true" || autoFollow === "false") data.agentBridge.autoFollowCamera = autoFollow === "true";
if (allowTime === "true" || allowTime === "false") data.agentBridge.allowTimeControl = allowTime === "true";
fs.writeFileSync(storePath, JSON.stringify(data, null, 2) + "\n");
' "${USER_DATA}/plugin.store.json" "${PORT}" "${BRIDGE_MODE}" "${AUTO_FOLLOW}" "${ALLOW_TIME_CONTROL}"

# Optionally enable plugin hot-reloading in user config.ini
if [[ "${HOT_RELOAD}" == "true" ]]; then
  CONFIG_FILE="${USER_DATA}/config.ini"
  if [[ ! -f "${CONFIG_FILE}" ]]; then
    printf "[plugin]\nenable_hot_reloading = true\n" > "${CONFIG_FILE}"
  elif ! grep -q "enable_hot_reloading" "${CONFIG_FILE}"; then
    printf "\n[plugin]\nenable_hot_reloading = true\n" >> "${CONFIG_FILE}"
  fi
fi

# Auto-inherit game_path/rct1_path from system OpenRCT2 config.ini only when using an isolated user-data dir
if [[ -z "${RCT2_DATA}" && "${USER_DATA}" != "${HOME}/Library/Application Support/OpenRCT2" ]]; then
  SYS_CONFIG="${HOME}/Library/Application Support/OpenRCT2/config.ini"
  if [[ -f "${SYS_CONFIG}" ]]; then
    INHERITED_PATH="$(grep -E '^game_path\s*=' "${SYS_CONFIG}" | head -n 1 | sed -E 's/^game_path[[:space:]]*=[[:space:]]*"?([^"]*)"?/\1/' || true)"
    if [[ -n "${INHERITED_PATH}" && -d "${INHERITED_PATH}" ]]; then
      RCT2_DATA="${INHERITED_PATH}"
    fi
  fi
fi

EXTRA_ARGS=(--user-data-path="${USER_DATA}")
if [[ -n "${RCT2_DATA}" ]]; then
  EXTRA_ARGS+=(--rct2-data-path="${RCT2_DATA}")
fi

echo "Launching OpenRCT2 (${MODE}) on bridge port 127.0.0.1:${PORT}"
echo "  User data: ${USER_DATA}"
if [[ -n "${RCT2_DATA}" ]]; then
  echo "  RCT2 data: ${RCT2_DATA}"
fi

if [[ "${MODE}" == "headless" ]]; then
  BIN="${OPENRCT2_BUILD}/openrct2-cli"
  OPENRCT2_DATA="${OPENRCT2_BUILD}/OpenRCT2.app/Contents/Resources"
  EXTRA_ARGS+=(--openrct2-data-path="${OPENRCT2_DATA}" --headless)
  if [[ -n "${PARK_PATH}" ]]; then
    exec "${BIN}" "${PARK_PATH}" "${EXTRA_ARGS[@]}"
  else
    exec "${BIN}" "${EXTRA_ARGS[@]}"
  fi
else
  if [[ -x "/Applications/OpenRCT2.app/Contents/MacOS/OpenRCT2" ]]; then
    BIN="/Applications/OpenRCT2.app/Contents/MacOS/OpenRCT2"
  else
    BIN="${OPENRCT2_BUILD}/OpenRCT2.app/Contents/MacOS/OpenRCT2"
  fi
  if [[ -n "${PARK_PATH}" ]]; then
    exec "${BIN}" "${PARK_PATH}" "${EXTRA_ARGS[@]}"
  else
    exec "${BIN}" "${EXTRA_ARGS[@]}"
  fi
fi
