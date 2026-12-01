import test from "node:test";
import assert from "node:assert/strict";

import { baseFee, shippingFor } from "../shipping.js";

test("Pauschaltarif mit Versandfrei-Grenze", () => {
  const rate = { fee: 695, freeFrom: 20000 };
  assert.equal(shippingFor(rate, 19999), 695);
  assert.equal(shippingFor(rate, 20000), 0);
  assert.equal(shippingFor({ fee: 595 }, 0), 595);
  assert.equal(baseFee(rate), 695);
});

test("Gestaffelter Tarif nimmt die passende Stufe", () => {
  const rate = { tiers: [[2500, 390], [6000, 490], [15000, 590]], freeFrom: 15000 };
  assert.equal(shippingFor(rate, 0), 390);
  assert.equal(shippingFor(rate, 2500), 390);
  assert.equal(shippingFor(rate, 2501), 490);
  assert.equal(shippingFor(rate, 15000), 590);
  assert.equal(shippingFor(rate, 15001), 0);
  assert.equal(baseFee(rate), 390);
});

test("Seidel-Varianten rechnen mit Warenwert und Zahlungslimit", () => {
  const standard = { fee: 399, freeFrom: 19900 };
  const paypal = { fee: 599, maxTotal: 100000 };
  assert.equal(shippingFor(standard, 19899), 399);
  assert.equal(shippingFor(standard, 19900), 0);
  assert.equal(shippingFor(paypal, 50000), 599);
  assert.equal(baseFee(paypal), 599);
});
