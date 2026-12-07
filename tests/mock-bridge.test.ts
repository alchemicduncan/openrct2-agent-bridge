import * as fs from "node:fs";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it } from "vitest";
import { OpenRCT2Client, RpcClientError } from "../src/client/index.js";
import { createOpenRCT2McpServer } from "../src/mcp/server.js";
import {
  JsonRpcErrorCode,
  NdjsonLineParser,
  makeErrorResponse,
  makeSuccessResponse,
  serializeFrame,
  type JsonRpcRequest,
} from "../src/protocol/jsonrpc.js";

const PYTHON_IDENT_RE = /^[a-z_][a-z0-9_]*$/;

// Minimal 1x1 transparent PNG
const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64"
);

interface MockServerHandle {
  port: number;
  close: () => Promise<void>;
}

async function startMockBridge(
  handler: (req: JsonRpcRequest) => unknown | Promise<unknown>
): Promise<MockServerHandle> {
  const server = net.createServer((sock) => {
    sock.setEncoding("utf8");
    const parser = new NdjsonLineParser();
    sock.on("data", (chunk: string) => {
      for (const frame of parser.push(chunk)) {
        if (!frame.ok) continue;
        const req = frame.value as JsonRpcRequest;
        Promise.resolve(handler(req))
          .then((result) => {
            sock.write(serializeFrame(makeSuccessResponse(req.id, result)));
          })
          .catch((err: { code?: number; message?: string }) => {
            sock.write(
              serializeFrame(
                makeErrorResponse(
                  req.id,
                  err.code ?? JsonRpcErrorCode.InternalError,
                  err.message ?? "mock error"
                )
              )
            );
          });
      }
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const addr = server.address() as net.AddressInfo;
  return {
    port: addr.port,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

describe("OpenRCT2Client and MCP Server integration", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop()!;
      await fn();
    }
  });

  it("correlates concurrent TCP requests and surfaces bridge errors", async () => {
    const mock = await startMockBridge(async (req) => {
      if (req.method === "ping") {
        await new Promise((r) => setTimeout(r, 20));
        return {
          ok: true,
          api_version: 127,
          game_mode: "normal",
          paused: false,
          game_speed: 0,
          has_ui: true,
          bridge: {
            port: mock.port,
            mode: "enabled",
            auto_follow_camera: false,
            allow_time_control: false,
            allow_raw_actions: true,
          },
        };
      }
      if (req.method === "set_park_open") {
        throw { code: JsonRpcErrorCode.AgentReadOnly, message: "Agent Bridge is in Observe Only mode" };
      }
      return { echoed: req.method };
    });
    cleanups.push(() => mock.close());

    const client = new OpenRCT2Client({ port: mock.port });
    cleanups.push(() => client.close());

    const [p1, p2] = await Promise.all([
      client.invoke("ping", {}),
      client.invokeDynamic("custom_fast", {}),
    ]);
    expect(p1.api_version).toBe(127);
    expect(p1.bridge.auto_follow_camera).toBe(false);
    expect(p2).toEqual({ echoed: "custom_fast" });

    await expect(client.invoke("set_park_open", { open: true })).rejects.toThrow(RpcClientError);
  });

  it("exposes Python snake_case MCP tools and returns base64 PNG from capture_view", async () => {
    const tempUserData = fs.mkdtempSync(path.join(os.tmpdir(), "openrct2-mcp-test-"));
    fs.mkdirSync(path.join(tempUserData, "screenshot"), { recursive: true });
    cleanups.push(() => fs.rmSync(tempUserData, { recursive: true, force: true }));

    const mock = await startMockBridge((req) => {
      if (req.method === "capture_image") {
        const filename = "test-shot.png";
        fs.writeFileSync(path.join(tempUserData, "screenshot", filename), TINY_PNG);
        return {
          filename,
          tile_x: 15,
          tile_y: 20,
          width: 640,
          height: 480,
          zoom: 0,
          rotation: 0,
        };
      }
      if (req.method === "ping") {
        return {
          ok: true,
          api_version: 127,
          game_mode: "normal",
          paused: false,
          game_speed: 0,
          has_ui: true,
          bridge: {
            port: mock.port,
            mode: "enabled",
            auto_follow_camera: false,
            allow_time_control: false,
            allow_raw_actions: true,
          },
        };
      }
      return { ok: true };
    });
    cleanups.push(() => mock.close());

    const { server, client } = createOpenRCT2McpServer({
      port: mock.port,
      userDataPath: tempUserData,
    });
    cleanups.push(() => client.close());

    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const mcpClient = new Client({ name: "test-mcp-client", version: "0.1.0" });
    await Promise.all([server.connect(serverTransport), mcpClient.connect(clientTransport)]);
    cleanups.push(async () => {
      await mcpClient.close();
      await server.close();
    });

    const listed = await mcpClient.listTools();
    const toolNames = new Set(listed.tools.map((t) => t.name));
    expect(listed.tools.length).toBeGreaterThan(40);
    for (const required of [
      "build_coaster",
      "place_track_sequence",
      "place_small_scenery",
      "place_scenery_batch",
      "place_large_scenery",
      "place_wall",
      "clear_scenery",
      "list_available_surfaces",
      "raise_land",
      "lower_land",
      "smooth_land",
      "flatten_land",
      "paint_surface",
      "raise_water",
      "lower_water",
      "hire_staff",
      "set_staff_patrol",
      "set_staff_orders",
    ]) {
      expect(toolNames.has(required), `Missing expected MCP tool: ${required}`).toBe(true);
    }

    // Every MCP tool name and every parameter name MUST be a valid Python snake_case identifier (AGY SDK FastMCP requirement)
    for (const tool of listed.tools) {
      expect(tool.name, `Tool name '${tool.name}' must be snake_case`).toMatch(PYTHON_IDENT_RE);
      const props = (tool.inputSchema as { properties?: Record<string, unknown> }).properties ?? {};
      for (const paramName of Object.keys(props)) {
        expect(paramName, `Param '${tool.name}.${paramName}' must be snake_case`).toMatch(PYTHON_IDENT_RE);
      }
    }

    const pingResult = await mcpClient.callTool({ name: "ping_openrct2", arguments: {} });
    expect(pingResult.isError).toBeFalsy();
    const pingText = (pingResult.content as Array<{ type: string; text?: string }>)[0].text ?? "";
    expect(JSON.parse(pingText).api_version).toBe(127);

    const shotResult = await mcpClient.callTool({
      name: "capture_view",
      arguments: { tile_x: 15, tile_y: 20, width: 640, height: 480 },
    });
    expect(shotResult.isError).toBeFalsy();
    const blocks = shotResult.content as Array<{
      type: string;
      mimeType?: string;
      data?: string;
      text?: string;
    }>;
    expect(blocks[0].type).toBe("image");
    expect(blocks[0].mimeType).toBe("image/png");
    expect(Buffer.from(blocks[0].data ?? "", "base64").equals(TINY_PNG)).toBe(true);
  });
});
