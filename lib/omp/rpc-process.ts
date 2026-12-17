import { spawn, type ChildProcessByStdio } from "node:child_process";
import type { Readable, Writable } from "node:stream";
import type { OmpRpcTransport } from "./rpc-client.ts";

export interface OmpProcessOptions {
  cwd?: string;
  ompPath?: string;
  args?: string[];
  env?: NodeJS.ProcessEnv;
  shutdownTimeoutMs?: number;
}

type OmpChild = ChildProcessByStdio<Writable, Readable, Readable>;

const STDERR_TAIL_MAX_LENGTH = 32_768;

export class OmpRpcProcess implements OmpRpcTransport {
  private readonly child: OmpChild;
  private readonly dataListeners = new Set<(chunk: Uint8Array) => void>();
  private readonly exitListeners = new Set<(error?: Error) => void>();
  private readonly exitPromise: Promise<void>;
  private readonly shutdownTimeoutMs: number;
  private exited = false;
  private closing = false;
  private closePromise?: Promise<void>;
  private exitError?: Error;
  private stderrTail = "";

  constructor(options: OmpProcessOptions = {}) {
    this.shutdownTimeoutMs = options.shutdownTimeoutMs ?? 5_000;
    this.child = spawn(options.ompPath ?? process.env.OMP_BIN ?? "omp", options.args ?? ["--mode", "rpc-ui"], {
      cwd: options.cwd,
      env: options.env,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });

    this.child.stdout.on("data", (chunk: Buffer) => {
      for (const listener of this.dataListeners) listener(chunk);
    });
    this.child.stderr.on("data", (chunk: Buffer) => {
      this.stderrTail = (this.stderrTail + chunk.toString("utf8")).slice(-STDERR_TAIL_MAX_LENGTH);
    });

    this.exitPromise = new Promise((resolve) => {
      let settled = false;
      const finish = (error?: Error) => {
        if (settled) return;
        settled = true;
        this.exited = true;
        this.exitError = error;
        for (const listener of this.exitListeners) listener(error);
        resolve();
      };

      this.child.once("error", (error) => finish(error));
      this.child.once("close", (code, signal) => {
        if (this.closing) {
          finish();
          return;
        }
        finish(new Error(`OMP RPC process exited (code ${code ?? "null"}, signal ${signal ?? "none"})`));
      });
    });
  }

  write(data: string): void {
    if (this.exited || !this.child.stdin.writable) {
      throw new Error("OMP RPC process is not writable");
    }
    this.child.stdin.write(data);
  }

  onData(listener: (chunk: Uint8Array) => void): () => void {
    this.dataListeners.add(listener);
    return () => this.dataListeners.delete(listener);
  }

  onExit(listener: (error?: Error) => void): () => void {
    this.exitListeners.add(listener);
    if (this.exited) queueMicrotask(() => listener(this.exitError));
    return () => this.exitListeners.delete(listener);
  }

  getStderrTail(): string {
    return this.stderrTail;
  }

  close(): Promise<void> {
    if (!this.closePromise) this.closePromise = this.closeInner();
    return this.closePromise;
  }

  private async closeInner(): Promise<void> {
    if (this.exited) return;
    this.closing = true;
    if (this.child.stdin.writable) this.child.stdin.end();

    if (await this.waitForExit(this.shutdownTimeoutMs)) return;
    this.kill();
    await this.waitForExit(2_000);
  }

  private kill(): void {
    if (this.exited || !this.child.pid) return;
    if (process.platform === "win32") {
      const killer = spawn("taskkill", ["/pid", String(this.child.pid), "/T", "/F"], {
        stdio: "ignore",
        windowsHide: true,
      });
      killer.on("error", () => {});
      return;
    }
    this.child.kill("SIGKILL");
  }

  private async waitForExit(timeoutMs: number): Promise<boolean> {
    if (this.exited) return true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), timeoutMs);
    });
    const result = await Promise.race([this.exitPromise.then(() => true), timedOut]);
    if (timer) clearTimeout(timer);
    return result;
  }
}
