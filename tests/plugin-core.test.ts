import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PrebuiltTrackRepository } from "../src/mcp/prebuilt-designs.js";
import { BridgeRpcError, BridgeState } from "../src/plugin/config.js";
import { EventRingBuffer } from "../src/plugin/events.js";
import { clamp, normalizeActionResult, requireNumber, requireString } from "../src/plugin/helpers.js";
import { JsonRpcErrorCode } from "../src/protocol/jsonrpc.js";
import type { RideCatalogEntry } from "../src/protocol/methods.js";

function installMockOpenRct2Globals() {
  const storage = new Map<string, unknown>();
  const subscribers = new Map<string, Array<(e: Record<string, unknown>) => void>>();

  const mockContext = {
    mode: "normal",
    sharedStorage: {
      get: <T>(key: string, defaultValue: T): T => (storage.has(key) ? (storage.get(key) as T) : defaultValue),
      set: (key: string, value: unknown) => {
        storage.set(key, value);
      },
    },
    subscribe: (hook: string, cb: (e: Record<string, unknown>) => void) => {
      const list = subscribers.get(hook) ?? [];
      list.push(cb);
      subscribers.set(hook, list);
      return {
        dispose: () => {
          const cur = subscribers.get(hook) ?? [];
          subscribers.set(
            hook,
            cur.filter((fn) => fn !== cb)
          );
        },
      };
    },
  };

  const mockDate = {
    year: 1,
    month: 3,
    day: 14,
    ticksElapsed: 1200,
    monthsElapsed: 3,
    monthProgress: 2048,
  };

  const mockScenario = { status: "inProgress", name: "Forest Frontiers" };
  const mockPark = { name: "Test Park" };

  const g = globalThis as Record<string, unknown>;
  const prev = {
    context: g.context,
    date: g.date,
    scenario: g.scenario,
    park: g.park,
    ui: g.ui,
  };

  g.context = mockContext;
  g.date = mockDate;
  g.scenario = mockScenario;
  g.park = mockPark;
  delete g.ui;

  const emit = (hook: string, payload: Record<string, unknown> = {}) => {
    for (const cb of subscribers.get(hook) ?? []) {
      cb(payload);
    }
  };

  const restore = () => {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete g[k];
      else g[k] = v;
    }
  };

  return { storage, mockScenario, emit, restore };
}

function makeSyntheticTd6Bytes(rideType: number, objectIdent: string): Uint8Array {
  // Build minimal valid uncompressed TD6 payload (0xA3 header + 1 flat track piece + 0xFF terminator + 0xFF entrance terminator)
  const raw = new Uint8Array(0xa3 + 4);
  raw[0] = rideType & 0xff;
  raw[7] = 0x08; // TD6 version nibble (2 << 2)
  raw[0x4c] = 2; // num_trains
  raw[0x4d] = 4; // cars_per_train
  raw[0x5b] = 65; // excitement = 650 (6.50)
  raw[0x5c] = 55; // intensity = 550 (5.50)
  // Write 8-byte legacy object identifier at 0x74..0x7B
  const padded = objectIdent.padEnd(8, " ").slice(0, 8);
  for (let i = 0; i < 8; i++) {
    raw[0x74 + i] = padded.charCodeAt(i);
  }
  raw[0x80] = 10; // space_x
  raw[0x81] = 8; // space_y
  // Track section starts at 0xA3: one Flat piece (0x00, flags 0x00), end track 0xFF, end entrances 0xFF
  raw[0xa3] = 0x00;
  raw[0xa4] = 0x00;
  raw[0xa5] = 0xff;
  raw[0xa6] = 0xff;

  // Sawyer RLE literal-chunk encoding + 4-byte checksum trailer
  const out: number[] = [];
  let i = 0;
  while (i < raw.length) {
    const n = Math.min(125, raw.length - i);
    out.push(n - 1);
    for (let j = 0; j < n; j++) out.push(raw[i + j]);
    i += n;
  }
  out.push(0, 0, 0, 0);
  return Uint8Array.from(out);
}

