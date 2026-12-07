import { spawn, type ChildProcess } from "node:child_process";
import * as fs from "node:fs";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { OpenRCT2Client } from "../src/client/index.js";
import { PrebuiltTrackRepository } from "../src/mcp/prebuilt-designs.js";
import {
  autoCloseTrackCircuit,
  buildPresetCoasterTokens,
  expandSymbolicPieces,
  simulateTrackSequence,
} from "../src/protocol/coasters.js";
import type { TrackSegmentGeometry } from "../src/protocol/constants.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const bridgeRoot = path.resolve(__dirname, "..");
const repoRoot = path.resolve(bridgeRoot, "..");
const openrct2Cli = path.join(repoRoot, "OpenRCT2/build/openrct2-cli");
const openrct2Data = path.join(repoRoot, "OpenRCT2/build/OpenRCT2.app/Contents/Resources");
const pluginBundle = path.join(bridgeRoot, "dist/openrct2-agent-bridge.js");

function detectLocalRct2Path(): string | null {
  const sysConfig = path.join(os.homedir(), "Library/Application Support/OpenRCT2/config.ini");
  if (!fs.existsSync(sysConfig)) return null;
  const content = fs.readFileSync(sysConfig, "utf8");
  const match = content.match(/^game_path\s*=\s*"?([^"\r\n]+)"?/m);
  if (match && match[1] && fs.existsSync(match[1])) {
    return match[1];
  }
  return null;
}

async function pickFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address() as net.AddressInfo;
      const port = addr.port;
      srv.close(() => resolve(port));
    });
    srv.on("error", reject);
  });
}

async function waitForPing(client: OpenRCT2Client, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  let lastErr: unknown;
  while (Date.now() < deadline) {
    try {
      return await client.invoke("ping", {}, 2000);
    } catch (err) {
      lastErr = err;
      client.close();
      await new Promise((r) => setTimeout(r, 250));
    }
  }
  throw new Error(`Timed out waiting for OpenRCT2 headless bridge: ${lastErr}`);
}

