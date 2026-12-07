export type JsonRpcId = number | string;

export interface JsonRpcRequest<P = Record<string, unknown>> {
  jsonrpc: "2.0";
  id: JsonRpcId;
  method: string;
  params?: P;
}

export interface JsonRpcError {
  code: number;
  message: string;
  data?: unknown;
}

export interface JsonRpcSuccessResponse<R = unknown> {
  jsonrpc: "2.0";
  id: JsonRpcId | null;
  result: R;
}

export interface JsonRpcErrorResponse {
  jsonrpc: "2.0";
  id: JsonRpcId | null;
  error: JsonRpcError;
}

export type JsonRpcResponse<R = unknown> =
  | JsonRpcSuccessResponse<R>
  | JsonRpcErrorResponse;

export const JsonRpcErrorCode = {
  ParseError: -32700,
  InvalidRequest: -32600,
  MethodNotFound: -32601,
  InvalidParams: -32602,
  InternalError: -32603,
  // Bridge-specific application error codes (-32000..-32099)
  AgentDisabled: -32001,
  AgentReadOnly: -32002,
  TimeControlDisabled: -32003,
  RawActionsDisabled: -32004,
  GameActionFailed: -32010,
  NotInPark: -32011,
  Busy: -32012,
} as const;

export function makeSuccessResponse<R>(
  id: JsonRpcId | null,
  result: R
): JsonRpcSuccessResponse<R> {
  return { jsonrpc: "2.0", id, result };
}

export function makeErrorResponse(
  id: JsonRpcId | null,
  code: number,
  message: string,
  data?: unknown
): JsonRpcErrorResponse {
  const error: JsonRpcError = data === undefined ? { code, message } : { code, message, data };
  return { jsonrpc: "2.0", id, error };
}

export function serializeFrame(payload: unknown): string {
  return JSON.stringify(payload) + "\n";
}

/**
 * Pure NDJSON line framer with zero Node dependencies (runs in QuickJS-NG and Node).
 * Handles arbitrary TCP chunk splits, coalesced multi-line packets, and CRLF endings.
 */
export class NdjsonLineParser {
  private buffer = "";
  private readonly maxLineBytes: number;

  constructor(maxLineBytes = 4 * 1024 * 1024) {
    this.maxLineBytes = maxLineBytes;
  }

  push(chunk: string): Array<{ ok: true; value: unknown } | { ok: false; raw: string; error: string }> {
    this.buffer += chunk;
    const frames: Array<{ ok: true; value: unknown } | { ok: false; raw: string; error: string }> = [];

    let newlineIndex = this.buffer.indexOf("\n");
    while (newlineIndex !== -1) {
      let line = this.buffer.slice(0, newlineIndex);
      this.buffer = this.buffer.slice(newlineIndex + 1);
      if (line.endsWith("\r")) {
        line = line.slice(0, -1);
      }
      if (line.length > 0) {
        try {
          frames.push({ ok: true, value: JSON.parse(line) });
        } catch (err) {
          frames.push({
            ok: false,
            raw: line.slice(0, 256),
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
      newlineIndex = this.buffer.indexOf("\n");
    }

    if (this.buffer.length > this.maxLineBytes) {
      const overflowRaw = this.buffer.slice(0, 256);
      this.buffer = "";
      frames.push({
        ok: false,
        raw: overflowRaw,
        error: `NDJSON line exceeded max buffer size (${this.maxLineBytes} bytes)`,
      });
    }

    return frames;
  }

  reset(): void {
    this.buffer = "";
  }
}
