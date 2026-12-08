# AGENTS.md

Guidelines for coding agents working in `openrct2-agent-bridge` (`rct-agent-bridge/`).

## Hard Architectural Constraint

- **NEVER modify upstream `OpenRCT2/` C++ source code.** Everything in this repository targets the stock OpenRCT2 Plugin API (`v127`, TypeScript types from `OpenRCT2/distribution/scripting/openrct2.d.ts`) bundled into a single ES2022 plugin file (`dist/openrct2-agent-bridge.js`).

## Repository Layout

- `src/protocol/` — Pure, zero-runtime-dependency shared protocol modules: NDJSON JSON-RPC 2.0 framing (`jsonrpc.ts`), OpenRCT2 constants & coordinate/track-cursor math (`constants.ts`), coaster presets/auto-closing (`coasters.ts`), booth-slot geometry (`entrances.ts`), TD6/TD7 binary track design parser (`td6.ts`), generated RTD/track catalog (`openrct2-catalog.generated.ts`), and typed RPC method maps (`methods.ts`).
- `src/plugin/` — In-game OpenRCT2 plugin runtime (`index.ts`, `transport.ts`, `router.ts`, `config.ts`, `events.ts`, `ui.ts`, `helpers.ts`, `path-router.ts`, `path-connect.ts`, `track-placement.ts`, and domain RPC handlers under `src/plugin/handlers/`).
- `src/client/` — Node TCP NDJSON JSON-RPC 2.0 client (`tcp-client.ts`, `index.ts`).
- `src/mcp/` — Model Context Protocol (MCP) server (`server.ts`, `index.ts`) and prebuilt `.TD6`/`.TD7` loader (`prebuilt-designs.ts`).
- `src/cli/` — Developer CLI (`index.ts`, `npm run cli`).
- `scripts/` — Plugin esbuild bundler (`build-plugin.mjs`) and OpenRCT2 catalog generator (`generate-openrct2-catalog.mjs`).
- `tests/` — Vitest unit, mock-bridge, property-based (`fast-check`), and optional live OpenRCT2 E2E tests (`e2e-openrct2.test.ts`).

## Architecture & Design Conventions

Follow the existing modular separation and SOLID conventions across `src/`:

- **Pure Protocol vs. Game Runtime Separation (`src/protocol/` vs. `src/plugin/`):**
  Keep all coordinate math, track-cursor advancement, auto-closing algorithms, booth-slot solvers, binary TD6/TD7 decoding, and NDJSON framing pure inside `src/protocol/` (no global `map`/`park`/`context` references) so they remain fast and deterministic under unit and property-based tests.
- **Typed RPC Contract Single Source of Truth (`src/protocol/methods.ts` + `src/mcp/server.ts`):**
  Every new or changed RPC method must stay synchronized across:
  1. Handler implementation in `src/plugin/handlers/<domain>.ts` (registered via `src/plugin/router.ts`),
  2. Strict parameter & result types in `src/protocol/methods.ts`, and
  3. Zod tool schema & description in `src/mcp/server.ts`.
- **Policy & Mode Gating (`src/plugin/config.ts`):**
  Every read or write RPC handler must call `state.requireReadable()` or `state.requireWritable()` (and time-control handlers must respect `allowTimeControl`) rather than reading bridge flags ad hoc.
- **Safety Invariants & Guards (`src/plugin/path-router.ts`, `src/plugin/handlers/`):**
  - All ride-opening paths (`build_flat_ride`, `build_coaster`, `set_ride_status`) must honor `checkRideReachability()` (including multi-station checks and open-lake Boat Hire navigable return-loop checks).
  - Footpath bridges routed over water must clear at least `waterHeight + 16` so Boat Hire craft glide cleanly underneath.
  - All 1-call architectural builders (`build_station_building`, `build_ride_building`, `build_themed_structure`, `build_food_court`, `build_garden_plaza`) must keep walls grounded to terrain/water and attach roofs strictly flush to real supporting walls (zero floating roofs, walls, or rooftop finials).
  - Never pass raw palette colors (`0..31`) to `ridecreate` `colour1`/`colour2` (those are preset scheme indices `0..3`); apply custom track/vehicle colors afterward via `applyRideAppearance()`.
