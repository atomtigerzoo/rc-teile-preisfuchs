import test from "node:test";
import assert from "node:assert/strict";

import { ARTICLE_NUMBER, articleRule, publicConfig } from "../config.js";

test("publicConfig enthält alle Shops mit Anzeigenamen", () => {
  assert.deepEqual(Object.keys(publicConfig.shops),
    ["seidel", "bochum", "berlinski", "metz", "rcfox", "tamico"]);
  for (const shop of Object.values(publicConfig.shops)) {
    assert.equal(typeof shop.name, "string");
  }
});

test("Nur Tamico ist manuell; alle übrigen Shops haben Tarife", () => {
  const apiShops = Object.entries(publicConfig.shops)
    .filter(([, shop]) => !shop.manual).map(([id]) => id);
  assert.deepEqual(apiShops, ["seidel", "bochum", "berlinski", "metz", "rcfox"]);
  for (const [id, shop] of Object.entries(publicConfig.shops)) {
    if (shop.manual) continue;
    assert.ok(shop.shipping ?? shop.rates, id + " ohne Versandtarif");
  }
});

test("Seidel-Zahlvarianten und Tamico-Suchlink sind vollständig", () => {
  const { seidel, tamico } = publicConfig.shops;
  assert.equal(Object.keys(seidel.rates).length, 4);
  assert.equal(seidel.timeoutMs, 170000);
  for (const rate of Object.values(seidel.rates)) {
    assert.equal(typeof rate.label, "string");
    assert.ok(Number.isSafeInteger(rate.fee));
  }
  assert.match(tamico.searchTemplate, /\{article\}/);
});

test("Artikelnummern-Regel: Muster und Maximalzahl", () => {
  assert.equal(articleRule.max, 10);
  assert.ok(ARTICLE_NUMBER.test("54476"));
  assert.ok(ARTICLE_NUMBER.test("TA-300054476"));
  assert.ok(ARTICLE_NUMBER.test("a".repeat(40)));
  assert.equal(ARTICLE_NUMBER.test("a".repeat(41)), false);
  assert.equal(ARTICLE_NUMBER.test("../etc/passwd"), false);
  assert.equal(ARTICLE_NUMBER.test(""), false);
});

test("Statustexte decken alle vorkommenden Statuswerte ab", () => {
  const { status } = publicConfig;
  for (const value of ["InStock", "LimitedAvailability", "OutOfStock", "SoldOut"]) {
    assert.ok(status.availability[value], value + " ohne Liefertext");
  }
  for (const value of ["manual_only", "no_exact_match", "ambiguous",
    "search_http_error", "product_http_error", "request_failed", "error_page"]) {
    assert.ok(status.api[value], value + " ohne Liefertext");
  }
  assert.equal(status.fallback.availability, "Lieferstatus prüfen");
  assert.equal(status.fallback.api, "Status unbekannt");
});
