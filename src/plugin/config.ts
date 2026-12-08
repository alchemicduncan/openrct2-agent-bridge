import { DEFAULT_BRIDGE_PORT, tileToWorld } from "../protocol/constants.js";
import { JsonRpcErrorCode } from "../protocol/jsonrpc.js";
import type { BridgeConfigState, BridgeMode } from "../protocol/methods.js";

const STORAGE_KEYS = {
  port: "agentBridge.port",
  mode: "agentBridge.mode",
  autoFollowCamera: "agentBridge.autoFollowCamera",
  allowTimeControl: "agentBridge.allowTimeControl",
  allowRawActions: "agentBridge.allowRawActions",
} as const;

export interface ActivityEntry {
  seq: number;
  time_str: string;
  method: string;
  summary: string;
  ok: boolean;
  tile_x?: number;
  tile_y?: number;
  z?: number;
}

export class BridgeRpcError extends Error {
  readonly code: number;
  readonly data?: unknown;

  constructor(code: number, message: string, data?: unknown) {
    super(message);
    this.code = code;
    this.data = data;
  }
}

export function hasUi(): boolean {
  return typeof ui !== "undefined";
}

function isValidMode(val: unknown): val is BridgeMode {
  return val === "disabled" || val === "observe_only" || val === "enabled";
}

export class BridgeState {
  private config: BridgeConfigState;
  private activityLog: ActivityEntry[] = [];
  private nextActivitySeq = 1;
  private readonly maxActivityEntries = 40;
  private connectedClients = 0;
  private listeners: Array<() => void> = [];
  private modeListeners: Array<(mode: BridgeMode) => void> = [];

  constructor() {
    const gui = hasUi();
    const storedPort = context.sharedStorage.get<number>(STORAGE_KEYS.port, DEFAULT_BRIDGE_PORT);
    const defaultMode: BridgeMode = gui ? "enabled" : "enabled";
    const storedMode = context.sharedStorage.get<string>(STORAGE_KEYS.mode, defaultMode);
    const storedFollow = context.sharedStorage.get<boolean>(STORAGE_KEYS.autoFollowCamera, false);
    const storedTime = context.sharedStorage.get<boolean>(STORAGE_KEYS.allowTimeControl, !gui);
    const storedRaw = context.sharedStorage.get<boolean>(STORAGE_KEYS.allowRawActions, true);

    this.config = {
      port:
        typeof storedPort === "number" && storedPort > 0 && storedPort <= 65535
          ? Math.trunc(storedPort)
          : DEFAULT_BRIDGE_PORT,
      mode: isValidMode(storedMode) ? storedMode : defaultMode,
      auto_follow_camera: Boolean(storedFollow),
      allow_time_control: Boolean(storedTime),
      allow_raw_actions: Boolean(storedRaw),
    };
  }

  getConfig(): BridgeConfigState {
    return { ...this.config };
  }

  getConnectedClients(): number {
    return this.connectedClients;
  }

  setConnectedClients(count: number): void {
    this.connectedClients = count;
    this.notify();
  }

  setMode(mode: BridgeMode): void {
    if (this.config.mode === mode) return;
    this.config.mode = mode;
    context.sharedStorage.set(STORAGE_KEYS.mode, mode);
    for (const cb of this.modeListeners) {
      try {
        cb(mode);
      } catch (err) {
        console.log(`[AgentBridge] mode listener error: ${err}`);
      }
    }
    this.notify();
  }

  setAutoFollowCamera(enabled: boolean): void {
    this.config.auto_follow_camera = enabled;
    context.sharedStorage.set(STORAGE_KEYS.autoFollowCamera, enabled);
    this.notify();
  }

  setAllowTimeControl(enabled: boolean): void {
    this.config.allow_time_control = enabled;
    context.sharedStorage.set(STORAGE_KEYS.allowTimeControl, enabled);
    this.notify();
  }

  setAllowRawActions(enabled: boolean): void {
    this.config.allow_raw_actions = enabled;
    context.sharedStorage.set(STORAGE_KEYS.allowRawActions, enabled);
    this.notify();
  }

  onChange(cb: () => void): () => void {
    this.listeners.push(cb);
    return () => {
      this.listeners = this.listeners.filter((fn) => fn !== cb);
    };
  }

  onModeChange(cb: (mode: BridgeMode) => void): void {
    this.modeListeners.push(cb);
  }

  private notify(): void {
    for (const cb of this.listeners) {
      try {
        cb();
      } catch (err) {
        console.log(`[AgentBridge] state listener error: ${err}`);
      }
    }
  }

  requireReadable(): void {
    if (this.config.mode === "disabled") {
      throw new BridgeRpcError(
        JsonRpcErrorCode.AgentDisabled,
        "Agent Bridge is currently disabled in the OpenRCT2 Agent Bridge menu."
      );
    }
  }

  requireWritable(): void {
    this.requireReadable();
    if (this.config.mode === "observe_only") {
      throw new BridgeRpcError(
        JsonRpcErrorCode.AgentReadOnly,
        "Agent Bridge is in Observe Only mode. Switch to Enabled in the OpenRCT2 Agent Bridge menu to permit actions."
      );
    }
  }

  requireTimeControl(): void {
    this.requireWritable();
    if (!this.config.allow_time_control) {
      throw new BridgeRpcError(
        JsonRpcErrorCode.TimeControlDisabled,
        "Agent time/speed control is disabled in the OpenRCT2 Agent Bridge menu."
      );
    }
  }

  requireRawActions(): void {
    this.requireWritable();
    if (!this.config.allow_raw_actions) {
      throw new BridgeRpcError(
        JsonRpcErrorCode.RawActionsDisabled,
        "Raw execute_action calls are disabled in the OpenRCT2 Agent Bridge menu."
      );
    }
  }

  recordActivity(entry: Omit<ActivityEntry, "seq" | "time_str">): void {
    const now = `Y${date.year} M${date.month + 1} D${date.day}`;
    const full: ActivityEntry = {
      seq: this.nextActivitySeq++,
      time_str: now,
      ...entry,
    };
    this.activityLog.unshift(full);
    if (this.activityLog.length > this.maxActivityEntries) {
      this.activityLog.length = this.maxActivityEntries;
    }

    // Opt-in live camera auto-follow: ONLY pans if user enabled Auto-Follow Camera in menu
    if (
      this.config.auto_follow_camera &&
      hasUi() &&
      entry.ok &&
      entry.tile_x !== undefined &&
      entry.tile_y !== undefined
    ) {
      this.scrollCameraToTile(entry.tile_x, entry.tile_y, entry.z);
    }

    this.notify();
  }

  getActivityLog(): ActivityEntry[] {
    return this.activityLog.slice();
  }

  clearActivityLog(): void {
    this.activityLog = [];
    this.notify();
  }

  scrollCameraToTile(tileX: number, tileY: number, z?: number): boolean {
    if (!hasUi()) return false;
    const world = tileToWorld(tileX, tileY);
    const centerX = world.x + 16;
    const centerY = world.y + 16;
    if (z !== undefined) {
      ui.mainViewport.scrollTo({ x: centerX, y: centerY, z });
    } else {
      ui.mainViewport.scrollTo({ x: centerX, y: centerY });
    }
    return true;
  }
}
