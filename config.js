// Shop-Konfiguration: alles, was Worker und Frontend gemeinsam kennen —
// die Shops mit Such- und Auswertungsfeldern, die Artikelnummern-Regel,
// die Statustexte und die öffentliche /api/config-Sicht.

import { sameNumber, tokens } from "./numbers.js";

// ---------------------------------------------------------------------------
// Shop-Konfiguration
//
// search    Suchergebnisseite des Shops.
// param     Query-Parameter, über den die Artikelnummer übergeben wird.
// matches   Gehört der Suchtreffer (Produkt-URL, Linktext) zum Artikel?
// canonical Produktlink auf die stabilen Parameter kürzen.
// collect   Registriert die HTMLRewriter-Handler, die Suchtreffer melden.
// collectOffer  Registriert die Handler für die Preisquellen der Detailseite.
// interpretOffer    Wertet gesammelte Shop-Daten aus (Preisquellen, Bestand).
// priceSources  Liefert die Textquellen, aus denen der Preis gelesen wird.
// verifyOffer   Prüft optional die Detailseite gegen die Artikelnummer.
// name      Anzeigename im Frontend (über /api/config).
// shipping  Versandkosten in Cent: fee, freeFrom (versandfrei ab diesem
//           Warenwert), tiers ([Warenwert-Obergrenze, Gebühr]), maxTotal
//           (Obergrenze, ab der die Zahlungart abgelehnt wird).
// rates     Versand- und Zahlungsvarianten mit label (Seidel).
// manual    true: wird nicht gescraped, dient nur der Konfiguration (Tamico).
// searchTemplate  Suchlink-Vorlage mit {article}-Platzhalter (Tamico).
// parallelism  Artikel parallel abfragen (Standard 3; Seidel 1).
// timeoutMs  Zeitbudget des Frontends für die Abfrage dieses Shops.
// ---------------------------------------------------------------------------

