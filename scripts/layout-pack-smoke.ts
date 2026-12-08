import assert from "node:assert/strict";
import { packRows } from "../lib/record-layout/resolve";

const spans = (xs: number[]) => packRows(xs.map((span, i) => ({ cardId: String(i), span }))).map((e) => e.span);

assert.deepEqual(spans([12, 7, 5]), [12, 7, 5]); // already flush: untouched
assert.deepEqual(spans([6, 4, 6]), [6, 6, 12]); // 1/2 + 1/3 hole closed, orphan goes full
assert.deepEqual(spans([4, 4, 6, 6]), [4, 8, 6, 6]);
assert.deepEqual(spans([20]), [12]);
assert.deepEqual(spans([]), []);
console.log("layout-pack-smoke: ok");
