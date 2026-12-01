// Versandberechnung für das Frontend, an die Tarife aus /api/config
// gebunden (fee, freeFrom, tiers); die Tests prüfen sie direkt.

// Versandkosten zu einem Warenwert: gestaffelt (RCFOX) oder pauschal.
export function shippingFor(rate, subtotal) {
  if (rate.tiers) {
    const tier = rate.tiers.find(([limit]) => subtotal <= limit);
    return tier ? tier[1] : 0;
  }
  return subtotal >= (rate.freeFrom ?? Infinity) ? 0 : rate.fee;
}

// Grundtarif für die Hinweiszeile, solange kein Warenwert bekannt ist.
export function baseFee(rate) {
  return rate.tiers ? rate.tiers[0][1] : rate.fee;
}
