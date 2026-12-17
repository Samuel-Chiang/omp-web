import { OmpProtocolError, OmpRpcError } from "./errors.ts";
import { OmpJsonlDecoder } from "./rpc-framing.ts";
import { parseReadyFrame, type OmpObject, type OmpReadyFrame } from "./types.ts";

export interface OmpRpcTransport {
  write(data: string): void;
  close(): Promise<void>;
  onData(listener: (chunk: Uint8Array) => void): () => void;
  onExit(listener: (error?: Error) => void): () => void;
}

export interface OmpRequestOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface OmpRpcCommandInput extends OmpObject {
  type: string;
}

interface PendingRequest<T> {
  resolve: (value: T) => void;
  reject: (error: unknown) => void;
  cleanup: () => void;
}

interface ReadyWaiter {
  resolve: (ready: OmpReadyFrame) => void;
  reject: (error: unknown) => void;
}

type EventListener = (event: OmpObject) => void;

export class OmpRpcClient {
  private readonly decoder = new OmpJsonlDecoder();
  private readonly pending = new Map<string, PendingRequest<unknown>>();
  private readonly eventListeners = new Set<EventListener>();
  private ready?: OmpReadyFrame;
  private readyWaiter?: ReadyWaiter;
  private startPromise?: Promise<OmpReadyFrame>;
  private closePromise?: Promise<void>;
  private nextId = 1;
  private failed?: Error;
  private readonly unsubscribeData: () => void;
  private readonly unsubscribeExit: () => void;
  private readonly transport: OmpRpcTransport;

  constructor(transport: OmpRpcTransport) {
    this.transport = transport;
    this.unsubscribeData = transport.onData((chunk) => this.handleData(chunk));
    this.unsubscribeExit = transport.onExit((error) => this.handleExit(error));
  }

  start(readyTimeoutMs = 15_000): Promise<OmpReadyFrame> {
    if (!this.startPromise) this.startPromise = this.startInner(readyTimeoutMs);
    return this.startPromise;
  }

  private async startInner(readyTimeoutMs: number): Promise<OmpReadyFrame> {
    const ready = this.ready ?? await new Promise<OmpReadyFrame>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.fail(new OmpProtocolError("Timed out waiting for the OMP ready frame"));
      }, readyTimeoutMs);
      this.readyWaiter = {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      };
    });

    if (ready.supportedProtocolVersions.includes(2)) {
      await this.requestNow({ type: "negotiate_protocol", protocolVersion: 2 });
    }
    return ready;
  }

  async request<T = unknown>(command: OmpRpcCommandInput, options: OmpRequestOptions = {}): Promise<T> {
    await this.start();
    return this.requestNow(command, options);
  }

  private requestNow<T = unknown>(command: OmpRpcCommandInput, options: OmpRequestOptions = {}): Promise<T> {
    if (this.failed) return Promise.reject(this.failed);
    if (this.closePromise) return Promise.reject(new OmpProtocolError("OMP RPC client is closed"));
    if (options.signal?.aborted) return Promise.reject(new OmpRpcError("OMP request was aborted", { command: command.type }));

    const id = `omp-${this.nextId++}`;
    const timeoutMs = options.timeoutMs ?? 30_000;
    return new Promise<T>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const onAbort = () => {
        this.pending.delete(id);
        cleanup();
        reject(new OmpRpcError("OMP request was aborted", { command: command.type, requestId: id }));
      };
      const cleanup = () => {
        if (timer) clearTimeout(timer);
        options.signal?.removeEventListener("abort", onAbort);
      };

      if (timeoutMs > 0) {
        timer = setTimeout(() => {
          this.pending.delete(id);
          cleanup();
          reject(new OmpRpcError(`OMP request timed out: ${command.type}`, { command: command.type, requestId: id }));
        }, timeoutMs);
      }
      options.signal?.addEventListener("abort", onAbort, { once: true });
      this.pending.set(id, { resolve: resolve as (value: unknown) => void, reject, cleanup });

      try {
        this.write({ ...command, id });
      } catch (error) {
        this.pending.delete(id);
        cleanup();
        reject(error);
        this.fail(error);
      }
    });
  }

  respondToUi(id: string, response: Omit<import("./types.ts").OmpUiResponse, "type" | "id">): void {
    this.write({ type: "extension_ui_response", id, ...response });
  }

  onEvent(listener: EventListener): () => void {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  isClosed(): boolean {
    return this.failed !== undefined || this.closePromise !== undefined;
  }

  close(): Promise<void> {
    if (!this.closePromise) {
      this.closePromise = (async () => {
        try {
          await this.transport.close();
        } finally {
          this.unsubscribeData();
          this.unsubscribeExit();
          this.failPending(new OmpProtocolError("OMP RPC client was closed"));
        }
      })();
    }
    return this.closePromise;
  }

  private write(message: OmpObject): void {
    this.transport.write(`${JSON.stringify(message)}\n`);
  }

  private handleData(chunk: Uint8Array): void {
    if (this.failed) return;
    try {
      for (const frame of this.decoder.push(chunk)) this.handleFrame(frame);
    } catch (error) {
      this.fail(error);
    }
  }

  private handleFrame(frame: OmpObject): void {
    if (!this.ready) {
      try {
        this.ready = parseReadyFrame(frame);
        this.decoder.setMaxLineBytes(this.ready.maxFrameBytes);
        this.decoder.setMaxReassembledBytes(this.ready.maxReassembledFrameBytes);
        const waiter = this.readyWaiter;
        this.readyWaiter = undefined;
        waiter?.resolve(this.ready);
      } catch (error) {
        this.fail(error instanceof Error
          ? new OmpProtocolError(error.message, { cause: error })
          : error);
      }
      return;
    }

    if (frame.type === "response") {
      this.handleResponse(frame);
      return;
    }
    for (const listener of this.eventListeners) listener(frame);
  }

  private handleResponse(frame: OmpObject): void {
    if (typeof frame.id !== "string") {
      for (const listener of this.eventListeners) listener(frame);
      return;
    }
    const pending = this.pending.get(frame.id);
    if (!pending) return;

    this.pending.delete(frame.id);
    pending.cleanup();
    if (frame.success === true) {
      pending.resolve(frame.data);
      return;
    }
    const error = typeof frame.error === "string" ? frame.error : "OMP command failed";
    pending.reject(new OmpRpcError(error, {
      code: typeof frame.code === "string" ? frame.code : undefined,
      command: typeof frame.command === "string" ? frame.command : undefined,
      requestId: frame.id,
    }));
  }

  private handleExit(error?: Error): void {
    if (this.failed) return;
    const failure = error ?? new OmpProtocolError("OMP RPC process exited");
    this.fail(failure);
  }

  private fail(error: unknown): void {
    if (this.failed) return;
    const failure = error instanceof Error ? error : new OmpProtocolError(String(error));
    this.failed = failure;
    this.readyWaiter?.reject(failure);
    this.readyWaiter = undefined;
    this.failPending(failure);
    void this.transport.close().catch(() => {});
  }

  private failPending(error: unknown): void {
    for (const pending of this.pending.values()) {
      pending.cleanup();
      pending.reject(error);
    }
    this.pending.clear();
  }
}