describe("Plugin core (BridgeState, EventRingBuffer, helpers)", () => {
  let restoreGlobals: (() => void) | null = null;

  afterEach(() => {
    restoreGlobals?.();
    restoreGlobals = null;
  });

  it("enforces BridgeState mode gates, listeners, and activity ring cap", () => {
    const env = installMockOpenRct2Globals();
    restoreGlobals = env.restore;

    const state = new BridgeState();
    expect(state.getConfig().mode).toBe("enabled");
    expect(state.getConfig().allow_time_control).toBe(true); // headless default

    const modeEvents: string[] = [];
    const changeSpy = vi.fn();
    state.onModeChange((m) => modeEvents.push(m));
    const unsub = state.onChange(changeSpy);

    state.setMode("observe_only");
    expect(modeEvents).toEqual(["observe_only"]);
    expect(() => state.requireReadable()).not.toThrow();
    expect(() => state.requireWritable()).toThrow(BridgeRpcError);

    state.setMode("disabled");
    expect(() => state.requireReadable()).toThrow(BridgeRpcError);

    state.setMode("enabled");
    state.setAllowTimeControl(false);
    expect(() => state.requireTimeControl()).toThrow(BridgeRpcError);
    state.setAllowRawActions(false);
    expect(() => state.requireRawActions()).toThrow(BridgeRpcError);

    unsub();
    const callsAfterUnsub = changeSpy.mock.calls.length;
    state.setConnectedClients(2);
    expect(state.getConnectedClients()).toBe(2);
    expect(changeSpy.mock.calls.length).toBe(callsAfterUnsub);

    // Activity log caps at 40 entries with monotonic sequence numbers
    for (let i = 0; i < 45; i++) {
      state.recordActivity({ method: "ping", summary: `entry ${i}`, ok: true });
    }
    const log = state.getActivityLog();
    expect(log).toHaveLength(40);
    expect(log[0].seq).toBe(45);
    expect(log[39].seq).toBe(6);
  });

  it("captures OpenRCT2 hooks in EventRingBuffer with ring eviction and sinceSeq filtering", () => {
    const env = installMockOpenRct2Globals();
    restoreGlobals = env.restore;

    const ring = new EventRingBuffer(3);
    ring.start();

    env.emit("ride.breakdown", { rideId: 4, breakdownReason: 2 });
    env.emit("vehicle.crash", { id: 99, crashIntoType: 1 });
    env.mockScenario.status = "completed";
    env.emit("interval.day");
    env.emit("map.changed");

    expect(ring.getLatestSeq()).toBe(4);
    // Max size 3 evicts seq 1
    const all = ring.getSince(0, 10);
    expect(all.map((e) => e.seq)).toEqual([2, 3, 4]);
    expect(all[1].type).toBe("scenario.status_changed");
    expect(all[1].data).toEqual({ previous_status: "inProgress", status: "completed" });
    expect(ring.getSince(2, 1)).toHaveLength(1);
    expect(ring.getSince(2, 1)[0].seq).toBe(4);

    ring.stop();
    // Emitting after stop should not append events
    env.emit("ride.breakdown", { rideId: 5, breakdownReason: 0 });
    expect(ring.getLatestSeq()).toBe(4);
  });

  it("normalizes GameActionResult and validates numeric/string params cleanly", () => {
    const okRes = normalizeActionResult({ error: 0, cost: 250, ride: 7 } as unknown as GameActionResult);
    expect(okRes).toEqual({ ok: true, cost: 250, result: { ride: 7 } });

    const errRes = normalizeActionResult({
      error: 9,
      errorTitle: "Blocked",
      errorMessage: "Tree in the way",
    } as unknown as GameActionResult);
    expect(errRes).toEqual({
      ok: false,
      error: 9,
      error_title: "Blocked",
      error_message: "Tree in the way",
    });

    expect(clamp(15, 0, 10)).toBe(10);
    expect(clamp(-5, 0, 10)).toBe(0);
    expect(requireNumber({ x: 42 }, "x")).toBe(42);
    expect(() => requireNumber({ x: "42" }, "x")).toThrow(BridgeRpcError);
    expect(requireString({ name: "Coaster" }, "name")).toBe("Coaster");
    expect(() => requireString({ name: "" }, "name")).toThrow(BridgeRpcError);
  });
});

describe("PrebuiltTrackRepository", () => {
  const tmpDirs: string[] = [];

  afterEach(() => {
    for (const d of tmpDirs) {
      fs.rmSync(d, { recursive: true, force: true });
    }
    tmpDirs.length = 0;
  });

  it("loads synthetic .td6 designs, deduplicates slugs, skips corrupt files, and matches catalog entries", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rct-td6-test-"));
    tmpDirs.push(dir);
    const sub = path.join(dir, "coasters");
    fs.mkdirSync(sub);

    fs.writeFileSync(path.join(dir, "Woodie Classic.td6"), makeSyntheticTd6Bytes(52, "PTCT1   "));
    fs.writeFileSync(path.join(sub, "Woodie Classic.td6"), makeSyntheticTd6Bytes(52, "PTCT1   "));
    fs.writeFileSync(path.join(dir, "Corrupt.td6"), Buffer.from([1, 2, 3]));

    const repo = new PrebuiltTrackRepository([dir]);
    const designs = repo.getAll();
    expect(designs).toHaveLength(2);
    expect(designs.map((d) => d.design_id)).toEqual(["woodie_classic", "woodie_classic_2"]);

    expect(repo.getById("woodie_classic")?.name).toBe("Woodie Classic");
    expect(repo.getById("WOODIE CLASSIC")?.design_id).toBe("woodie_classic");

    const catalog: RideCatalogEntry[] = [
      {
        object_index: 3,
        identifier: "rct2.ride.ptct1",
        legacy_identifier: "PTCT1",
        name: "Wooden Roller Coaster",
        description: "",
        ride_types: [52],
        primary_ride_type: 52,
        ride_type_name: "Wooden Roller Coaster",
        category: "rollercoaster",
        invented: true,
        is_stall: false,
        flat_track_type: null,
        footprint: null,
        special_elements: [],
        max_height: 40,
        min_drop_height: 10,
        min_num_drops: 2,
      },
    ];

    const matched = repo.listForPark(catalog, { category: "rollercoaster", search: "woodie" });
    expect(matched).toHaveLength(2);
    expect(matched[0].matched_ride?.object_index).toBe(3);

    const noWater = repo.listForPark(catalog, { category: "water" });
    expect(noWater).toHaveLength(0);
    expect(repo.listForPark(catalog, { max_width: 4 })).toHaveLength(0);
    expect(JsonRpcErrorCode.InvalidParams).toBe(-32602);
  });
});
