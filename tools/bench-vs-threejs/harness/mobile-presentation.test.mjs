import test from "node:test";
import assert from "node:assert/strict";
import { presentationReader } from "./matched-browser.mjs";

test("mobile presentation requires an ordered device trace in the same navigation", async () => {
  let event;
  const read = presentationReader(async () => event);
  const request = { index: 0, timeOrigin: 512 };
  for (event of [null, { ...request, presentedMs: NaN }, { ...request, timeOrigin: 513, presentedMs: 20 },
    { ...request, index: 1, presentedMs: 10 }]) await assert.rejects(read(request), /stale/);
  event = { ...request, presentedMs: 25 };
  const first = read(request);
  await assert.rejects(read(request), /order/);
  assert.equal((await first).presentedMs, 25);
  await assert.rejects(read(request), /order/);
  request.index = 1;
  await assert.rejects(read({ ...request, timeOrigin: 513 }), /order/);
  event = { ...request, presentedMs: 25 };
  await assert.rejects(read(request), /stale/);
  event = { ...request, presentedMs: 40, inputMs: 30 };
  assert.equal((await read(request)).inputMs, 30);
});
