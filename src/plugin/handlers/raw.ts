import { JsonRpcErrorCode } from "../../protocol/jsonrpc.js";
import type { GameEventRecord } from "../../protocol/methods.js";
import { BridgeRpcError, type BridgeState } from "../config.js";
import type { EventRingBuffer } from "../events.js";
import { clamp, executeActionAsync, queryActionAsync, requireString } from "../helpers.js";

export function createRawHandlers(state: BridgeState, events: EventRingBuffer) {
  return {
    async query_action(params: Record<string, unknown>) {
      state.requireReadable();
      const action = requireString(params, "action");
      const args =
        params.args && typeof params.args === "object" && !Array.isArray(params.args)
          ? (params.args as Record<string, unknown>)
          : {};
      return queryActionAsync(action, args);
    },

    async execute_action(params: Record<string, unknown>) {
      state.requireRawActions();
      const action = requireString(params, "action");
      const args =
        params.args && typeof params.args === "object" && !Array.isArray(params.args)
          ? (params.args as Record<string, unknown>)
          : {};
      if (!action) {
        throw new BridgeRpcError(JsonRpcErrorCode.InvalidParams, "Missing 'action'");
      }
      const outcome = await executeActionAsync(action, args);
      const tileX = typeof args.x === "number" ? Math.floor(args.x / 32) : undefined;
      const tileY = typeof args.y === "number" ? Math.floor(args.y / 32) : undefined;
      state.recordActivity({
        method: `raw:${action}`,
        summary: outcome.ok ? `cost=${outcome.cost ?? 0}` : (outcome.error_message ?? "failed"),
        ok: outcome.ok,
        tile_x: tileX,
        tile_y: tileY,
        z: typeof args.z === "number" ? args.z : undefined,
      });
      return outcome;
    },

    get_events(params: Record<string, unknown>): { latest_seq: number; events: GameEventRecord[] } {
      state.requireReadable();
      const sinceSeq = typeof params.since_seq === "number" ? Math.trunc(params.since_seq) : 0;
      const limit = clamp(typeof params.limit === "number" ? Math.trunc(params.limit) : 100, 1, 200);
      return {
        latest_seq: events.getLatestSeq(),
        events: events.getSince(sinceSeq, limit),
      };
    },
  };
}
