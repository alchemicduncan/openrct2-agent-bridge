import { JsonRpcErrorCode } from "../protocol/jsonrpc.js";
import type { ActionOutcome } from "../protocol/methods.js";
import { BridgeRpcError } from "./config.js";

export function normalizeActionResult(res: GameActionResult): ActionOutcome {
  const error = res.error ?? 0;
  const ok = error === 0;
  const extra: Record<string, unknown> = {};
  for (const key of Object.keys(res as Record<string, unknown>)) {
    if (
      key !== "error" &&
      key !== "errorTitle" &&
      key !== "errorMessage" &&
      key !== "cost" &&
      key !== "position" &&
      key !== "expenditureType"
    ) {
      extra[key] = (res as Record<string, unknown>)[key];
    }
  }

  const outcome: ActionOutcome = { ok };
  if (!ok) {
    outcome.error = error;
    if (res.errorTitle) outcome.error_title = res.errorTitle;
    if (res.errorMessage) outcome.error_message = res.errorMessage;
  }
  if (typeof res.cost === "number") {
    outcome.cost = res.cost;
  }
  if (res.position) {
    outcome.position = {
      x: res.position.x,
      y: res.position.y,
      z: res.position.z,
    };
  }
  if (Object.keys(extra).length > 0) {
    outcome.result = extra;
  }
  return outcome;
}

export function queryActionAsync(
  action: string,
  args: Record<string, unknown>
): Promise<ActionOutcome> {
  return new Promise((resolve, reject) => {
    try {
      context.queryAction(action, args, (res) => {
        resolve(normalizeActionResult(res));
      });
    } catch (err) {
      reject(
        new BridgeRpcError(
          JsonRpcErrorCode.InvalidParams,
          err instanceof Error ? err.message : String(err)
        )
      );
    }
  });
}

export function executeActionAsync(
  action: string,
  args: Record<string, unknown>
): Promise<ActionOutcome> {
  return new Promise((resolve, reject) => {
    try {
      context.executeAction(action, args, (res) => {
        resolve(normalizeActionResult(res));
      });
    } catch (err) {
      reject(
        new BridgeRpcError(
          JsonRpcErrorCode.InvalidParams,
          err instanceof Error ? err.message : String(err)
        )
      );
    }
  });
}

export function getSurfaceElement(tileX: number, tileY: number): SurfaceElement | null {
  if (tileX < 0 || tileY < 0 || tileX >= map.size.x || tileY >= map.size.y) {
    return null;
  }
  const tile = map.getTile(tileX, tileY);
  for (let i = 0; i < tile.numElements; i++) {
    const el = tile.getElement(i);
    if (el.type === "surface") {
      return el;
    }
  }
  return null;
}

export function resolveSurfaceZ(tileX: number, tileY: number, explicitZ?: number): number {
  if (typeof explicitZ === "number" && Number.isFinite(explicitZ)) {
    return Math.trunc(explicitZ);
  }
  const surface = getSurfaceElement(tileX, tileY);
  if (!surface) {
    throw new BridgeRpcError(
      JsonRpcErrorCode.InvalidParams,
      `Tile (${tileX}, ${tileY}) is out of map bounds (${map.size.x}x${map.size.y}).`
    );
  }
  return surface.baseZ;
}

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function requireNumber(params: Record<string, unknown>, key: string): number {
  const val = params[key];
  if (typeof val !== "number" || !Number.isFinite(val)) {
    throw new BridgeRpcError(JsonRpcErrorCode.InvalidParams, `Missing or invalid numeric parameter: '${key}'`);
  }
  return val;
}

export function requireString(params: Record<string, unknown>, key: string): string {
  const val = params[key];
  if (typeof val !== "string" || val.length === 0) {
    throw new BridgeRpcError(JsonRpcErrorCode.InvalidParams, `Missing or invalid string parameter: '${key}'`);
  }
  return val;
}

export function requireBoolean(params: Record<string, unknown>, key: string): boolean {
  const val = params[key];
  if (typeof val !== "boolean") {
    throw new BridgeRpcError(JsonRpcErrorCode.InvalidParams, `Missing or invalid boolean parameter: '${key}'`);
  }
  return val;
}
