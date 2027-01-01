import assert from "node:assert/strict";
import test from "node:test";
import { VisionImagesSchema } from "../src/vision/image-input.js";

test("vision attachment validation accepts bounded PNG/JPEG signatures and rejects malformed or oversized data", () => {
  const pngBytes = Buffer.alloc(24);
  [137,80,78,71,13,10,26,10].forEach((byte,index)=>pngBytes[index]=byte);
  pngBytes.write("IHDR",12,"ascii");
  pngBytes.writeUInt32BE(1,16);
  pngBytes.writeUInt32BE(1,20);
  const jpegBytes = Buffer.from([255,216,255,192,0,11,8,0,2,0,2,1,1,17,0,255,217]);
  const jpeg = { mediaType: "image/jpeg", data: jpegBytes.toString("base64"), width: 2, height: 2 };
  const png = { mediaType: "image/png", data: pngBytes.toString("base64"), width: 1, height: 1 };
  assert.equal(VisionImagesSchema.parse([jpeg, png])?.length, 2);
  assert.equal(VisionImagesSchema.safeParse([{ ...jpeg, data: "bm90YW5pbWFnZQ==" }]).success, false);
  assert.equal(VisionImagesSchema.safeParse([{ ...jpeg, width: 5000 }]).success, false);
  assert.equal(VisionImagesSchema.safeParse([{ ...jpeg, data: "/9j/" + "A".repeat(2_800_000) }]).success, false);
  assert.equal(VisionImagesSchema.safeParse(Array.from({ length: 5 }, () => jpeg)).success, false);
});
