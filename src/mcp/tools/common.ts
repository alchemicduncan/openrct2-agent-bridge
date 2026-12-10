import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { OpenRCT2Client } from "../../client/index.js";
import type { BridgeMethodMap, BridgeMethodName } from "../../protocol/methods.js";
import type { PrebuiltTrackRepository } from "../prebuilt-designs.js";

export interface TextToolResult {
  [x: string]: unknown;
  isError?: boolean;
  content: Array<{ type: "text"; text: string }>;
}

export function jsonText(value: unknown): TextToolResult {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }],
  };
}

export function errorText(err: unknown): TextToolResult {
  const msg = err instanceof Error ? err.message : String(err);
  return {
    isError: true,
    content: [{ type: "text" as const, text: `Error: ${msg}` }],
  };
}

export interface ToolRegistrarContext {
  server: McpServer;
  client: OpenRCT2Client;
  prebuiltRepo: PrebuiltTrackRepository;
  callBridge: <M extends BridgeMethodName>(
    method: M,
    params: BridgeMethodMap[M]["params"],
    timeoutMs?: number
  ) => Promise<TextToolResult>;
}

export type ToolRegistrar = (ctx: ToolRegistrarContext) => void;

export function createToolRegistrarContext(
  server: McpServer,
  client: OpenRCT2Client,
  prebuiltRepo: PrebuiltTrackRepository
): ToolRegistrarContext {
  async function callBridge<M extends BridgeMethodName>(
    method: M,
    params: BridgeMethodMap[M]["params"],
    timeoutMs?: number
  ): Promise<TextToolResult> {
    try {
      const res = await client.invoke(method, params, timeoutMs);
      return jsonText(res);
    } catch (err) {
      return errorText(err);
    }
  }

  return { server, client, prebuiltRepo, callBridge };
}
