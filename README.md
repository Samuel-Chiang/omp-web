# OMP Web

A local, TypeScript-first browser UI for [Oh My Pi (OMP)](https://github.com/can1357/oh-my-pi), built on the interface and security architecture of [pi-web](https://github.com/agegr/pi-web).

> **Development status:** OMP Web is currently at milestones M0–M1. The Next.js application and OMP RPC transport are in place, but the chat and settings routes are still being adapted. It is not yet a finished replacement for pi-web.

## Direction

OMP Web keeps the pi-web workspace UI and uses `omp --mode rpc-ui` for live OMP sessions. New adapter code is written in strict TypeScript under `lib/omp/`.

```text
Next.js UI and API routes
        │ existing REST + SSE contracts
        ▼
lib/omp/                 TypeScript RPC adapter and session lifecycle
        │
        ▼
omp --mode rpc-ui        one isolated child process per live session
```

## Development

Requirements:

- Node.js 22.19.0 or newer
- OMP 19.7.x for RPC contract development

```bash
npm install
npm run dev
```

The development server listens on `127.0.0.1:30142`.

Checks, in CI order:

```bash
npm run lint
node_modules/.bin/tsc --noEmit
npm test
```

Do not run `next build` or `npm run build` while using the development server.

## Roadmap

- **M0:** independent repository, branding, and disabled upstream publishing workflows
- **M1:** protocol-v2 OMP RPC framing, client, child-process lifecycle, and contract tests
- **M2:** OMP session catalog and read-only history
- **M3:** streaming chat, models, files, terminal, and an end-to-end MVP
- **M4:** branching, native subagents, extension forms, MCP, and model configuration

See `docs/roadmap.md` for milestone tracking and `docs/agents/omp-rpc.md` for the verified RPC contract and design constraints.

## Credits and license

OMP Web is derived from [agegr/pi-web](https://github.com/agegr/pi-web), which is itself built for the pi coding agent. OMP is developed by its own authors. See `NOTICE.md` and `LICENSE` (MIT).
