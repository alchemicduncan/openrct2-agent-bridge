import {
  JsonRpcErrorCode,
  NdjsonLineParser,
  makeErrorResponse,
  makeSuccessResponse,
  serializeFrame,
  type JsonRpcRequest,
} from "../protocol/jsonrpc.js";
import { BridgeRpcError, type BridgeState } from "./config.js";

export type RpcHandler = (
  method: string,
  params: Record<string, unknown>
) => Promise<unknown> | unknown;

export class TcpBridgeServer {
  private listener: Listener | null = null;
  private clients = new Set<Socket>();
  private readonly state: BridgeState;
  private readonly dispatch: RpcHandler;

  constructor(state: BridgeState, dispatch: RpcHandler) {
    this.state = state;
    this.dispatch = dispatch;
  }

  start(): void {
    if (this.listener !== null) return;
    const port = this.state.getConfig().port;
    try {
      const server = network.createListener();
      server.on("connection", (conn) => {
        this.handleConnection(conn);
      });
      server.listen(port, "127.0.0.1");
      this.listener = server;
      console.log(`[AgentBridge] Listening on 127.0.0.1:${port} (mode=${this.state.getConfig().mode})`);
    } catch (err) {
      console.log(`[AgentBridge] Failed to listen on 127.0.0.1:${port}: ${err}`);
    }
  }

  stop(): void {
    for (const conn of this.clients) {
      try {
        conn.destroy({});
      } catch {
        // ignore close error
      }
    }
    this.clients.clear();
    this.state.setConnectedClients(0);

    if (this.listener !== null) {
      try {
        this.listener.close();
      } catch {
        // ignore close error
      }
      this.listener = null;
      console.log("[AgentBridge] TCP listener stopped");
    }
  }

  isListening(): boolean {
    return this.listener !== null;
  }

  private handleConnection(conn: Socket): void {
    this.clients.add(conn);
    this.state.setConnectedClients(this.clients.size);
    try {
      conn.setNoDelay(true);
    } catch {
      // ignore if unsupported
    }

    const parser = new NdjsonLineParser();

    conn.on("data", (chunk: string) => {
      const frames = parser.push(chunk);
      for (const frame of frames) {
        if (!frame.ok) {
          this.safeWrite(
            conn,
            serializeFrame(
              makeErrorResponse(null, JsonRpcErrorCode.ParseError, `JSON parse error: ${frame.error}`)
            )
          );
          continue;
        }
        void this.handleRequest(conn, frame.value);
      }
    });

    conn.on("close", () => {
      this.clients.delete(conn);
      this.state.setConnectedClients(this.clients.size);
    });

    conn.on("error", () => {
      this.clients.delete(conn);
      this.state.setConnectedClients(this.clients.size);
    });
  }

  private async handleRequest(conn: Socket, raw: unknown): Promise<void> {
    if (typeof raw !== "object" || raw === null) {
      this.safeWrite(
        conn,
        serializeFrame(makeErrorResponse(null, JsonRpcErrorCode.InvalidRequest, "Request must be an object"))
      );
      return;
    }

    const req = raw as Partial<JsonRpcRequest>;
    const id = req.id !== undefined && (typeof req.id === "number" || typeof req.id === "string") ? req.id : null;

    if (req.jsonrpc !== "2.0" || typeof req.method !== "string") {
      this.safeWrite(
        conn,
        serializeFrame(makeErrorResponse(id, JsonRpcErrorCode.InvalidRequest, "Invalid JSON-RPC 2.0 request"))
      );
      return;
    }

    const params =
      req.params && typeof req.params === "object" && !Array.isArray(req.params)
        ? (req.params as Record<string, unknown>)
        : {};

    try {
      const result = await this.dispatch(req.method, params);
      this.safeWrite(conn, serializeFrame(makeSuccessResponse(id, result)));
    } catch (err) {
      if (err instanceof BridgeRpcError) {
        this.safeWrite(conn, serializeFrame(makeErrorResponse(id, err.code, err.message, err.data)));
      } else {
        const message = err instanceof Error ? err.message : String(err);
        this.safeWrite(conn, serializeFrame(makeErrorResponse(id, JsonRpcErrorCode.InternalError, message)));
      }
    }
  }

  private safeWrite(conn: Socket, payload: string): void {
    if (!this.clients.has(conn)) return;
    try {
      // Note: OpenRCT2 ScSocket::write returns true on partial write, false on complete write.
      conn.write(payload);
    } catch {
      this.clients.delete(conn);
      this.state.setConnectedClients(this.clients.size);
    }
  }
}
