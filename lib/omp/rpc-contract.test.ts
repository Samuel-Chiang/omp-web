import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { OmpRpcProcess } from "./rpc-process.ts";
import { OmpRpcClient } from "./rpc-client.ts";

test("real OMP negotiates RPC and exposes commands in an isolated agent directory", {
  skip: process.env.OMP_CONTRACT !== "1" && "set OMP_CONTRACT=1 to run against a local omp binary",
}, async () => {
  const dir = await mkdtemp(join(tmpdir(), "omp-web-contract-"));
  const agentDir = join(dir, "agent");
  const cwd = join(dir, "project");
  await mkdir(agentDir, { recursive: true });
  await mkdir(cwd, { recursive: true });
  await writeFile(join(agentDir, "models.yml"), `providers:\n  contract-local:\n    baseUrl: http://127.0.0.1:9/v1\n    api: openai-completions\n    apiKey: dummy\n    models:\n      - id: contract-model\n        name: Contract Model\n        contextWindow: 10000\n        maxTokens: 1000\n`);
  await writeFile(join(agentDir, "config.yml"), "modelRoles:\n  default: contract-local/contract-model\n");

  const rpcProcess = new OmpRpcProcess({
    ompPath: process.env.OMP_BIN || "omp",
    args: ["--mode", "rpc-ui", "--no-session", "--no-tools", "--no-extensions", "--no-lsp"],
    cwd,
    env: { ...process.env, PI_CONFIG_DIR: undefined, PI_CODING_AGENT_DIR: agentDir },
  });
  try {
    const client = new OmpRpcClient(rpcProcess);
    const ready = await client.start();
    assert.ok(ready.supportedProtocolVersions.includes(2));
    const state = await client.request<{ model?: { id?: string } }>({ type: "get_state" });
    const commands = await client.request<{ commands?: unknown[] }>({ type: "get_available_commands" });
    assert.equal(state.model?.id, "contract-model");
    assert.ok(Array.isArray(commands.commands) && commands.commands.length > 0);
    await client.close();
  } finally {
    await rpcProcess.close();
    await rm(dir, { recursive: true, force: true });
  }
});
