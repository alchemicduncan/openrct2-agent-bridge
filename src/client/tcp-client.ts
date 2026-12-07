import * as net from "node:net";
import { DEFAULT_BRIDGE_HOST, DEFAULT_BRIDGE_PORT } from "../protocol/constants.js";
import {
  NdjsonLineParser,
  serializeFrame,
  type JsonRpcError,
  type JsonRpcResponse,
} from "../protocol/jsonrpc.js";

export interface TcpClientOptions {
  host?: string;
  port?: number;
  timeoutMs?: number;
}

export class RpcClientError extends Error {
  readonly code: number;
  readonly data?: unknown;

  constructor(err: JsonRpcError) {
    super(err.message);
    this.name = "RpcClientError";
    this.code = err.code;
    this.data = err.data;
  }
}

interface PendingCall {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export class JsonRpcTcpClient {
  readonly host: string;
  readonly port: number;
  readonly timeoutMs: number;

  private socket: net.Socket | null = null;
  private connectingPromise: Promise<net.Socket> | null = null;
  private parser = new NdjsonLineParser();
  private nextId = 1;
  private pending = new Map<number | string, PendingCall>();

  constructor(options: TcpClientOptions = {}) {
    this.host = options.host ?? DEFAULT_BRIDGE_HOST;
    this.port = options.port ?? DEFAULT_BRIDGE_PORT;
    this.timeoutMs = options.timeoutMs ?? 30_000;
  }

  async connect(): Promise<void> {
    await this.ensureConnected();
  }

  close(): void {
    if (this.socket) {
      this.socket.destroy();
      this.socket = null;
    }
    this.connectingPromise = null;
    this.parser.reset();
    this.rejectAllPending(new Error("TCP client closed"));
  }

  async call<R = unknown>(
    method: string,
    params: Record<string, unknown> = {},
    timeoutMs?: number
  ): Promise<R> {
    const sock = await this.ensureConnected();
    const id = this.nextId++;
    const effectiveTimeout = timeoutMs ?? this.timeoutMs;

    return new Promise<R>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`RPC call '${method}' timed out after ${effectiveTimeout}ms`));
      }, effectiveTimeout);

      this.pending.set(id, {
        resolve: resolve as (v: unknown) => void,
        reject,
        timer,
      });

      const payload = serializeFrame({ jsonrpc: "2.0", id, method, params });
      sock.write(payload, "utf8", (err) => {
        if (err) {
          const entry = this.pending.get(id);
          if (entry) {
            clearTimeout(entry.timer);
            this.pending.delete(id);
            entry.reject(err);
          }
        }
      });
    });
  }

  private async ensureConnected(): Promise<net.Socket> {
    if (this.socket && !this.socket.destroyed && this.socket.writable) {
      return this.socket;
    }
    if (this.connectingPromise) {
      return this.connectingPromise;
    }

    this.connectingPromise = new Promise<net.Socket>((resolve, reject) => {
      const sock = net.createConnection({ host: this.host, port: this.port });
      sock.setNoDelay(true);
      sock.setEncoding("utf8");

      const onErrorBeforeConnect = (err: Error) => {
        this.connectingPromise = null;
        reject(
          new Error(
            `Failed to connect to OpenRCT2 Agent Bridge at ${this.host}:${this.port}: ${err.message}`
          )
        );
      };

      sock.once("error", onErrorBeforeConnect);
      sock.once("connect", () => {
        sock.off("error", onErrorBeforeConnect);
        this.socket = sock;
        this.parser.reset();
        this.connectingPromise = null;

        sock.on("data", (chunk: string) => {
          const frames = this.parser.push(chunk);
          for (const frame of frames) {
            if (!frame.ok) continue;
            this.handleResponse(frame.value as JsonRpcResponse);
          }
        });

        sock.on("error", (err) => {
          this.socket = null;
          this.rejectAllPending(err);
        });

        sock.on("close", () => {
          if (this.socket === sock) {
            this.socket = null;
          }
          this.rejectAllPending(new Error("Connection to OpenRCT2 Agent Bridge closed"));
        });

        resolve(sock);
      });
    });

    return this.connectingPromise;
  }

  private handleResponse(resp: JsonRpcResponse): void {
    if (!resp || resp.id === null || resp.id === undefined) return;
    const entry = this.pending.get(resp.id);
    if (!entry) return;
    clearTimeout(entry.timer);
    this.pending.delete(resp.id);

    if ("error" in resp) {
      entry.reject(new RpcClientError(resp.error));
    } else {
      entry.resolve(resp.result);
    }
  }

  private rejectAllPending(err: Error): void {
    for (const [, entry] of this.pending) {
      clearTimeout(entry.timer);
      entry.reject(err);
    }
    this.pending.clear();
  }
}
