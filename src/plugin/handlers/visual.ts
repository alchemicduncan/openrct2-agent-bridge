import { tileToWorld } from "../../protocol/constants.js";
import type { CaptureImageResult } from "../../protocol/methods.js";
import { type BridgeState, hasUi } from "../config.js";
import { clamp, requireNumber } from "../helpers.js";

export function createVisualHandlers(state: BridgeState) {
  let captureCounter = 1;

  return {
    capture_image(params: Record<string, unknown>): CaptureImageResult {
      state.requireReadable();
      const zoom = typeof params.zoom === "number" ? clamp(Math.trunc(params.zoom), -2, 4) : 0;
      const rotation = typeof params.rotation === "number" ? Math.trunc(params.rotation) & 3 : 0;
      const transparent = params.transparent === true;

      const filename =
        typeof params.filename === "string" && params.filename.length > 0
          ? params.filename
          : `agent-capture-${Date.now()}-${captureCounter++}.png`;

      const hasPosition = typeof params.tile_x === "number" && typeof params.tile_y === "number";
      const width = hasPosition
        ? clamp(typeof params.width === "number" ? Math.trunc(params.width) : 800, 64, 2048)
        : undefined;
      const height = hasPosition
        ? clamp(typeof params.height === "number" ? Math.trunc(params.height) : 600, 64, 2048)
        : undefined;

      const options: CaptureOptions = {
        filename,
        zoom,
        rotation,
        transparent,
      };

      let tileX: number | null = null;
      let tileY: number | null = null;
      if (hasPosition) {
        tileX = Math.trunc(params.tile_x as number);
        tileY = Math.trunc(params.tile_y as number);
        const world = tileToWorld(tileX, tileY);
        options.position = { x: world.x + 16, y: world.y + 16 };
        options.width = width;
        options.height = height;
      }

      context.captureImage(options);

      return {
        filename,
        tile_x: tileX,
        tile_y: tileY,
        width: width ?? null,
        height: height ?? null,
        zoom,
        rotation,
      };
    },

    move_camera(params: Record<string, unknown>): { moved: boolean; reason?: string } {
      state.requireReadable();
      if (!hasUi()) {
        return { moved: false, reason: "headless_mode" };
      }
      if (!state.getConfig().auto_follow_camera) {
        return { moved: false, reason: "auto_follow_disabled" };
      }

      const tileX = Math.trunc(requireNumber(params, "tile_x"));
      const tileY = Math.trunc(requireNumber(params, "tile_y"));
      const z = typeof params.z === "number" ? Math.trunc(params.z) : undefined;

      if (typeof params.rotation === "number") {
        ui.mainViewport.rotation = Math.trunc(params.rotation) & 3;
      }
      if (typeof params.zoom === "number") {
        ui.mainViewport.zoom = clamp(Math.trunc(params.zoom), -2, 4);
      }

      state.scrollCameraToTile(tileX, tileY, z);
      return { moved: true };
    },
  };
}
