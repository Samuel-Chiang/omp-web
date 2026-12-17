import { StringDecoder } from "node:string_decoder";
import { OmpProtocolError } from "./errors.ts";
import {
  DEFAULT_MAX_FRAME_BYTES,
  DEFAULT_MAX_REASSEMBLED_FRAME_BYTES,
  isNonNegativeInteger,
  isOmpObject,
  type OmpObject,
  type OmpRpcChunk,
} from "./types.ts";

interface PendingChunks {
  chunkId: string;
  nextIndex: number;
  count: number;
  maxReassembledBytes: number;
  parts: Buffer[];
  receivedBytes: number;
}

function parseFrame(text: string): OmpObject {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new OmpProtocolError("OMP emitted invalid JSON", { cause: error });
  }
  if (!isOmpObject(value)) {
    throw new OmpProtocolError("OMP emitted a non-object RPC frame");
  }
  return value;
}

/** Validates and reassembles protocol-v2 rpc_chunk frames. */
export class OmpChunkAssembler {
  private pending?: PendingChunks;
  private readonly maxReassembledBytes: number;

  constructor(maxReassembledBytes = DEFAULT_MAX_REASSEMBLED_FRAME_BYTES) {
    this.maxReassembledBytes = maxReassembledBytes;
  }

  hasPendingChunks(): boolean {
    return this.pending !== undefined;
  }

  accept(frame: OmpObject): OmpObject | null {
    if (frame.type !== "rpc_chunk") {
      if (this.pending) {
        throw new OmpProtocolError("OMP interrupted an rpc_chunk sequence");
      }
      return frame;
    }

    const chunk = this.readChunk(frame);
    if (chunk.index === 0) {
      if (this.pending) {
        throw new OmpProtocolError("OMP started an rpc_chunk sequence before finishing the previous one");
      }
      if (chunk.count === 1) return this.finish([Buffer.from(chunk.data, "base64")]);
      this.pending = {
        chunkId: chunk.chunkId,
        nextIndex: 1,
        count: chunk.count,
        maxReassembledBytes: this.maxReassembledBytes,
        parts: [Buffer.from(chunk.data, "base64")],
        receivedBytes: chunk.byteLength,
      };
      return null;
    }

    const pending = this.pending;
    if (!pending || pending.chunkId !== chunk.chunkId || pending.nextIndex !== chunk.index) {
      throw new OmpProtocolError("OMP emitted an out-of-order or interleaved rpc_chunk");
    }
    if (chunk.count !== pending.count || pending.receivedBytes + chunk.byteLength > pending.maxReassembledBytes) {
      throw new OmpProtocolError("OMP rpc_chunk sequence is inconsistent or exceeds the reassembly limit");
    }

    pending.parts.push(Buffer.from(chunk.data, "base64"));
    pending.receivedBytes += chunk.byteLength;
    pending.nextIndex += 1;
    if (pending.nextIndex < pending.count) return null;

    const parts = pending.parts;
    this.pending = undefined;
    return this.finish(parts);
  }

  reset(): void {
    this.pending = undefined;
  }

  private readChunk(frame: OmpObject): OmpRpcChunk {
    if (
      typeof frame.chunkId !== "string"
      || frame.chunkId.length === 0
      || !isNonNegativeInteger(frame.index)
      || !isNonNegativeInteger(frame.count)
      || frame.count < 1
      || frame.index >= frame.count
      || !isNonNegativeInteger(frame.byteLength)
      || typeof frame.data !== "string"
    ) {
      throw new OmpProtocolError("OMP emitted an invalid rpc_chunk");
    }
    if (frame.byteLength > this.maxReassembledBytes) {
      throw new OmpProtocolError("OMP rpc_chunk exceeds the reassembly limit");
    }

    const decoded = Buffer.from(frame.data, "base64");
    if (decoded.length !== frame.byteLength || decoded.toString("base64") !== frame.data) {
      throw new OmpProtocolError("OMP rpc_chunk has invalid base64 data or byteLength");
    }

    return {
      type: "rpc_chunk",
      chunkId: frame.chunkId,
      index: frame.index,
      count: frame.count,
      byteLength: frame.byteLength,
      data: frame.data,
    };
  }

  private finish(parts: Buffer[]): OmpObject {
    const value = parseFrame(Buffer.concat(parts).toString("utf8"));
    if (value.type === "rpc_chunk") {
      throw new OmpProtocolError("OMP nested rpc_chunk frames");
    }
    return value;
  }
}

/** Incremental UTF-8 JSONL decoder with a physical-frame limit. */
export class OmpJsonlDecoder {
  private readonly utf8 = new StringDecoder("utf8");
  private buffered = "";
  private chunks = new OmpChunkAssembler();
  private maxLineBytes: number;

  constructor(maxLineBytes = DEFAULT_MAX_FRAME_BYTES) {
    this.maxLineBytes = maxLineBytes;
  }

  setMaxLineBytes(bytes: number): void {
    if (!isNonNegativeInteger(bytes) || bytes < 1) {
      throw new OmpProtocolError("Invalid OMP maxFrameBytes");
    }
    this.maxLineBytes = bytes;
  }

  setMaxReassembledBytes(bytes: number): void {
    this.chunks = new OmpChunkAssembler(bytes);
  }

  push(chunk: Uint8Array): OmpObject[] {
    const text = this.utf8.write(Buffer.from(chunk));
    if (Buffer.byteLength(this.buffered + text, "utf8") > this.maxLineBytes && !text.includes("\n")) {
      throw new OmpProtocolError("OMP stdout exceeded the physical-frame limit");
    }
    this.buffered += text;

    const lines = this.buffered.split("\n");
    this.buffered = lines.pop() ?? "";
    if (Buffer.byteLength(this.buffered, "utf8") > this.maxLineBytes) {
      throw new OmpProtocolError("OMP stdout exceeded the physical-frame limit");
    }

    const frames: OmpObject[] = [];
    for (const rawLine of lines) {
      const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
      if (line.trim().length === 0) continue;
      if (Buffer.byteLength(line, "utf8") > this.maxLineBytes) {
        throw new OmpProtocolError("OMP stdout exceeded the physical-frame limit");
      }
      const decoded = this.chunks.accept(parseFrame(line));
      if (decoded) frames.push(decoded);
    }
    return frames;
  }

  end(): void {
    const remaining = this.utf8.end();
    this.buffered += remaining;
    if (this.buffered.trim().length > 0) {
      throw new OmpProtocolError("OMP exited with an incomplete JSONL frame");
    }
    if (this.chunks.hasPendingChunks()) {
      throw new OmpProtocolError("OMP exited with an incomplete rpc_chunk sequence");
    }
  }
}
