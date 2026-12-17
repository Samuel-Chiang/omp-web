# OMP RPC adapter

OMP Web's new backend code is TypeScript-only and lives in `lib/omp/`. Do not replace `@earendil-works/*` imports globally: pi and OMP are not wire-identical.

## Process model

- Next.js stays on Node.js. Live OMP sessions use `omp --mode rpc-ui` child processes; OMP's Bun SDK is not imported by the web server.
- `lib/omp/rpc-process.ts` owns stdio, stderr tail capture, graceful shutdown, and forced termination. It never uses a shell.
- `lib/omp/rpc-client.ts` owns request IDs, timeouts, aborts, RPC errors, and event listeners.
- `lib/omp/session-pool.ts` coalesces concurrent starts for the same key and owns active runtimes.
- Tests must use a temporary `PI_CODING_AGENT_DIR` and `--no-session --no-tools --no-extensions --no-lsp` for no-write contract checks. Never read or mutate the developer's real OMP configuration in automated tests.

## Verified contract (OMP 19.7.0, Windows)

- The first stdout frame is `ready`; clients negotiate protocol v2 when advertised.
- v2 uses `rpc_chunk` for logical frames above the physical limit. The adapter validates chunk IDs, indexes, counts, canonical base64, physical byte length, and the 64 MiB default reassembly limit.
- Responses can arrive out of order and must be matched by `id`.
- OMP uses `prompt_result` for a submitted prompt and `session_settled` for full quiescence. Do not reuse pi's `agent_settled` assumptions.
- OMP's available commands use `get_available_commands`, not pi's `get_commands`.
- OMP `SessionEntry` payloads are not strictly pi-compatible.
- On Windows, an absolute `PI_CONFIG_DIR` was joined incorrectly by OMP 19.7.0. `PI_CODING_AGENT_DIR` pointed directly at an absolute temporary agent directory worked and is the mechanism used for isolated contract tests.
- RPC does not expose every TUI extension surface. Secret login prompts, component factories, headers/footers, and pi-web's web-card protocol must not be assumed to work.

## TypeScript rule

New adapter and test code uses only syntax supported by Node's strip-only TypeScript mode. Do not use constructor parameter properties, enums, namespaces, or other TypeScript features that require code generation. New tests run through Node's native runner without a separate runtime transpiler.