describe("Real OpenRCT2 Headless E2E Tests", () => {
  let proc: ChildProcess | null = null;
  let tempDir: string | null = null;

  afterEach(async () => {
    if (proc && !proc.killed) {
      proc.kill("SIGTERM");
      await new Promise((r) => setTimeout(r, 400));
      if (!proc.killed) proc.kill("SIGKILL");
    }
    proc = null;
    if (tempDir) {
      fs.rmSync(tempDir, { recursive: true, force: true });
      tempDir = null;
    }
  });

  async function launchHeadless(extraArgs: string[] = []): Promise<{
    client: OpenRCT2Client;
    port: number;
    logs: string[];
  }> {
    expect(fs.existsSync(openrct2Cli), `Missing openrct2-cli at ${openrct2Cli}`).toBe(true);
    expect(fs.existsSync(pluginBundle), `Missing plugin bundle at ${pluginBundle}`).toBe(true);

    const port = await pickFreePort();
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "openrct2-e2e-"));
    fs.mkdirSync(path.join(tempDir, "plugin"), { recursive: true });
    fs.copyFileSync(pluginBundle, path.join(tempDir, "plugin", "openrct2-agent-bridge.js"));
    fs.writeFileSync(
      path.join(tempDir, "plugin.store.json"),
      JSON.stringify(
        {
          agentBridge: {
            port,
            mode: "enabled",
            autoFollowCamera: false,
            allowTimeControl: true,
            allowRawActions: true,
          },
        },
        null,
        2
      )
    );

    const logs: string[] = [];
    proc = spawn(
      openrct2Cli,
      [
        ...extraArgs,
        "--headless",
        `--user-data-path=${tempDir}`,
        `--openrct2-data-path=${openrct2Data}`,
      ],
      { stdio: ["ignore", "pipe", "pipe"] }
    );
    proc.stdout?.on("data", (d: Buffer) => logs.push(d.toString()));
    proc.stderr?.on("data", (d: Buffer) => logs.push(d.toString()));

    const client = new OpenRCT2Client({ port, userDataPath: tempDir });
    await waitForPing(client, 20_000);
    return { client, port, logs };
  }

  it("loads plugin in headless OpenRCT2 and verifies all coaster presets close against real C++ TrackSegments", async () => {
    const { client, port, logs } = await launchHeadless();
    try {
      const ping = await client.invoke("ping", {});
      expect(ping.ok).toBe(true);
      expect(ping.api_version).toBeGreaterThanOrEqual(114);
      expect(ping.has_ui).toBe(false);
      expect(ping.bridge.port).toBe(port);

      // Pull REAL TrackSegment geometry straight from OpenRCT2 C++
      const allSegs = await client.invoke("get_track_segments", {});
      const segMap = new Map<number, TrackSegmentGeometry>();
      for (const s of allSegs.segments) {
        segMap.set(s.type, {
          endX: s.end_x,
          endY: s.end_y,
          beginZ: s.begin_z,
          endZ: s.end_z,
          beginDirection: s.begin_direction,
          endDirection: s.end_direction,
        });
      }

      for (const preset of ["oval", "hills", "out_and_back"] as const) {
        for (const turn_direction of ["left", "right"] as const) {
          for (const turn_radius of [1, 3, 5] as const) {
            for (const banked_turns of [false, true]) {
              for (let startDir = 0; startDir < 4; startDir++) {
                const tokens = buildPresetCoasterTokens({
                  preset,
                  station_length: 4,
                  lift_height: 4,
                  turn_direction,
                  turn_radius,
                  banked_turns,
                });
                const steps = expandSymbolicPieces(tokens);
                const sim = simulateTrackSequence(
                  { x: 640, y: 640, z: 112, direction: startDir },
                  steps,
                  (t) => segMap.get(t) ?? null
                );
                expect(
                  sim.closed,
                  `Real C++ segment closure failed for ${preset} r=${turn_radius} ${turn_direction} banked=${banked_turns} dir=${startDir}`
                ).toBe(true);
              }
            }
          }
        }
      }

      // Verify ALL thrilling new archetypes (looper, corkscrew, twister, hyper_hills, figure_eight, helix_drop, wild_mouse)
      // close cleanly in 3D via autoCloseTrackCircuit against REAL OpenRCT2 C++ TrackSegments!
      const advancedCases: Array<{
        preset: "looper" | "corkscrew" | "twister" | "hyper_hills" | "figure_eight" | "helix_drop" | "wild_mouse";
        rideType: number;
      }> = [
        { preset: "looper", rideType: 15 },
        { preset: "corkscrew", rideType: 19 },
        { preset: "twister", rideType: 51 },
        { preset: "hyper_hills", rideType: 52 },
        { preset: "figure_eight", rideType: 4 },
        { preset: "helix_drop", rideType: 15 },
        { preset: "wild_mouse", rideType: 54 },
      ];
      for (const { preset, rideType } of advancedCases) {
        for (let startDir = 0; startDir < 4; startDir++) {
          const tokens = buildPresetCoasterTokens({
            preset,
            ride_type: rideType,
            station_length: 5,
            lift_height: 7,
            turn_direction: "right",
          });
          const steps = expandSymbolicPieces(tokens);
          const closed = autoCloseTrackCircuit(
            { x: 1024, y: 1024, z: 128, direction: startDir },
            steps,
            (t) => segMap.get(t) ?? null,
            rideType
          );
          expect(
            closed.closed,
            `Real C++ auto-close failed for preset=${preset} rideType=${rideType} dir=${startDir}: ${closed.error_message}`
          ).toBe(true);
        }
      }

      const cam = await client.invoke("move_camera", { tile_x: 10, tile_y: 10 });
      expect(cam).toEqual({ moved: false, reason: "headless_mode" });
    } catch (err) {
      throw new Error(`${err}\n\nOpenRCT2 output:\n${logs.join("")}`);
    } finally {
      client.close();
    }
  }, 30_000);

  it("builds a real roller coaster, places scenery, auto-faces a stall, and hires all 4 staff types on a live RCT2 scenario", async () => {
    const rct2Path = detectLocalRct2Path();
    if (!rct2Path) {
      console.log("Skipping live RCT2 scenario E2E test (no local game_path found)");
      return;
    }
    const scenarioDir = path.join(rct2Path, "Scenarios");
    const scFiles = fs.existsSync(scenarioDir)
      ? fs.readdirSync(scenarioDir).filter((f) => f.toLowerCase().endsWith(".sc6"))
      : [];
    if (scFiles.length === 0) {
      console.log("Skipping live RCT2 scenario E2E test (no .sc6 scenarios found)");
      return;
    }

    // Prefer Electric Fields (flat, lots of space) or Crazy Castle / first available scenario
    const picked =
      scFiles.find((f) => f.toLowerCase().includes("electric")) ??
      scFiles.find((f) => f.toLowerCase().includes("crazy")) ??
      scFiles[0];
    const scenarioPath = path.join(scenarioDir, picked);

    const { client, logs } = await launchHeadless([scenarioPath, `--rct2-data-path=${rct2Path}`]);
    try {
      const park = await client.invoke("get_park_summary", {});
      expect(park.scenario_name.length).toBeGreaterThan(0);

      // 1. Hire all 4 staff types (with target coords on an owned tile) and verify ALL appear in list_staff!
      const overview = await client.invoke("get_map_overview", {});
      const bounds = overview.owned_bounds!;
      expect(bounds).not.toBeNull();
      const midX = Math.floor((bounds.min_x + bounds.max_x) / 2);
      const midY = Math.floor((bounds.min_y + bounds.max_y) / 2);

      const staffBefore = (await client.invoke("list_staff", {})).staff.length;
      for (const staffType of ["handyman", "mechanic", "security", "entertainer"] as const) {
        const hired = await client.invoke("hire_staff", {
          staff_type: staffType,
          tile_x: midX,
          tile_y: midY,
        });
        expect(hired.ok, `hire_staff(${staffType}) failed: ${hired.error_message}`).toBe(true);
        expect(hired.peep_id).toBeTypeOf("number");
      }
      const staffAfter = (await client.invoke("list_staff", {})).staff;
      expect(staffAfter.length).toBe(staffBefore + 4);
      // Verify staff actually have valid on-map coordinates (not -32768 / limbo!)
      const newlyHired = staffAfter.slice(-4);
      for (const s of newlyHired) {
        expect(s.tile_x).toBeGreaterThanOrEqual(0);
        expect(s.tile_y).toBeGreaterThanOrEqual(0);
      }
      const renamedStaff = await client.invoke("set_staff_name", {
        staff_id: newlyHired[0].id,
        name: "Lead Handyman",
      });
      expect(renamedStaff.ok).toBe(true);

      // 2. Clear scenery in a flat owned patch and place scenery batch!
      const area = await client.invoke("find_buildable_area", {
        width: 12,
        height: 10,
        flat_only: true,
        near_path: false,
        limit: 5,
      });
      // Fall back to clearing a centered patch if needed
      const anchorX = area.candidates[0]?.tile_x ?? midX - 6;
      const anchorY = area.candidates[0]?.tile_y ?? midY - 5;

      const cleared = await client.invoke("clear_scenery", {
        x1: anchorX,
        y1: anchorY,
        x2: anchorX + 14,
        y2: anchorY + 12,
      });
      expect(cleared.ok).toBe(true);

      const sceneryCatalog = await client.invoke("list_available_scenery", {
        object_type: "small_scenery",
        invented_only: true,
        limit: 5,
      });
      if (sceneryCatalog.items.length > 0) {
        const objIdx = sceneryCatalog.items[0].object_index;
        const batch = await client.invoke("place_scenery_batch", {
          items: [
            { object_index: objIdx, tile_x: anchorX, tile_y: anchorY },
            { object_index: objIdx, tile_x: anchorX + 1, tile_y: anchorY },
          ],
        });
        expect(batch.placed_count).toBeGreaterThanOrEqual(1);
      }

      // 3. Verify get_ride_track_parts & list_scenery_groups, then build a REAL coaster + decorate_ride + set_ride_appearance!
      const availRides = await client.invoke("list_available_rides", { invented_only: true });
      const sceneryGroups = await client.invoke("list_scenery_groups", { invented_only: true });
      expect(sceneryGroups.groups.length).toBeGreaterThan(0);

      // Find a standard coaster (non-stall, non-flat ride with classic 25-deg + 3-tile turns)
      const coasterCandidate = availRides.rides.find(
        (r) =>
          !r.is_stall &&
          r.flat_track_type === null &&
          [0, 1, 3, 4, 15, 17, 19, 51, 52, 53, 68, 87, 91, 92, 95].includes(r.primary_ride_type)
      );
      if (coasterCandidate) {
        const trackParts = await client.invoke("get_ride_track_parts", {
          ride_type: coasterCandidate.primary_ride_type,
        });
        expect(trackParts.parts.length).toBeGreaterThan(15);
        expect(trackParts.recommended_macros.length).toBeGreaterThan(4);

        const region = await client.invoke("get_map_region", {
          x: anchorX + 2,
          y: anchorY + 2,
          width: 1,
          height: 1,
        });
        const baseZ = region.tiles[0].surface_z;

        // Build with custom asymmetrical pieces + auto_close=true!
        const coaster = await client.invoke("build_coaster", {
          ride_type: coasterCandidate.primary_ride_type,
          ride_object: coasterCandidate.object_index,
          tile_x: anchorX + 12,
          tile_y: anchorY + 8,
          z: baseZ + 16,
          direction: 0,
          pieces: [
            "station:4",
            "flat:1",
            "lift:4",
            "flat:1",
            "right_turn_3",
            "flat:2",
            "right_turn_3",
            "drop:3",
            "flat:1",
            "climb:1",
            "drop:1",
          ],
          auto_close: true,
          status: "testing",
          name: "E2E Custom Auto-Closed Coaster",
        });
        expect(coaster.ok, `build_coaster failed: ${coaster.error_message}`).toBe(true);
        expect(coaster.closed_circuit).toBe(true);
        expect(coaster.ride_id).toBeTypeOf("number");
        expect(coaster.entrance).toBeDefined();
        expect(coaster.exit).toBeDefined();
        if (coaster.has_block_brakes) {
          expect(coaster.num_trains).toBeGreaterThanOrEqual(2);
        }

        const details = await client.invoke("get_ride_details", { ride_id: coaster.ride_id! });
        // Verify null-station spam (255 entries) is stripped!
        expect(details.stations.length).toBeLessThanOrEqual(4);

        const styled = await client.invoke("set_ride_appearance", {
          ride_id: coaster.ride_id!,
          track_colour_main: 26,
          track_colour_supports: 2,
          vehicle_colour_body: 18,
        });
        expect(styled.ok).toBe(true);

        const renamed = await client.invoke("set_ride_name", {
          ride_id: coaster.ride_id!,
          name: "E2E Custom Auto-Closed Coaster",
        });
        expect(renamed.ok).toBe(true);

        const validSlots = await client.invoke("get_valid_booth_slots", {
          ride_id: coaster.ride_id!,
          station: 0,
        });
        expect(validSlots.slots.length).toBeGreaterThanOrEqual(4);

        const themed = await client.invoke("decorate_ride", {
          ride_id: coaster.ride_id!,
          style: "garden",
          density: "light",
        });
        expect(themed.ok).toBe(true);
        expect(themed.total_placed ?? 0).toBeGreaterThan(0);

        const parkRenamed = await client.invoke("set_park_name", { name: "E2E Skills Park" });
        expect(parkRenamed.ok).toBe(true);

        const ridesNow = (await client.invoke("list_rides", {})).rides;
        expect(ridesNow.some((r) => r.id === coaster.ride_id && r.name === "E2E Custom Auto-Closed Coaster")).toBe(true);
      }

      // 4. Build a stall next to a placed footpath and verify auto_face_path sets direction cleanly!
      const stallCandidate = availRides.rides.find((r) => r.is_stall);
      if (stallCandidate) {
        const pathRes = await client.invoke("place_footpath", {
          tile_x: anchorX + 2,
          tile_y: anchorY + 1,
        });
        if (pathRes.ok) {
          const stallRes = await client.invoke("build_stall", {
            ride_type: stallCandidate.primary_ride_type,
            ride_object: stallCandidate.object_index,
            tile_x: anchorX + 3,
            tile_y: anchorY + 1,
            auto_face_path: true,
          });
          expect(stallRes.ok, `build_stall failed: ${stallRes.error_message}`).toBe(true);
          // Path is at (-1, 0) = Direction 0 (-X) from (anchorX+3, anchorY+1)
          expect(stallRes.direction).toBe(0);
        }
      }

      // 5. Test player landscaping tools: list_available_surfaces, raise_land, flatten_land, paint_surface!
      const surfaces = await client.invoke("list_available_surfaces", {});
      expect(surfaces.surfaces.length).toBeGreaterThan(0);

      const landX = anchorX;
      const landY = anchorY + 11;
      const beforeTile = (
        await client.invoke("get_map_region", { x: landX, y: landY, width: 1, height: 1 })
      ).tiles[0];
      const raised = await client.invoke("raise_land", {
        x1: landX,
        y1: landY,
        x2: landX,
        y2: landY,
      });
      expect(raised.ok, `raise_land failed: ${raised.error_message}`).toBe(true);
      const afterRaise = (
        await client.invoke("get_map_region", { x: landX, y: landY, width: 1, height: 1 })
      ).tiles[0];
      expect(afterRaise.surface_z).toBe(beforeTile.surface_z + 16);

      const flattened = await client.invoke("flatten_land", {
        x1: landX,
        y1: landY,
        x2: landX,
        y2: landY,
        target_z: beforeTile.surface_z,
      });
      expect(flattened.ok).toBe(true);
      expect(flattened.flat_tiles).toBe(1);

      const painted = await client.invoke("paint_surface", {
        x1: landX,
        y1: landY,
        x2: landX,
        y2: landY,
        surface_style: surfaces.surfaces[Math.min(1, surfaces.surfaces.length - 1)].object_index,
      });
      expect(painted.ok).toBe(true);

      // 6. Test Carousel / flat ride booth adjacency enforcement & automatic path connection!
      const flatCandidate =
        availRides.rides.find((r) => !r.is_stall && r.primary_ride_type === 33) ?? // Merry-Go-Round
        availRides.rides.find((r) => !r.is_stall && r.flat_track_type !== null);
      if (flatCandidate) {
        // Find a clear flat 7x7 area so the ride, booths, and adjacent walkway have plenty of room
        const flatSpot = await client.invoke("find_buildable_area", {
          width: 7,
          height: 7,
          flat_only: true,
          near_path: false,
          limit: 5,
        });
        const spotX = flatSpot.candidates[0]?.tile_x;
        const spotY = flatSpot.candidates[0]?.tile_y;
        if (spotX !== undefined && spotY !== undefined) {
          const rideCenterX = spotX + 3;
          const rideCenterY = spotY + 3;

          // Lay a short walkway along the south edge (y = spotY + 6)
          await client.invoke("place_footpath_line", {
            start_tile_x: spotX + 1,
            start_tile_y: spotY + 6,
            end_tile_x: spotX + 5,
            end_tile_y: spotY + 6,
          });

          // 6a. Verify build_flat_ride REJECTS & ROLLS BACK detached floating entrance coordinates!
          const ridesBeforeBad = (await client.invoke("list_rides", {})).rides.length;
          const badFlat = await client.invoke("build_flat_ride", {
            ride_type: flatCandidate.primary_ride_type,
            ride_object: flatCandidate.object_index,
            tile_x: rideCenterX,
            tile_y: rideCenterY,
            entrance_tile_x: rideCenterX + 5, // detached!
            entrance_tile_y: rideCenterY + 5,
            exit_tile_x: rideCenterX + 6,
            exit_tile_y: rideCenterY + 5,
          });
          expect(badFlat.ok).toBe(false);
          expect(badFlat.rolled_back).toBe(true);
          expect(badFlat.valid_slots?.length ?? 0).toBeGreaterThanOrEqual(2);
          const ridesAfterBad = (await client.invoke("list_rides", {})).rides.length;
          expect(ridesAfterBad).toBe(ridesBeforeBad);

          // 6b. Build the Carousel / flat ride WITHOUT entrance/exit coordinates:
          //     auto-places attached perimeter booths facing the walkway AND auto-connects paths!
          const pathCatalog = await client.invoke("list_available_paths", {});
          const queueSurfs = pathCatalog.surfaces.filter((s) => s.is_queue === true);
          const normalSurfs = pathCatalog.surfaces.filter((s) => s.is_queue === false);
          expect(queueSurfs.length).toBeGreaterThan(0);
          expect(normalSurfs.length).toBeGreaterThan(0);

          const musicList = await client.invoke("list_available_music", {});
          expect(musicList.music.length).toBeGreaterThan(0);

          const goodFlat = await client.invoke("build_flat_ride", {
            ride_type: flatCandidate.primary_ride_type,
            ride_object: flatCandidate.object_index,
            tile_x: rideCenterX,
            tile_y: rideCenterY,
            operation: 10,
            music_enabled: true,
            music_type: musicList.music[0].object_index,
            name: "E2E Connected Carousel",
          });
          expect(goodFlat.ok, `build_flat_ride auto failed: ${goodFlat.error_message}`).toBe(true);
          expect(goodFlat.ride_id).toBeTypeOf("number");
          expect(goodFlat.entrance).toBeDefined();
          expect(goodFlat.exit).toBeDefined();
          expect(goodFlat.auto_connected_entrance).toBe(true);
          expect(goodFlat.auto_connected_exit).toBe(true);

          const flatDetails = await client.invoke("get_ride_details", { ride_id: goodFlat.ride_id! });
          expect(flatDetails.mode_name).toBeTruthy();
          expect(flatDetails.supported_modes?.length ?? 0).toBeGreaterThan(0);
          expect(flatDetails.depart_flags).toBe(137);
          expect(flatDetails.music_name).toBeTruthy();

          // Verify booth tiles are strictly adjacent to the ride (never floating!)
          const entDist = Math.max(
            Math.abs(goodFlat.entrance!.tile_x - rideCenterX),
            Math.abs(goodFlat.entrance!.tile_y - rideCenterY)
          );
          const exitDist = Math.max(
            Math.abs(goodFlat.exit!.tile_x - rideCenterX),
            Math.abs(goodFlat.exit!.tile_y - rideCenterY)
          );
          expect(entDist).toBeLessThanOrEqual(3);
          expect(exitDist).toBeLessThanOrEqual(3);

          // 6c. Verify place_ride_entrance_exit REJECTS detached floating tiles directly!
          const detachedBooth = await client.invoke("place_ride_entrance_exit", {
            ride_id: goodFlat.ride_id!,
            tile_x: rideCenterX + 6,
            tile_y: rideCenterY + 6,
            is_exit: false,
          });
          expect(detachedBooth.ok).toBe(false);
          expect(detachedBooth.valid_slots?.length ?? 0).toBeGreaterThanOrEqual(2);

          // 7. Verify build_coaster auto_relocate avoids colliding with the Carousel!
          if (coasterCandidate) {
            const relocatedCoaster = await client.invoke("build_coaster", {
              ride_type: coasterCandidate.primary_ride_type,
              ride_object: coasterCandidate.object_index,
              tile_x: rideCenterX, // intentionally colliding with the Carousel!
              tile_y: rideCenterY,
              preset: "hills",
              station_length: 4,
              lift_height: 4,
              auto_relocate: true,
              buffer: 1,
              name: "E2E Auto-Relocated Coaster",
            });
            expect(
              relocatedCoaster.ok,
              `auto_relocate coaster failed: ${relocatedCoaster.error_message}`
            ).toBe(true);
            expect(relocatedCoaster.relocated).toBe(true);
          }

          // 8. Verify REAL pre-built .TD6 track design parsing + zero-collision placement!
          // First top up bank loan to max so the E2E park has enough cash for a 3rd coaster!
          const parkBeforePrebuilt = await client.invoke("get_park_summary", {});
      expect(parkBeforePrebuilt.objective_progress).toBeDefined();
      expect(parkBeforePrebuilt.objective_progress!.summary.length).toBeGreaterThan(10);
      const objProg = await client.invoke("get_objective_progress", {});
      expect(objProg.objective_type).toBe(parkBeforePrebuilt.objective.type);
      expect(objProg.percent_complete).toBeGreaterThanOrEqual(0);
      expect(objProg.recommended_actions.length).toBeGreaterThan(0);
          if (parkBeforePrebuilt.max_bank_loan > parkBeforePrebuilt.bank_loan) {
            await client.invoke("set_loan", { amount: parkBeforePrebuilt.max_bank_loan });
          }

          const rct2TracksDir = path.join(rct2Path!, "Tracks");
          if (fs.existsSync(rct2TracksDir)) {
            const repo = new PrebuiltTrackRepository([rct2TracksDir]);
            const matches = repo.listForPark(availRides.rides, {
              max_width: 20,
              max_height: 20,
              limit: 10,
            });
            expect(matches.length).toBeGreaterThan(0);
            // Pick a compact design that fits comfortably within remaining scenario cash
            const chosen = matches.slice().sort((a, b) => a.design.track_elements.length - b.design.track_elements.length)[0];
            const placedPrebuilt = await client.invoke(
              "place_prebuilt_track",
              {
                ride_type: chosen.matched_ride!.primary_ride_type,
                ride_object: chosen.matched_ride!.object_index,
                track_elements: chosen.design.track_elements,
                entrances: chosen.design.entrances,
                track_colours: chosen.design.track_colours,
                vehicle_colours: chosen.design.vehicle_colours,
                vehicle_colour_scheme: chosen.design.vehicle_colour_scheme,
                ride_mode: chosen.design.ride_mode,
                depart_flags: chosen.design.depart_flags,
                num_trains: chosen.design.num_trains,
                cars_per_train: chosen.design.cars_per_train,
                min_waiting_time: chosen.design.min_waiting_time,
                max_waiting_time: chosen.design.max_waiting_time,
                operation_setting: chosen.design.operation_setting,
                lift_hill_speed: chosen.design.lift_hill_speed,
                num_circuits: chosen.design.num_circuits,
                auto_find_spot: true,
                buffer: 1,
                auto_connect_paths: true,
                name: chosen.design.name,
              },
              30_000
            );
            expect(
              placedPrebuilt.ok,
              `place_prebuilt_track (${chosen.design.name}) failed: ${placedPrebuilt.error_message}`
            ).toBe(true);
            expect(placedPrebuilt.ride_id).toBeTypeOf("number");
            expect(placedPrebuilt.piece_count).toBe(chosen.design.track_elements.length);
            expect(placedPrebuilt.entrances?.length ?? 0).toBeGreaterThanOrEqual(2);
          }

          // 9. Verify 3D height-aware connect_footpath AND audit_park_hygiene + cleanup_stranded_paths!
          const strandedSpot = await client.invoke("find_buildable_area", {
            width: 5,
            height: 3,
            flat_only: true,
            near_path: false,
            limit: 3,
          });
          if (strandedSpot.candidates.length > 0) {
            const sx = strandedSpot.candidates[0].tile_x;
            const sy = strandedSpot.candidates[0].tile_y;
            // Connect across a 4-tile span using connect_footpath (with +16 Z elevation change in middle!)
            const routed = await client.invoke("connect_footpath", {
              start_tile_x: sx,
              start_tile_y: sy + 1,
              end_tile_x: sx + 3,
              end_tile_y: sy + 1,
              end_z: strandedSpot.candidates[0].surface_z + 16,
            });
            expect(routed.ok, `connect_footpath failed: ${routed.error_message}`).toBe(true);
            expect(routed.placed_count).toBeGreaterThanOrEqual(3);
            expect(routed.steps.some((s) => s.slope_type === 1)).toBe(true);

            // Those isolated path tiles are unreachable from park entrance -> audit_park_hygiene must catch them!
            const hygiene = await client.invoke("audit_park_hygiene", {});
            expect(hygiene.stranded_path_tiles.length).toBeGreaterThanOrEqual(3);

            // Cleanup removes them cleanly!
            const cleaned = await client.invoke("cleanup_stranded_paths", {});
            expect(cleaned.ok).toBe(true);
            expect(cleaned.removed_count ?? 0).toBeGreaterThanOrEqual(3);
          }
        }
      }
    } catch (err) {
      throw new Error(`${err}\n\nOpenRCT2 output:\n${logs.join("")}`);
    } finally {
      client.close();
    }
  }, 40_000);
});
