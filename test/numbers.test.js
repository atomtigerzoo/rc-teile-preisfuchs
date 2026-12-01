import test from "node:test";
import assert from "node:assert/strict";

import { sameNumber, tokens } from "../numbers.js";

test("tokens zieht alphanumerische Nummern aus Linktexten", () => {
  assert.deepEqual(tokens("Tamiya 54476 RC"), ["Tamiya", "54476", "RC"]);
  assert.deepEqual(tokens("Art.-No. 54476."), ["Art.-No", "54476"]);
  assert.deepEqual(tokens(""), []);
});

test("sameNumber gleicht Tamiya-Präfixe und Schreibweise aus", () => {
  assert.equal(sameNumber("54476", "54476"), true);
  assert.equal(sameNumber("ta-300054476", "54476"), true);
  assert.equal(sameNumber("300054476", "TA-54476"), true);
  assert.equal(sameNumber("54477", "54476"), false);
  assert.equal(sameNumber("", "54476"), false);
});
