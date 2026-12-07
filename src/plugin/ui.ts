import type { BridgeMode } from "../protocol/methods.js";
import { hasUi, type BridgeState } from "./config.js";

const WINDOW_CLASSIFICATION = "agent-bridge-control";

const MODE_OPTIONS: Array<{ mode: BridgeMode; label: string }> = [
  { mode: "disabled", label: "Disabled (Listener Off)" },
  { mode: "observe_only", label: "Observe Only (Read-Only)" },
  { mode: "enabled", label: "Enabled (Real-Time Play)" },
];

export function registerAgentBridgeUi(state: BridgeState): void {
  if (!hasUi()) return;

  // Accessible from the title screen's red toolbox menu (configure before entering a park!)
  ui.registerToolboxMenuItem("Agent Bridge...", () => {
    openAgentBridgeWindow(state);
  });

  // Accessible anytime in-game from the map/plugin menu
  ui.registerMenuItem("Agent Bridge...", () => {
    openAgentBridgeWindow(state);
  });
}

export function openAgentBridgeWindow(state: BridgeState): void {
  if (!hasUi()) return;

  const existing = ui.getWindow(WINDOW_CLASSIFICATION);
  if (existing) {
    existing.bringToFront();
    refreshWindow(existing, state);
    return;
  }

  const cfg = state.getConfig();
  const modeIndex = Math.max(
    0,
    MODE_OPTIONS.findIndex((o) => o.mode === cfg.mode)
  );

  let unsubscribe: (() => void) | null = null;

  const win = ui.openWindow({
    classification: WINDOW_CLASSIFICATION,
    title: "Agent Bridge Control",
    width: 340,
    height: 310,
    minWidth: 320,
    maxWidth: 520,
    minHeight: 280,
    maxHeight: 500,
    widgets: [
      {
        type: "label",
        name: "status_label",
        x: 10,
        y: 22,
        width: 320,
        height: 14,
        text: formatStatusLine(state),
      },
      {
        type: "label",
        x: 10,
        y: 44,
        width: 82,
        height: 14,
        text: "Agent Mode:",
      },
      {
        type: "dropdown",
        name: "mode_dropdown",
        x: 96,
        y: 41,
        width: 234,
        height: 16,
        items: MODE_OPTIONS.map((o) => o.label),
        selectedIndex: modeIndex,
        onChange: (idx: number) => {
          const picked = MODE_OPTIONS[idx];
          if (picked) {
            state.setMode(picked.mode);
          }
        },
      },
      {
        type: "checkbox",
        name: "auto_follow_checkbox",
        x: 10,
        y: 66,
        width: 320,
        height: 14,
        text: "Auto-Follow Camera on Agent Builds (Opt-In)",
        isChecked: cfg.auto_follow_camera,
        onChange: (checked: boolean) => {
          state.setAutoFollowCamera(checked);
        },
      },
      {
        type: "checkbox",
        name: "time_control_checkbox",
        x: 10,
        y: 84,
        width: 320,
        height: 14,
        text: "Allow Agent Pause / Speed / Step Control",
        isChecked: cfg.allow_time_control,
        onChange: (checked: boolean) => {
          state.setAllowTimeControl(checked);
        },
      },
      {
        type: "checkbox",
        name: "raw_actions_checkbox",
        x: 10,
        y: 102,
        width: 320,
        height: 14,
        text: "Allow Raw Plugin Game Actions",
        isChecked: cfg.allow_raw_actions,
        onChange: (checked: boolean) => {
          state.setAllowRawActions(checked);
        },
      },
      {
        type: "label",
        x: 10,
        y: 124,
        width: 240,
        height: 14,
        text: "Live Agent Activity (click row to jump camera):",
      },
      {
        type: "button",
        name: "clear_log_button",
        x: 268,
        y: 121,
        width: 62,
        height: 16,
        text: "Clear",
        onClick: () => {
          state.clearActivityLog();
        },
      },
      {
        type: "listview",
        name: "activity_list",
        x: 10,
        y: 142,
        width: 320,
        height: 158,
        scrollbars: "vertical",
        isStriped: true,
        showColumnHeaders: true,
        columns: [
          { header: "Date", width: 72 },
          { header: "Action", width: 112 },
          { header: "Details" },
        ],
        items: buildActivityRows(state),
        onClick: (row: number) => {
          const log = state.getActivityLog();
          const entry = log[row];
          if (entry && entry.tile_x !== undefined && entry.tile_y !== undefined) {
            state.scrollCameraToTile(entry.tile_x, entry.tile_y, entry.z);
          }
        },
      },
    ],
    onClose: () => {
      if (unsubscribe) {
        unsubscribe();
        unsubscribe = null;
      }
    },
  });

  unsubscribe = state.onChange(() => {
    const active = ui.getWindow(WINDOW_CLASSIFICATION);
    if (active) {
      refreshWindow(active, state);
    }
  });

  refreshWindow(win, state);
}

function formatStatusLine(state: BridgeState): string {
  const cfg = state.getConfig();
  const listening = cfg.mode !== "disabled" ? `127.0.0.1:${cfg.port}` : "OFF";
  return `Bridge: ${listening} | Clients: ${state.getConnectedClients()} | Screen: ${context.mode}`;
}

function buildActivityRows(state: BridgeState): ListViewItem[] {
  return state.getActivityLog().map((entry) => {
    const prefix = entry.ok ? "" : "[ERR] ";
    const loc =
      entry.tile_x !== undefined && entry.tile_y !== undefined
        ? ` @(${entry.tile_x},${entry.tile_y})`
        : "";
    return [entry.time_str, entry.method, `${prefix}${entry.summary}${loc}`];
  });
}

function refreshWindow(win: Window, state: BridgeState): void {
  const cfg = state.getConfig();
  const statusLabel = win.findWidget<LabelWidget>("status_label");
  if (statusLabel) {
    statusLabel.text = formatStatusLine(state);
  }
  const modeDropdown = win.findWidget<DropdownWidget>("mode_dropdown");
  if (modeDropdown) {
    const idx = MODE_OPTIONS.findIndex((o) => o.mode === cfg.mode);
    if (idx >= 0) modeDropdown.selectedIndex = idx;
  }
  const followCb = win.findWidget<CheckboxWidget>("auto_follow_checkbox");
  if (followCb) followCb.isChecked = cfg.auto_follow_camera;
  const timeCb = win.findWidget<CheckboxWidget>("time_control_checkbox");
  if (timeCb) timeCb.isChecked = cfg.allow_time_control;
  const rawCb = win.findWidget<CheckboxWidget>("raw_actions_checkbox");
  if (rawCb) rawCb.isChecked = cfg.allow_raw_actions;
  const list = win.findWidget<ListViewWidget>("activity_list");
  if (list) list.items = buildActivityRows(state);
}
