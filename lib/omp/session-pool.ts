import { OmpRpcClient, type OmpRpcTransport } from "./rpc-client.ts";
import { OmpRpcProcess, type OmpProcessOptions } from "./rpc-process.ts";
import type { OmpReadyFrame } from "./types.ts";

export interface OmpSessionRuntime {
  key: string;
  client: OmpRpcClient;
  process: OmpRpcProcess;
  ready: OmpReadyFrame;
}

interface OmpTransportHandle {
  transport: OmpRpcTransport;
  process: OmpRpcProcess;
}

type TransportFactory = (options: OmpProcessOptions) => OmpTransportHandle;

/**
 * Coalesces concurrent starts for the same session key and owns active child
 * processes. HTTP/SSE adapters can use this without duplicating lifecycle code.
 */
export class OmpSessionPool {
  private readonly sessions = new Map<string, OmpSessionRuntime>();
  private readonly starting = new Map<string, Promise<OmpSessionRuntime>>();
  private readonly transportFactory: TransportFactory;
  private readonly clientOptions: { readyTimeoutMs?: number };

  constructor(
    transportFactory?: TransportFactory,
    clientOptions: { readyTimeoutMs?: number } = {},
  ) {
    this.transportFactory = transportFactory ?? ((options) => {
      const process = new OmpRpcProcess(options);
      return { transport: process, process };
    });
    this.clientOptions = clientOptions;
  }

  get(key: string): OmpSessionRuntime | undefined {
    const runtime = this.sessions.get(key);
    if (runtime?.client.isClosed()) {
      this.sessions.delete(key);
      return undefined;
    }
    return runtime;
  }

  start(key: string, options: OmpProcessOptions): Promise<OmpSessionRuntime> {
    const existing = this.get(key);
    if (existing) return Promise.resolve(existing);
    const pending = this.starting.get(key);
    if (pending) return pending;

    const start = (async () => {
      const { transport, process } = this.transportFactory(options);
      const client = new OmpRpcClient(transport);
      try {
        const ready = await client.start(this.clientOptions.readyTimeoutMs);
        const runtime = { key, client, process, ready };
        this.sessions.set(key, runtime);
        return runtime;
      } catch (error) {
        await client.close().catch(() => {});
        throw error;
      }
    })();

    this.starting.set(key, start);
    const clearStarting = () => {
      if (this.starting.get(key) === start) this.starting.delete(key);
    };
    void start.then(clearStarting, clearStarting);
    return start;
  }

  async stop(key: string): Promise<void> {
    const runtime = this.sessions.get(key);
    if (!runtime) return;
    this.sessions.delete(key);
    await runtime.client.close();
  }

  async stopAll(): Promise<void> {
    const runtimes = [...this.sessions.values()];
    this.sessions.clear();
    await Promise.allSettled(runtimes.map((runtime) => runtime.client.close()));
  }
}