export const shops = {
  seidel: {
    name: "Seidel",
    search: "https://www.modellbau-seidel.de/index.php?incl=9&sfirma=alle&mth3=sinfo",
    param: "sbest",

    // Seidel unterscheidet Versandart und Zahlungsart; PayPal ist auf
    // einen Gesamtbetrag von 100 € begrenzt, versandfrei ab 199 € Warenwert.
    rates: {
      bankStandard: { label: "Standard mit Banküberweisung", fee: 399, freeFrom: 19900 },
      paypalStandard: { label: "Standard mit PayPal", fee: 599, maxTotal: 100000 },
      bankPackage: { label: "Paket mit Banküberweisung", fee: 799 },
      paypalPackage: { label: "Paket mit PayPal", fee: 799, maxTotal: 100000 },
    },

    // Seidel fragt sequenziell ab und braucht deshalb mehr Zeit.
    parallelism: 1,
    timeoutMs: 170000,

    // Die Suchergebnisse verlinken Produkte direkt; die Bestellnummer
    // steckt im best=-Parameter, daneben muss firma gesetzt sein.
    matches(url, label, article) {
      return url.pathname === "/index.php" && url.searchParams.has("firma") &&
        sameNumber(url.searchParams.get("best") ?? "", article);
    },

    // Link auf firma und best kürzen, damit er ohne Sitzung aufrufbar bleibt.
    canonical(url) {
      url.search = new URLSearchParams({
        firma: url.searchParams.get("firma"),
        best: url.searchParams.get("best"),
      });
      return url;
    },

    collect(rewriter, add) {
      rewriter.on('a[href*="best="]', { element(el) { add(el.getAttribute("href"), ""); } });
    },

    // Preisquelle ist der Seitentext; die Lagerlabels sammeln wir getrennt.
    collectOffer(rewriter, page) {
      rewriter
        .on("body", { text(chunk) {
          if (page.body.length < 80000) {
            page.body += chunk.text + (chunk.lastInTextNode ? " " : "");
          }
        } })
        .on('a[href*="incl=15"] font', {
          element() { page.labels.push(""); },
          text(chunk) { page.labels[page.labels.length - 1] += chunk.text; },
        });
    },

    priceSources: page => [page.body],
  },

  bochum: {
    name: "Bochum",
    search: "https://www.modellbau-bochum.de/search/",
    param: "qs",
    shipping: { fee: 695, freeFrom: 20000 },

    // Die Trefferliste zeigt Produktlinks; die Artikelnummer muss als
    // eigenständige Nummer im Linktext vorkommen.
    matches(url, label, article) {
      return tokens(label).some(token => sameNumber(token, article));
    },

    // Tracking-Parameter entfernen.
    canonical(url) {
      url.searchParams.delete("slotID");
      return url;
    },

    collect(rewriter, add) {
      let candidate;
      rewriter.on(".product-list .productbox-title a[href]", {
        element(el) {
          candidate = { href: el.getAttribute("href"), label: "" };
          const current = candidate;
          el.onEndTag(() => add(current.href, current.label));
        },
        text(chunk) { candidate.label += chunk.text; },
      });
    },

    // Der Preis steht im Seitentitel; der Lagerstatus kommt aus den
    // Microdaten, die readOffer bereits sammelt.
    collectOffer() {},

    priceSources: page => [page.title],
  },

  berlinski: {
    name: "Berlinski",
    search: "https://www.modellbau-berlinski.de/katalog/search",
    param: "do",
    shipping: { fee: 599, freeFrom: 15000 },

    // Wie Bochum: Artikelnummer als eigene Nummer im Linktext.
    matches(url, label, article) {
      return tokens(label).some(token => sameNumber(token, article));
    },

    // Tracking-Parameter entfernen.
    canonical(url) {
      url.searchParams.delete("slotID");
      return url;
    },

    // Produktkarten: Hersteller und Produktname bilden gemeinsam den Linktext.
    collect(rewriter, add) {
      let card;
      rewriter
        .on(".artbox", { element(el) {
          card = { href: null, label: "" };
          const current = card;
          el.onEndTag(() => add(current.href, current.label));
        } })
        .on(".artbox .manufacturer", { text(chunk) {
          card.label += chunk.text + (chunk.lastInTextNode ? " " : "");
        } })
        .on(".artbox .title a[href]", { element(el) { card.href = el.getAttribute("href"); } });
    },

    // Preisquelle sind die Überschriften der Detailseite.
    collectOffer(rewriter, page) {
      rewriter.on("h2", {
        element() { page.headings.push(""); },
        text(chunk) { page.headings[page.headings.length - 1] += chunk.text; },
      });
    },

    priceSources: page => page.headings,
  },

  metz: {
    name: "Metz",
    search: "https://modellbau-metz.com/katalog/search",
    param: "do",
    shipping: { fee: 595 },

    // Die Trefferliste nennt die Artikelnummer weder im Link noch im
    // Titel. Jeder Kartentreffer gilt daher als Kandidat; ob wirklich
    // der gesuchte Artikel dahintersteckt, prüft verifyOffer anhand der
    // SKU der Detailseite.
    matches() { return true; },

    canonical: url => url,

    // Produktkarten: Der Beschreibungslink führt zur Detailseite.
    collect(rewriter, add) {
      let card;
      rewriter
        .on(".artbox", { element(el) {
          card = { href: null, label: "" };
          const current = card;
          el.onEndTag(() => add(current.href, current.label));
        } })
        .on(".artbox .description a[href]", { element(el) { card.href = el.getAttribute("href"); } });
    },

    // Preisquelle sind die Microdata-Preise der Detailseite.
    collectOffer(rewriter, page) {
      rewriter.on('span[itemprop="price"]', { text(chunk) { page.prices.push(chunk.text); } });
    },

    priceSources: page => page.prices,

    // Die SKU ("TA300054476") muss zur Artikelnummer passen.
    verifyOffer(page, article) {
      return tokens(page.sku).some(token => sameNumber(token, article));
    },
  },

  rcfox: {
    name: "RCFOX",
    search: "https://www.rcfox.de/search",
    param: "qs",
    shipping: { tiers: [[2500, 390], [6000, 490], [15000, 590]], freeFrom: 15000 },

    // Die Artikelnummer steckt im URL-Slug des Produktlinks
    // ("SD300054476-…"), nicht im Linktext; Herstellerpräfix (SD, HT, KY)
    // fällt weg, wenn direkt Ziffern folgen.
    matches(url, label, article) {
      return url.pathname.split(/[^A-Za-z0-9]+/).filter(Boolean)
        .map(token => token.replace(/^[A-Za-z]+(?=\d)/, ""))
        .some(token => sameNumber(token, article));
    },

    canonical: url => url,

    collect(rewriter, add) {
      // RCfox setzt die Klasse direkt auf den Anker, nicht auf den Container.
      rewriter.on("a.productbox-title[href]", { element(el) { add(el.getAttribute("href"), ""); } });
    },

    // Preis und Lagerstatus stehen im JSON-LD der Detailseite
    // (schema.org/Product mit offers.price und offers.availability).
    collectOffer(rewriter, page) {
      let script;
      rewriter.on('script[type="application/ld+json"]', {
        element(el) {
          script = { text: "" };
          el.onEndTag(() => {
            try {
              const data = JSON.parse(script.text);
              for (const entry of Array.isArray(data) ? data : [data]) {
                if (entry["@type"] === "Product") page.products.push(entry);
              }
            } catch {
              // Unvollständiges oder nicht-Produkt-Schema bleibt unbeachtet.
            }
          });
        },
        text(chunk) { script.text += chunk.text; },
      });
    },

    interpretOffer(page, stock) {
      const product = page.products[0];
      if (!product) return;
      page.product = product;
      const availability = product.offers?.availability;
      if (availability) stock.add(availability.split("/").pop());
    },

    priceSources: page => page.product ? [String(page.product.offers.price)] : [],
  },

  // Tamico wird nicht gescraped: Das Frontend baut nur den Suchlink,
  // der Rest bleibt manuell.
  tamico: {
    name: "Tamico",
    manual: true,
    searchTemplate: "https://tamico.de/#bms_q={article}|filter",
    shipping: { fee: 499, freeFrom: 15000 },
  },
};

