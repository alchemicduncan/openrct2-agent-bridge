# OpenRCT2 Agent Bridge

A pure stock OpenRCT2 Plugin API (`v127`) bridge and Model Context Protocol (MCP) server exposing **90+ first-class tools** for autonomous AI park design and management — with **zero modifications to OpenRCT2 C++ code**.

## Features
- **Stock OpenRCT2 Plugin (`dist/openrct2-agent-bridge.js`)**: Runs in-process inside OpenRCT2 with an in-game Agent Bridge control menu (Enabled / Observe Only / Disabled, Pause/Speed permissions).
- **Full OpenRCT2 Catalog**: Auto-generated catalog covering all **350 `TrackElemType`s**, **90 `TrackGroup`s**, **94 `RideType`s**, and **37 `RideMode`s**.
- **Pre-Built `.TD6`/`.TD7` Track Designs**: Pure TypeScript Sawyer RLE parser (`list_prebuilt_track_designs`, `place_prebuilt_track_design`) placing real RCT1/RCT2 pre-built coasters and tracked rides with zero-collision auto-spot search.
- **3D Auto-Closing Coaster Builder (`build_coaster`)**: Supports rich archetypes and custom track sequences (vertical loops, corkscrews, zero-G rolls, 60°/90° drops, banked helices, S-bends, on-ride photos, block brakes), automatic multi-train configuration, upfront zero-loss budget checks, and collision-free `auto_relocate`.
- **Smart Footpath Theming & 3D Path Router (`connect_footpath`, `audit_park_hygiene`, `cleanup_stranded_paths`)**: Exact `FOOTPATH_ENTRY_FLAG_IS_QUEUE` detection, zone path/railing inheritance, 3D A\* ramp & bridge routing, double-wide (2×2) avoidance, and stranded-path cleanup.
- **Full Park Control**: Ride settings, music catalog (`list_available_music`), landscaping & water, cohesive biome-aware theming (`decorate_ride`), staff patrols, finances, research, marketing, and viewport screenshots (`capture_view`).

## Quick Start
```bash
npm install
npm run build
npm test
```

Copy `dist/openrct2-agent-bridge.js` into your OpenRCT2 `plugin/` directory and register the MCP server (`node dist/mcp/index.js`).

## Related Repos
- [`rct-agent-py`](https://github.com/alchemicduncan/rct-agent-py) — Python async/sync client, Pydantic models, and live real-time agent runner.
- [`openrct2-agent-skills`](https://github.com/alchemicduncan/openrct2-agent-skills) — 12 modular gameplay, coaster design, theming, path engineering, and QA skills.
