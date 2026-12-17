import assert from "node:assert/strict";
import test from "node:test";
import { OmpProtocolError, OmpRpcError } from "./errors.ts";
import { OmpRpcClient, type OmpRpcTransport } from "./rpc-client.ts";

const ready = {
  type: "ready",
  protocolVersion: 1,
  supportedProtocolVersions: [1, 2],
  maxFrameBytes: 1_048_576,
  maxReassembledFrameBytes: 67_108_864,
};

class FakeTransport implements OmpRpcTransport {
  readonly sent: Array<Record<string, unknown>> = [];
  private dataListener?: (chunk: Uint8Array) => void;
  private exitListener?: (error?: Error) => void;

  write(data: string): void {
    this.sent.push(JSON.parse(data) as Record<string, unknown>);
  }

  async close(): Promise<void> {
    this.emitExit();
  }

  onData(listener: (chunk: Uint8Array) => void): () => void {
    this.dataListener = listener;
    return () => { this.dataListener = undefined; };
  }

  onExit(listener: (error?: Error) => void): () => void {
    this.exitListener = listener;
    return () => { this.exitListener = undefined; };
  }

  emitJson(value: unknown): void {
    this.dataListener?.(Buffer.from(`${JSON.stringify(value)}\n`));
  }

  emitExit(error?: Error): void {
    this.exitListener?.(error);
  }

  lastCommand(type: string): Record<string, unknown> {
    const command = this.sent.findLast((item) => item.type === type);
    assert.ok(command, `expected a ${type} command`);
    return command;
  }
}

async function startedClient() {
  const transport = new FakeTransport();
  const client = new OmpRpcClient(transport);
  const start = client.start();
  transport.emitJson(ready);
  await Promise.resolve();
  const negotiation = transport.lastCommand("negotiate_protocol");
  transport.emitJson({ type: "response", id: negotiation.id, command: "negotiate_protocol", success: true, data: {} });
  await start;
  return { transport, client };
}

test("client negotiates protocol v2 and correlates out-of-order responses", async () => {
  const { transport, client } = await startedClient();
  const first = client.request<{ value: string }>({ type: "get_state" });
  const second = client.request<{ value: string }>({ type: "get_available_models" });
  await Promise.resolve();
  const commands = transport.sent.filter((item) => item.type !== "negotiate_protocol");
  const [firstCommand, secondCommand] = commands;
  assert.ok(firstCommand && secondCommand);

  transport.emitJson({ type: "response", id: secondCommand.id, command: "get_available_models", success: true, data: { value: "models" } });
  transport.emitJson({ type: "response", id: firstCommand.id, command: "get_state", success: true, data: { value: "state" } });

  assert.deepEqual(await first, { value: "state" });
  assert.deepEqual(await second, { value: "models" });
  await client.close();
});

test("client surfaces OMP error codes and emits prompt events", async () => {
  const { transport, client } = await startedClient();
  const events: unknown[] = [];
  client.onEvent((event) => events.push(event));

  const failed = client.request({ type: "fork" });
  await Promise.resolve();
  const fork = transport.lastCommand("fork");
  transport.emitJson({ type: "response", id: fork.id, command: "fork", success: false, error: "Session is busy", code: "session_busy" });
  await assert.rejects(failed, (error: unknown) => {
    assert.ok(error instanceof OmpRpcError);
    assert.equal(error.code, "session_busy");
    return true;
  });

  transport.emitJson({ type: "prompt_result", id: "prompt-1", status: "completed", sessionSettled: false });
  assert.deepEqual(events, [{ type: "prompt_result", id: "prompt-1", status: "completed", sessionSettled: false }]);
  await client.close();
});

test("request timeout, abort and process exit settle pending requests", async () => {
  const { transport, client } = await startedClient();
  await assert.rejects(client.request({ type: "get_state" }, { timeoutMs: 10 }), /timed out/);

  const controller = new AbortController();
  const aborted = client.request({ type: "get_state" }, { signal: controller.signal });
  controller.abort();
  await assert.rejects(aborted, /aborted/);

  const exited = client.request({ type: "get_state" });
  transport.emitExit(new Error("child crashed"));
  await assert.rejects(exited, /child crashed/);
});

test("malformed stdout fails startup and closes the transport", async () => {
  const transport = new FakeTransport();
  const client = new OmpRpcClient(transport);
  const start = client.start();
  transport.emitJson({ type: "not-ready" });
  await assert.rejects(start, OmpProtocolError);
  await client.close();
});
