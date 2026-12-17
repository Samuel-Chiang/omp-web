export interface OmpRpcErrorOptions {
  code?: string;
  command?: string;
  requestId?: string;
  cause?: unknown;
}

/** A valid RPC error response returned by OMP. */
export class OmpRpcError extends Error {
  readonly code?: string;
  readonly command?: string;
  readonly requestId?: string;

  constructor(message: string, options: OmpRpcErrorOptions = {}) {
    super(message, { cause: options.cause });
    this.name = "OmpRpcError";
    this.code = options.code;
    this.command = options.command;
    this.requestId = options.requestId;
  }
}

/** The child emitted malformed frames or exited unexpectedly. */
export class OmpProtocolError extends Error {
  constructor(message: string, options: { cause?: unknown } = {}) {
    super(message, { cause: options.cause });
    this.name = "OmpProtocolError";
  }
}
