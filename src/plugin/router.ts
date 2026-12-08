import { JsonRpcErrorCode } from "../protocol/jsonrpc.js";
import { BridgeRpcError, type BridgeState } from "./config.js";
import type { EventRingBuffer } from "./events.js";
import { createCatalogHandlers } from "./handlers/catalog.js";
import { createCoasterHandlers } from "./handlers/coasters.js";
import { createGuestHandlers } from "./handlers/guests.js";
import { createLandscapeHandlers } from "./handlers/landscape.js";
import { createMapHandlers } from "./handlers/map.js";
import { createParkHandlers } from "./handlers/park.js";
import { createPathHandlers } from "./handlers/paths.js";
import { createRawHandlers } from "./handlers/raw.js";
import { createRideHandlers } from "./handlers/rides.js";
import { createSceneryHandlers } from "./handlers/scenery.js";
import { createStaffHandlers } from "./handlers/staff.js";
import { createStatusHandlers } from "./handlers/status.js";
import { createVisualHandlers } from "./handlers/visual.js";
import type { RpcHandler } from "./transport.js";

export function createRouter(state: BridgeState, events: EventRingBuffer): RpcHandler {
  const table: Record<string, (params: Record<string, unknown>) => Promise<unknown> | unknown> = {
    ...createStatusHandlers(state, events),
    ...createParkHandlers(state),
    ...createMapHandlers(state),
    ...createCatalogHandlers(state),
    ...createRideHandlers(state),
    ...createCoasterHandlers(state),
    ...createSceneryHandlers(state),
    ...createLandscapeHandlers(state),
    ...createPathHandlers(state),
    ...createStaffHandlers(state),
    ...createGuestHandlers(state),
    ...createVisualHandlers(state),
    ...createRawHandlers(state, events),
  };

  return (method: string, params: Record<string, unknown>) => {
    const fn = table[method];
    if (!fn) {
      throw new BridgeRpcError(JsonRpcErrorCode.MethodNotFound, `Unknown RPC method: '${method}'`);
    }
    return fn(params);
  };
}
