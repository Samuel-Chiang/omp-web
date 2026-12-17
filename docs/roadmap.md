# OMP Web roadmap

OMP Web is a TypeScript-first, public fork of `agegr/pi-web` for Oh My Pi. The architecture keeps Next.js on Node.js and runs live OMP sessions through `omp --mode rpc-ui`.

## Rules

- Preserve the UI and security architecture where it is not tied to pi internals.
- Put new backend code in `lib/omp/` using strict, erasable TypeScript.
- Do not read or modify the developer's real OMP or pi configuration in automated tests.
- Hide unsupported settings instead of presenting controls that call the wrong runtime.
- Do not publish npm packages or release tags as part of initial development pushes.

## Milestones

### M0 — independent project

- [x] Fork `pi-web` at `135b2509` into a separate repository.
- [x] Add upstream attribution and preserve the MIT license.
- [x] Rename the package and CLI to OMP Web and use port `30142`.
- [x] Disable inherited npm/GHCR and GitHub Pages release workflows.
- [ ] Confirm a public GitHub remote and complete initial CI on GitHub.

### M1 — OMP RPC foundation

- [x] Implement protocol-v2 JSONL and `rpc_chunk` framing.
- [x] Implement request correlation, errors, timeouts, aborts, and event dispatch.
- [x] Implement child-process shutdown, session start coalescing, and cleanup.
- [x] Pass fake-transport tests and an isolated real-OMP 19.7.0 contract test.

### M2 — OMP session catalog

- [ ] Read OMP sessions from the active OMP agent directory without starting a runtime.
- [ ] Map OMP-native `SessionEntry` payloads to the display model while tolerating unknown entries.
- [ ] Browse, open, rename, export, and delete persisted sessions.
- [ ] Resume an OMP CLI session in OMP Web without corrupting its file.

### M3 — usable MVP

- [ ] Stream prompts, stop, steer, and follow-up through `OmpSessionPool`.
- [ ] Recover from SSE disconnects and browser refreshes.
- [ ] Select models and thinking levels through OMP RPC.
- [ ] Verify files, diffs, terminal, worktrees, themes, i18n, and mobile layouts.
- [ ] Add an isolated local mock-provider integration test and Playwright MVP flow.

### M4 — parity work

- [ ] Branching, navigation, fork, compaction, and export.
- [ ] Native OMP subagents, transcript streaming, steering, and cancellation.
- [ ] Supported extension UI requests, including forms and `ask`.
- [ ] `/btw` side questions and OMP-native MCP configuration.
- [ ] `models.yml` editing and supported authentication flows.
- [ ] LSP, DAP, and Eval tool presentation.

## Release gate

A release candidate requires `npm run lint`, `tsc --noEmit`, `npm test`, a webpack production build, Playwright E2E, Windows process-cleanup verification, and proof that OMP CLI and OMP Web can resume each other's sessions.
