import assert from "node:assert/strict";
import test from "node:test";
import { OmpProtocolError } from "./errors.ts";
import { OmpChunkAssembler, OmpJsonlDecoder } from "./rpc-framing.ts";

function chunkFrame(chunkId: string, index: number, count: number, data: string) {
  const bytes = Buffer.from(data, "utf8");
  return {
    type: "rpc_chunk",
    chunkId,
    index,
    count,
    byteLength: bytes.length,
    data: bytes.toString("base64"),
  };
}

test("JSONL decoding preserves split UTF-8 characters and multiple frames", () => {
  const decoder = new OmpJsonlDecoder();
  const source = Buffer.from(`${JSON.stringify({ type: "notice", message: "你好 😀" })}\n${JSON.stringify({ type: "heartbeat" })}\n`);
  const frames = [];
  for (let offset = 0; offset < source.length; offset += 3) {
    frames.push(...decoder.push(source.subarray(offset, Math.min(offset + 3, source.length))));
  }
  decoder.end();
  assert.deepEqual(frames, [
    { type: "notice", message: "你好 😀" },
    { type: "heartbeat" },
  ]);
});

test("JSONL decoding rejects incomplete and oversized frames", () => {
  const incomplete = new OmpJsonlDecoder();
  incomplete.push(Buffer.from('{"type":"notice"'));
  assert.throws(() => incomplete.end(), OmpProtocolError);

  const oversized = new OmpJsonlDecoder(16);
  assert.throws(() => oversized.push(Buffer.from('{"type":"notice"}')), OmpProtocolError);
});

test("v2 chunks reassemble a frame larger than the physical limit", () => {
  const assembler = new OmpChunkAssembler();
  const message = `😀${"x".repeat(1_100_000)}`;
  const bytes = Buffer.from(JSON.stringify({ type: "notice", message }), "utf8");
  const frames = [];
  for (let offset = 0; offset < bytes.length; offset += 160_000) {
    const part = bytes.subarray(offset, Math.min(offset + 160_000, bytes.length));
    const count = Math.ceil(bytes.length / 160_000);
    const decoded = assembler.accept({
      type: "rpc_chunk",
      chunkId: "large-1",
      index: offset / 160_000,
      count,
      byteLength: part.length,
      data: part.toString("base64"),
    });
    if (decoded) frames.push(decoded);
  }
  assert.deepEqual(frames, [{ type: "notice", message }]);
});

test("chunk assembly rejects interleaving, bad base64 and nested chunks", () => {
  const interleaved = new OmpChunkAssembler();
  interleaved.accept(chunkFrame("one", 0, 2, "one"));
  assert.throws(
    () => interleaved.accept(chunkFrame("two", 0, 1, "two")),
    /before finishing/,
  );

  const badBase64 = new OmpChunkAssembler();
  assert.throws(
    () => badBase64.accept({ ...chunkFrame("bad", 0, 1, "x"), data: "%%%" }),
    /invalid base64/,
  );

  const nested = new OmpChunkAssembler();
  assert.throws(
    () => nested.accept(chunkFrame("nested", 0, 1, JSON.stringify({ type: "rpc_chunk" }))),
    /nested/,
  );
});
