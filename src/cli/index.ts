#!/usr/bin/env node
import { OpenRCT2Client } from "../client/index.js";
import { DEFAULT_BRIDGE_HOST, DEFAULT_BRIDGE_PORT } from "../protocol/constants.js";

function usage(): void {
  console.log(`Usage: rct [--host 127.0.0.1] [--port 9876] [--user-data-path DIR] <command> [args]

Commands:
  ping                           Check bridge connectivity & menu permissions
  status                         Get game mode, date, speed, bridge policy
  park                           Get park & scenario summary
  finances                       Get monthly expenditure & revenue history
  research                       Get research status & item lists
  overview                       Get map size, entrances, owned bounds
  map <x> <y> <w> <h> [full]     Inspect a tile region + ASCII minimap
  buildable <w> <h>              Find clear buildable land rectangles
  catalog [stalls|flat|paths]    List available rides, stalls, or paths
  rides                          List all built rides & stalls
  staff                          List all staff members
  guests [filter]                Get guest summary (or list filtered guests)
  events [since_seq]             Poll buffered game events
  capture [tile_x tile_y]        Capture an offscreen PNG screenshot
  step <ticks|days> <count>      Step simulation (when time control enabled)
  raw <action> <jsonArgs>        Execute raw OpenRCT2 GameAction
  query <action> <jsonArgs>      Dry-run query raw OpenRCT2 GameAction
  call <rpcMethod> [jsonParams]  Call any bridge JSON-RPC method directly`);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  let host = process.env.OPENRCT2_BRIDGE_HOST ?? DEFAULT_BRIDGE_HOST;
  let port = process.env.OPENRCT2_BRIDGE_PORT
    ? Number.parseInt(process.env.OPENRCT2_BRIDGE_PORT, 10)
    : DEFAULT_BRIDGE_PORT;
  let userDataPath = process.env.OPENRCT2_USER_DATA_PATH;

  const rest: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--host" && args[i + 1]) {
      host = args[++i];
    } else if (a === "--port" && args[i + 1]) {
      port = Number.parseInt(args[++i], 10);
    } else if (a === "--user-data-path" && args[i + 1]) {
      userDataPath = args[++i];
    } else if (a === "-h" || a === "--help") {
      usage();
      return;
    } else {
      rest.push(a);
    }
  }

  const cmd = rest[0];
  if (!cmd) {
    usage();
    process.exitCode = 1;
    return;
  }

  const client = new OpenRCT2Client({ host, port, userDataPath });
  try {
    let output: unknown;
    switch (cmd) {
      case "ping":
        output = await client.invoke("ping", {});
        break;
      case "status":
        output = await client.invoke("get_game_status", {});
        break;
      case "park":
        output = await client.invoke("get_park_summary", {});
        break;
      case "finances":
        output = await client.invoke("get_finances", {});
        break;
      case "research":
        output = await client.invoke("get_research", {});
        break;
      case "overview":
        output = await client.invoke("get_map_overview", {});
        break;
      case "map": {
        const x = Number.parseInt(rest[1] ?? "0", 10);
        const y = Number.parseInt(rest[2] ?? "0", 10);
        const width = Number.parseInt(rest[3] ?? "16", 10);
        const height = Number.parseInt(rest[4] ?? "16", 10);
        const detail = rest[5] === "full" ? "full" : "compact";
        output = await client.invoke("get_map_region", { x, y, width, height, detail });
        break;
      }
      case "buildable": {
        const width = Number.parseInt(rest[1] ?? "3", 10);
        const height = Number.parseInt(rest[2] ?? "3", 10);
        output = await client.invoke("find_buildable_area", { width, height });
        break;
      }
      case "catalog": {
        const kind = rest[1];
        if (kind === "paths") {
          output = await client.invoke("list_available_paths", {});
        } else if (kind === "stalls") {
          output = await client.invoke("list_available_rides", { stalls_only: true });
        } else if (kind === "flat") {
          output = await client.invoke("list_available_rides", { flat_rides_only: true });
        } else {
          output = await client.invoke("list_available_rides", {});
        }
        break;
      }
      case "rides":
        output = await client.invoke("list_rides", {});
        break;
      case "staff":
        output = await client.invoke("list_staff", {});
        break;
      case "guests":
        if (rest[1]) {
          output = await client.invoke("list_guests", {
            filter: rest[1] as "all" | "lost" | "hungry" | "thirsty" | "nauseous" | "unhappy",
          });
        } else {
          output = await client.invoke("get_guest_summary", {});
        }
        break;
      case "events":
        output = await client.invoke("get_events", {
          since_seq: rest[1] ? Number.parseInt(rest[1], 10) : 0,
        });
        break;
      case "capture": {
        const params: Record<string, unknown> = {};
        if (rest[1] && rest[2]) {
          params.tile_x = Number.parseInt(rest[1], 10);
          params.tile_y = Number.parseInt(rest[2], 10);
        }
        const meta = await client.invoke("capture_image", params);
        output = { ...meta, file_path: client.resolveScreenshotPath(meta.filename) };
        break;
      }
      case "step": {
        const unit = rest[1] ?? "ticks";
        const count = Number.parseInt(rest[2] ?? "40", 10);
        output = await client.invoke(
          "step_simulation",
          unit === "days" ? { days: count } : { ticks: count },
          120_000
        );
        break;
      }
      case "raw":
        output = await client.invoke("execute_action", {
          action: rest[1] ?? "",
          args: rest[2] ? JSON.parse(rest[2]) : {},
        });
        break;
      case "query":
        output = await client.invoke("query_action", {
          action: rest[1] ?? "",
          args: rest[2] ? JSON.parse(rest[2]) : {},
        });
        break;
      case "call":
        output = await client.invokeDynamic(rest[1] ?? "", rest[2] ? JSON.parse(rest[2]) : {});
        break;
      default:
        console.error(`Unknown command: ${cmd}`);
        usage();
        process.exitCode = 1;
        return;
    }
    console.log(JSON.stringify(output, null, 2));
  } finally {
    client.close();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
