# EmberGrid

EmberGrid is a client-side telemetry and rendering laboratory built around a deterministic wildfire-response simulation. It is designed to answer a concrete performance question: how many updates per second can a browser ingest, reduce, and visualize while meeting explicit frame-time, latency, responsiveness, queue-health, and correctness budgets?

The project preserves each implementation strategy as a selectable comparison point. That makes optimization results reproducible and shows what each change buys rather than presenting only the final renderer.

## Project status

Phases 0, 1, and 2 are complete. EmberGrid now generates a deterministic telemetry trace from the wildfire simulation and replays its serialized JSON messages through a producer Web Worker. The main thread validates and applies those messages to a separate client world. The SVG renderer, performance comparison modes, and production deployment remain in later phases of [IMPLEMENTATION_PLAN.md](./IMPLEMENTATION_PLAN.md).

Current foundation:

- Vite 8, React 19, and TypeScript 7 with React Compiler enabled
- strict TypeScript checking
- ESLint and Vitest quality gates
- canonical experiment-configuration serialization
- documented benchmark methodology and performance budgets
- seeded terrain, fuel-bed, environmental, and sensor initialization
- a fixed-step, double-buffered fire simulation with scheduled scenario events
- authoritative state checksums and golden fixtures for two seeds
- a minimal play, pause, step, reset, and jump-to-tick interface
- protocol-v1 snapshots and delta batches with deterministic trace generation
- finite producer-worker replay with start, pause, reset, and stop controls
- client-owned state reconstruction, sequence health, and replay diagnostics

The page's text grid is an independent simulation preview. Generating a trace does not move that grid, and replaying the trace currently shows client progress through counters and the reconstructed tick. Phase 3 will render the client world itself. The worker is the repeatable source of incoming messages; it is not a WebSocket connection or the later consumer-worker optimization.

TypeScript 7 provides the native `tsc` build compiler. The TypeScript 6 compatibility package is installed alongside it so API-dependent tooling such as `typescript-eslint` can operate during the TypeScript 7 transition.

## Setup

Requirements:

- Node.js compatible with Vite 8
- pnpm

```sh
pnpm install
pnpm dev
```

The development server prints its local URL after startup.

## Quality commands

```sh
pnpm lint
pnpm test
pnpm build
```

Run all three before considering a phase complete.

## Benchmarking

Benchmark results are meaningful only when the workload, environment, and active implementation strategies are recorded together. The initial contract uses 60 Hz as the portable headline target and treats 120 Hz as a separate high-refresh profile.

See [docs/benchmark-methodology.md](./docs/benchmark-methodology.md) for the full contract, warm-up and measurement rules, workload identity fields, and interpretation caveats.
