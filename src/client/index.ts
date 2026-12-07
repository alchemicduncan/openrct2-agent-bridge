import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { BridgeMethodMap, BridgeMethodName, CaptureImageResult } from "../protocol/methods.js";
import { JsonRpcTcpClient, RpcClientError, type TcpClientOptions } from "./tcp-client.js";

export { JsonRpcTcpClient, RpcClientError };
export type { TcpClientOptions };

export interface OpenRCT2ClientOptions extends TcpClientOptions {
  userDataPath?: string;
}

export function defaultOpenRCT2UserDataPath(): string {
  if (process.env.OPENRCT2_USER_DATA_PATH) {
    return process.env.OPENRCT2_USER_DATA_PATH;
  }
  const platform = os.platform();
  if (platform === "darwin") {
    return path.join(os.homedir(), "Library", "Application Support", "OpenRCT2");
  }
  if (platform === "win32") {
    return path.join(os.homedir(), "Documents", "OpenRCT2");
  }
  const xdg = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config");
  return path.join(xdg, "OpenRCT2");
}

export class OpenRCT2Client {
  readonly rpc: JsonRpcTcpClient;
  readonly userDataPath: string;

  constructor(options: OpenRCT2ClientOptions = {}) {
    this.rpc = new JsonRpcTcpClient(options);
    this.userDataPath = options.userDataPath ?? defaultOpenRCT2UserDataPath();
  }

  async connect(): Promise<void> {
    await this.rpc.connect();
  }

  close(): void {
    this.rpc.close();
  }

  async invoke<M extends BridgeMethodName>(
    method: M,
    params: BridgeMethodMap[M]["params"] = {} as BridgeMethodMap[M]["params"],
    timeoutMs?: number
  ): Promise<BridgeMethodMap[M]["result"]> {
    return this.rpc.call<BridgeMethodMap[M]["result"]>(
      method,
      params as Record<string, unknown>,
      timeoutMs
    );
  }

  async invokeDynamic(
    method: string,
    params: Record<string, unknown> = {},
    timeoutMs?: number
  ): Promise<unknown> {
    return this.rpc.call(method, params, timeoutMs);
  }

  resolveScreenshotPath(filename: string): string {
    return path.join(this.userDataPath, "screenshot", filename);
  }

  async captureImageBuffer(
    params: BridgeMethodMap["capture_image"]["params"] = {}
  ): Promise<{ meta: CaptureImageResult; filePath: string; buffer: Buffer }> {
    const meta = await this.invoke("capture_image", params);
    const filePath = this.resolveScreenshotPath(meta.filename);
    const buffer = fs.readFileSync(filePath);
    return { meta, filePath, buffer };
  }
}
