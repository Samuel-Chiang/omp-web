export const DEFAULT_MAX_FRAME_BYTES = 1_048_576;
export const DEFAULT_MAX_REASSEMBLED_FRAME_BYTES = 67_108_864;

export type OmpObject = Record<string, unknown>;

export interface OmpRpcCommand extends OmpObject {
  id?: string;
  type: string;
}

export interface OmpReadyFrame extends OmpObject {
  type: "ready";
  protocolVersion: number;
  supportedProtocolVersions: number[];
  maxFrameBytes: number;
  maxReassembledFrameBytes: number;
}

export interface OmpRpcResponse extends OmpObject {
  type: "response";
  id?: string;
  command: string;
  success: boolean;
  data?: unknown;
  error?: string;
  code?: string;
}

export interface OmpRpcChunk extends OmpObject {
  type: "rpc_chunk";
  chunkId: string;
  index: number;
  count: number;
  byteLength: number;
  data: string;
}

export interface OmpUiResponse extends OmpObject {
  type: "extension_ui_response";
  id: string;
}

export function isOmpObject(value: unknown): value is OmpObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isNonNegativeInteger(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

export function parseReadyFrame(value: unknown): OmpReadyFrame {
  if (!isOmpObject(value) || value.type !== "ready") {
    throw new Error("Expected the initial OMP ready frame");
  }
  if (!isNonNegativeInteger(value.protocolVersion) || value.protocolVersion < 1) {
    throw new Error("OMP ready frame has an invalid protocolVersion");
  }
  if (
    !Array.isArray(value.supportedProtocolVersions)
    || value.supportedProtocolVersions.length === 0
    || !value.supportedProtocolVersions.every((version) => isNonNegativeInteger(version) && version >= 1)
  ) {
    throw new Error("OMP ready frame has invalid supportedProtocolVersions");
  }

  const maxFrameBytes = value.maxFrameBytes ?? DEFAULT_MAX_FRAME_BYTES;
  const maxReassembledFrameBytes = value.maxReassembledFrameBytes ?? DEFAULT_MAX_REASSEMBLED_FRAME_BYTES;
  if (!isNonNegativeInteger(maxFrameBytes) || maxFrameBytes < 1) {
    throw new Error("OMP ready frame has an invalid maxFrameBytes");
  }
  if (!isNonNegativeInteger(maxReassembledFrameBytes) || maxReassembledFrameBytes < 1) {
    throw new Error("OMP ready frame has an invalid maxReassembledFrameBytes");
  }

  return {
    ...value,
    type: "ready",
    protocolVersion: value.protocolVersion,
    supportedProtocolVersions: [...value.supportedProtocolVersions],
    maxFrameBytes,
    maxReassembledFrameBytes,
  };
}