- **Generated Files:**
  Do not hand-edit `src/protocol/openrct2-catalog.generated.ts`; regenerate it via `scripts/generate-openrct2-catalog.mjs` when updating against a newer OpenRCT2 release.

## Tooling & Best Practices

This repository uses **Biome**, **TypeScript (`tsc`)**, **Vitest** (`@vitest/coverage-v8`), and **fast-check** (configured in `biome.json`, `package.json`, `tsconfig.json`, and `tsconfig.plugin.json`). Do not introduce `eslint`, `prettier`, or `jest`.

### 1. Linting & Formatting (Biome — TypeScript equivalent of Ruff)

Run Biome on all changed files (or the whole repository) before finishing:

```bash
npm run lint
npm run format:check
```

Use `npm run lint:fix` or `npm run format` to apply safe fixes, organized imports, and consistent formatting (120-char line width, 2-space indent, double quotes, semicolons).

### 2. Static Type Checking (TypeScript `tsc` — TypeScript equivalent of Pyright)

Strict type checking runs against **both** compilation targets (`tsconfig.plugin.json` for OpenRCT2 Plugin API `v127` and `tsconfig.json` for Node host/MCP/CLI):

```bash
npm run typecheck
```

- All newly created and refactored modules must pass **both** `typecheck:plugin` and `typecheck:host` with **0 errors**.
- Prefer explicit interfaces, discriminated unions, and `zod` schemas over `any` or untyped `Record<string, unknown>` casts.
- Narrow optional/nullable values explicitly instead of silencing errors with `@ts-ignore` or `@ts-expect-error`.

### 3. Building & Installing the Plugin Bundle

Whenever `src/plugin/` or `src/protocol/` changes, rebuild the esbuild plugin bundle and host JS output:

```bash
npm run build
```

To test against local OpenRCT2 (GUI or headless), copy `dist/openrct2-agent-bridge.js` into `~/Library/Application Support/OpenRCT2/plugin/openrct2-agent-bridge.js` (macOS) or the platform's OpenRCT2 `plugin/` directory.

### 4. Testing (Vitest, `@vitest/coverage-v8`, `fast-check`)

Vitest executes test files in parallel by default (equivalent to `pytest-xdist`) with native `async`/`await` support:

```bash
npm test
```

Check coverage with `@vitest/coverage-v8` (equivalent to `pytest-cov`):

```bash
npm run test:cov
```

- **Property-based tests (`fast-check` — TypeScript equivalent of Hypothesis):** Prefer `fc.assert(fc.property(...))` in `tests/` for pure geometry (`rotateCoordsXY`, `advanceTrackCursor`, `tileToWorld`/`worldToTile` roundtrips), track auto-closing invariants, booth-slot placement symmetry, TD6/TD7 RLE decoding, and NDJSON frame chunking/reassembly.
- **Isolation:** Keep `npm test` fast and deterministic without requiring a running OpenRCT2 instance (live OpenRCT2 tests belong in `tests/e2e-openrct2.test.ts` via `npm run test:e2e`).

## Definition of Done for Code Changes

Before committing or handing off changes:

1. `npm run lint` passes with **0 errors** on all touched files.
2. `npm run format:check` reports no formatting diffs on touched files.
3. `npm run typecheck` passes with **0 errors** across both plugin and host configs.
4. `npm run build` succeeds cleanly (and install `dist/openrct2-agent-bridge.js` to OpenRCT2's `plugin/` directory if plugin code changed).
5. `npm test` passes (plus `npm run test:e2e` or `rct-agent-py` headless E2E tests when changing in-game plugin handlers).
6. Never commit unrelated working-tree artifacts (`dist/`, `coverage/`, `.openrct2-user-data/`, `*.park`, `*.sv6`, `*.png`, `*.log`).