// Artikelnummern: Muster und Maximalzahl gelten im Worker als Prüfung
// und im Frontend als Eingabehinweis; geteilt über /api/config.
export const articleRule = {
  pattern: "^[a-z0-9][a-z0-9._/-]{0,39}$",
  max: 10,
};

export const ARTICLE_NUMBER = new RegExp(articleRule.pattern, "i");

// Liefertexte für die Statuswerte der API: schema.org-Vokabular des
// gefundenen Bestands und die Such- und Fehlerstatus.
export const statusLabels = {
  availability: {
    InStock: "Auf Lager", LimitedAvailability: "Begrenzt verfügbar",
    OutOfStock: "Nicht auf Lager", SoldOut: "Ausverkauft",
    Discontinued: "Nicht mehr lieferbar", PreOrder: "Vorbestellbar",
    BackOrder: "Nachbestellung", PreSale: "Vorverkauf", InStoreOnly: "Nur im Laden",
  },
  api: {
    manual_only: "Manuell prüfen", no_exact_match: "Kein eindeutiger Treffer",
    ambiguous: "Mehrere Treffer", search_http_error: "Suche fehlgeschlagen",
    product_http_error: "Produktseite nicht abrufbar", request_failed: "Abruf fehlgeschlagen",
    error_page: "Shop meldet einen Fehler",
  },
  fallback: { availability: "Lieferstatus prüfen", api: "Status unbekannt" },
};

// Öffentliche Sicht für das Frontend: Anzeigename, Versandtarife,
// Zahlungsvarianten, Tamico-Suchlink, Zeitbudget. Scraping- und
// Auswertungsfelder bleiben im Worker.
export const publicConfig = {
  article: articleRule,
  status: statusLabels,
  shops: Object.fromEntries(Object.entries(shops).map(([id, shop]) => {
    const config = { name: shop.name };
    if (shop.manual) config.manual = true;
    if (shop.shipping) config.shipping = shop.shipping;
    if (shop.rates) config.rates = shop.rates;
    if (shop.searchTemplate) config.searchTemplate = shop.searchTemplate;
    if (shop.timeoutMs) config.timeoutMs = shop.timeoutMs;
    return [id, config];
  })),
};
