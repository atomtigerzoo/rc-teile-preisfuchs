// Reine Nummern-Helfer; config.js nutzt sie für die Treffer-Erkennung,
// die Tests prüfen sie direkt.

// Alphanumerische Nummern aus einem Linktext; abschließende Punkte von
// Satzzeichen fallen weg.
export function tokens(label) {
  return (label.match(/[A-Za-z0-9][A-Za-z0-9._/-]*/g) ?? [])
    .map(token => token.replace(/[.]+$/, ""));
}

// Artikelnummern vergleichbar machen: Groß- und Kleinschreibung egal,
// Tamiya-Präfixe entfernen, damit "TA-300054476" und "54476" gleich sind.
export function sameNumber(a, b) {
  const key = value => value.toUpperCase().replace(/^(?:TA-?)?3000(?=\d{5}$)|^TA-?(?=\d{5}$)/, "");
  return key(a) === key(b);
}
