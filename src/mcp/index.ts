#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { DEFAULT_BRIDGE_HOST, DEFAULT_BRIDGE_PORT } from "../protocol/constants.js";
import { createOpenRCT2McpServer } from "./server.js";

function parseArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && process.argv[idx + 1]) {
    return process.argv[idx + 1];
  }
  return undefined;
}

const host = parseArg("--host") ?? process.env.OPENRCT2_BRIDGE_HOST ?? DEFAULT_BRIDGE_HOST;
const portStr = parseArg("--port") ?? process.env.OPENRCT2_BRIDGE_PORT;
const port = portStr ? Number.parseInt(portStr, 10) : DEFAULT_BRIDGE_PORT;
const userDataPath = parseArg("--user-data-path") ?? process.env.OPENRCT2_USER_DATA_PATH;

const { server, client } = createOpenRCT2McpServer({ host, port, userDataPath });
const transport = new StdioServerTransport();

process.on("SIGINT", () => {
  client.close();
  process.exit(0);
});
process.on("SIGTERM", () => {
  client.close();
  process.exit(0);
});

await server.connect(transport);
