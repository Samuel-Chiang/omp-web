import assert from "node:assert/strict";
import test from "node:test";
import { OmpRpcClient } from "./rpc-client.ts";
import { OmpRpcProcess } from "./rpc-process.ts";

test("spawned process negotiates v2, answers commands and closes gracefully", async (t) => {
  const script = `
const readline = require("node:readline");
const rl = readline.createInterface({ input: process.stdin });
process.stderr.write("diagnostic: hidden\\n");
process.stdout.write(JSON.stringify({
  type: "ready",
  protocolVersion: 1,
  supportedProtocolVersions: [1, 2],
  maxFrameBytes: 1048576,
  maxReassembledFrameBytes: 67108864
}) + "\\n");
rl.on("line", (line) => {
  const command = JSON.parse(line);
  if (command.type === "negotiate_protocol") {
    process.stdout.write(JSON.stringify({ type: "response", id: command.id, command: command.type, success: true, data: {} }) + "\\n");
  } else if (command.type === "get_state") {
    process.stdout.write(JSON.stringify({ type: "response", id: command.id, command: command.type, success: true, data: { isStreaming: false } }) + "\\n");
  }
});
rl.on("close", () => process.exit(0));
`;
  const rpcProcess = new OmpRpcProcess({ ompPath: process.execPath, args: ["-e", script], shutdownTimeoutMs: 1_000 });
  t.after(() => rpcProcess.close());
  const client = new OmpRpcClient(rpcProcess);
  const ready = await client.start();
  assert.equal(ready.protocolVersion, 1);
  assert.deepEqual(await client.request({ type: "get_state" }), { isStreaming: false });
  assert.match(rpcProcess.getStderrTail(), /hidden/);
  await client.close();
});
