import assert from "node:assert/strict";
import test from "node:test";
import type { OmpRpcProcess } from "./rpc-process.ts";
import { OmpSessionPool } from "./session-pool.ts";
import type { OmpRpcTransport } from "./rpc-client.ts";

const ready = {
  type: "ready",
  protocolVersion: 1,
  supportedProtocolVersions: [1],
  maxFrameBytes: 1_048_576,
  maxReassembledFrameBytes: 67_108_864,
};

class MemoryTransport implements OmpRpcTransport {
  private dataListener?: (chunk: Uint8Array) => void;

  write(): void {}

  async close(): Promise<void> {}

  onData(listener: (chunk: Uint8Array) => void): () => void {
    this.dataListener = listener;
    return () => { this.dataListener = undefined; };
  }

  onExit(): () => void {
    return () => {};
  }

  open(): void {
    this.dataListener?.(Buffer.from(`${JSON.stringify(ready)}\n`));
  }
}

test("session pool coalesces concurrent starts and stops the owned runtime", async () => {
  const transports: MemoryTransport[] = [];
  let factoryCalls = 0;
  const pool = new OmpSessionPool(() => {
    factoryCalls += 1;
    const transport = new MemoryTransport();
    transports.push(transport);
    queueMicrotask(() => transport.open());
    return { transport, process: {} as OmpRpcProcess };
  });

  const [first, second] = await Promise.all([
    pool.start("session-1", {}),
    pool.start("session-1", {}),
  ]);
  assert.equal(first, second);
  assert.equal(factoryCalls, 1);
  assert.equal(pool.get("session-1"), first);

  await pool.stop("session-1");
  assert.equal(pool.get("session-1"), undefined);
  assert.equal(transports.length, 1);
});
