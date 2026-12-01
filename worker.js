// Preisfuchs: Preis- und Lagerabfrage für Modellbau-Shops.
//
// Ablauf pro Artikelnummer: Suchergebnisseite abrufen, daraus den
// eindeutigen Produktlink ermitteln, die Produktdetailseite auslesen
// und Preis sowie Lagerstatus melden. Fehler werden pro Artikel als
// `status` gemeldet, nie geworfen.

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
// ---------------------------------------------------------------------------

const shops = {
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

// Konfiguration, die das Frontend über /api/config bezieht: Anzeigename,
// Versandtarife, Zahlungsvarianten, Tamico-Suchlink. Die Scraping- und
// Auswertungsfelder bleiben im Worker.
const publicConfig = {
  shops: Object.fromEntries(Object.entries(shops).map(([id, shop]) => {
    const config = { name: shop.name };
    if (shop.manual) config.manual = true;
    if (shop.shipping) config.shipping = shop.shipping;
    if (shop.rates) config.rates = shop.rates;
    if (shop.searchTemplate) config.searchTemplate = shop.searchTemplate;
    return [id, config];
  })),
};

// ---------------------------------------------------------------------------
// Text- und Nummern-Helfer
// ---------------------------------------------------------------------------

// Entities der Shop-Seiten auflösen und Whitespace zusammenfassen.
function normalize(value) {
  return value.replace(/&(?:nbsp|#160|#x0*a0);/gi, " ")
    .replace(/&(?:euro|#8364|#x20ac);/gi, "€").replace(/\s+/g, " ").trim();
}

// Alphanumerische Nummern aus einem Linktext; abschließende Punkte von
// Satzzeichen fallen weg.
function tokens(label) {
  return (label.match(/[A-Za-z0-9][A-Za-z0-9._/-]*/g) ?? [])
    .map(token => token.replace(/[.]+$/, ""));
}

// Artikelnummern vergleichbar machen: Groß- und Kleinschreibung egal,
// Tamiya-Präfixe entfernen, damit "TA-300054476" und "54476" gleich sind.
function sameNumber(a, b) {
  const key = value => value.toUpperCase().replace(/^(?:TA-?)?3000(?=\d{5}$)|^TA-?(?=\d{5}$)/, "");
  return key(a) === key(b);
}

// ---------------------------------------------------------------------------
// Links und HTTP
// ---------------------------------------------------------------------------

// Link relativ zur Suchseite auflösen und absichern: gleiche Origin,
// keine Zugangsdaten, kein Anker. Gibt null für unbrauchbare Ziele zurück.
function shopLink(href, base) {
  const target = href?.replace(/&(?:amp|#38|#x26);/gi, "&");
  if (!target || !URL.canParse(target, base)) return null;
  const url = new URL(target, base);
  if (url.origin !== base.origin || url.username || url.password) return null;
  url.hash = "";
  return url;
}

// Seite abrufen. Redirects werden von Hand gefolgt, damit shopLink das
// Ziel gegen Origin-Wechsel und Zugangsdaten prüfen kann.
async function get(url) {
  const signal = AbortSignal.timeout(8000);
  const options = { signal, redirect: "manual" };
  const response = await fetch(url, options);
  if (![301, 302, 303, 307, 308].includes(response.status)) return response;

  const next = shopLink(response.headers.get("Location"), new URL(url));
  if (!next) return response;
  await response.body?.cancel();
  return fetch(next, options);
}

// ---------------------------------------------------------------------------
// Suchergebnisseite
// ---------------------------------------------------------------------------

// Preismuster pro Shop. `amount` erkennt Beträge wie "1.234,56 €",
// `plainAmount` Beträge ohne Währungszeichen ("32.30") aus Microdata
// und JSON-LD.
const amount = /(\d+(?:[.,]\d{3})*[.,]\d{2})\s*€/.source;
const plainAmount = /(\d+(?:[.]\d{3})*[.]\d{2})/.source;
const pricePatterns = {
  seidel: new RegExp("\\bPreis:\\s*" + amount, "i"),
  bochum: new RegExp(amount + "\\s*$"),
  berlinski: new RegExp("^" + amount),
  metz: new RegExp("^" + plainAmount + "$"),
  rcfox: new RegExp("^" + plainAmount + "$"),
};

// Suchergebnisseite parsen: Seitentitel plus alle Produktlinks, die den
// Artikel eindeutig bezeichnen. Das Shop-spezifische steckt in der
// Shop-Konfiguration (matches, canonical, collect).
async function readSearch(response, search, shop, article) {
  let title = "";
  const links = new Set();

  const add = (href, label) => {
    const url = shopLink(href, search);
    if (!url || !shops[shop].matches(url, label, article)) return;
    links.add(shops[shop].canonical(url).href);
  };

  const rewriter = new HTMLRewriter().on("title", { text(chunk) { title += chunk.text; } });
  shops[shop].collect(rewriter, add);

  await rewriter.transform(response).arrayBuffer();
  return { title: normalize(title), links: [...links] };
}

// ---------------------------------------------------------------------------
// Produktdetailseite
// ---------------------------------------------------------------------------

// Produktdetailseite parsen: Preis aus der Shop-eigenen Preisquelle,
// Lagerstatus aus schema.org-Microdaten, Shop-spezifisches über
// interpretOffer; verifyOffer kann die Seite gegen die Artikelnummer prüfen.
async function readOffer(response, shop, article) {
  const page = { title: "", body: "", headings: [], labels: [], prices: [], products: [], sku: "" };
  const stock = new Set();

  const rewriter = new HTMLRewriter()
    .on("title", { text(chunk) { page.title += chunk.text; } })
    .on('[itemprop="availability"]', { element(el) {
      const value = el.getAttribute("href") ?? el.getAttribute("content");
      if (value) stock.add(value.split("/").pop());
    } })
    .on('[itemprop="sku"]', { text(chunk) { page.sku += chunk.text; } });

  // Shop-spezifische Preisquellen einsammeln.
  shops[shop].collectOffer(rewriter, page);

  await rewriter.transform(response).arrayBuffer();

  // Shop-spezifische Auswertung (z. B. Seidel-Labels, RCfox JSON-LD).
  shops[shop].interpretOffer?.(page, stock);

  // Seidel: Lagerstatus zusätzlich aus Textlabels ("Auf Lager – sofort lieferbar").
  for (const label of page.labels.map(normalize)) {
    if (/^auf lager\s*sofort lieferbar$/i.test(label)) stock.add("InStock");
    if (/^nicht lieferbar$/i.test(label)) stock.add("OutOfStock");
  }

  // Shop kann die Detailseite gegen die Artikelnummer verifizieren
  // (Metz: die Suchergebnisliste nennt die Nummer nicht).
  let verified = true;
  if (shops[shop].verifyOffer && !shops[shop].verifyOffer(page, article)) verified = false;

  // Preis: alle Fundstellen der Preisquellen; nur wenn sie übereinstimmen,
  // gilt der Preis als eindeutig.
  const candidates = new Set();
  for (const source of shops[shop].priceSources(page)) {
    const match = normalize(source).match(pricePatterns[shop]);
    if (match) candidates.add(Number(match[1].replace(/[.,]/g, "")));
  }

  return {
    priceCents: candidates.size === 1 ? [...candidates][0] : null,
    availability: stock.size === 1 ? [...stock][0] || null : null,
    verified,
  };
}

// ---------------------------------------------------------------------------
// Ablauf pro Artikel
// ---------------------------------------------------------------------------

// Einen Artikel in einem Shop suchen und auswerten.
async function checkArticle(shop, article) {
  const { search: base, param } = shops[shop];
  const search = new URL(base);
  search.searchParams.set(param, article);

  const row = {
    article,
    links: { search: search.href, product: null },
    priceCents: null,
    availability: null,
  };

  try {
    const response = await get(search);
    if (!response.ok) {
      await response.body?.cancel();
      return { ...row, status: "search_http_error", httpStatus: response.status };
    }

    const { title, links } = await readSearch(response, search, shop, article);
    if (!links.length) {
      // Fehlerseiten der Shops erkennen (Wartung, Sperre, 404).
      const status = /404|access denied/i.test(title) ? "error_page" : "no_exact_match";
      return { ...row, status };
    }
    // Mehrere Kandidaten: Lässt sich der Shop eindeutig verifizieren
    // (Metz-SKU), entscheiden die Detailseiten; sonst bleibt es mehrdeutig.
    if (links.length > 1 && shops[shop].verifyOffer) {
      const confirmed = [];
      for (const link of links.slice(0, 4)) {
        const detail = await get(link);
        if (!detail.ok) { await detail.body?.cancel(); continue; }
        const { verified, ...offer } = await readOffer(detail, shop, article);
        if (verified) confirmed.push({ link, offer });
      }
      if (confirmed.length === 1) {
        row.links.product = confirmed[0].link;
        return { ...row, status: "found", ...confirmed[0].offer };
      }
      if (confirmed.length > 1) {
        return { ...row, status: "ambiguous", candidates: confirmed.map(entry => entry.link) };
      }
      return { ...row, status: "no_exact_match" };
    }
    if (links.length > 1) return { ...row, status: "ambiguous", candidates: links };

    row.links.product = links[0];
    const detail = await get(links[0]);
    if (!detail.ok) {
      await detail.body?.cancel();
      return { ...row, status: "product_http_error", httpStatus: detail.status };
    }

    // Shop konnte die Detailseite nicht der Artikelnummer zuordnen →
    // so melden wie ein fehlender Treffer.
    const { verified, ...offer } = await readOffer(detail, shop, article);
    if (!verified) return { ...row, status: "no_exact_match" };
    return { ...row, status: "found", ...offer };
  } catch (error) {
    return { ...row, status: "request_failed", error: error.message };
  }
}

// ---------------------------------------------------------------------------
// HTTP-Schnittstelle
//
// GET /api/config
// Antwort: { shops: { <id>: { name, manual?, shipping?, rates?, searchTemplate? } } }
//
// GET /api?shop=<id>&articles=<1 bis 10 Artikelnummern>
// Antwort: { results: [{ article, links, priceCents, availability, status }] }
// ---------------------------------------------------------------------------

const MAX_ARTICLES = 10;
const ARTICLE_NUMBER = /^[a-z0-9][a-z0-9._/-]{0,39}$/i;

export default {
  async fetch(request) {
    const json = (data, status = 200, extraHeaders = {}) => {
      const headers = new Headers(extraHeaders);
      headers.set("Cache-Control", "no-store");
      return Response.json(data, { status, headers });
    };

    const url = new URL(request.url);
    if (url.pathname === "/api/config") {
      if (request.method !== "GET") {
        return json({ error: "Diese Methode ist nicht verfügbar." }, 405, { Allow: "GET" });
      }
      return json(publicConfig);
    }
    if (url.pathname !== "/api") return json({ error: "Dieser Pfad existiert nicht." }, 404);
    if (request.method !== "GET") {
      return json({ error: "Diese Methode ist nicht verfügbar." }, 405, { Allow: "GET" });
    }

    const shop = url.searchParams.get("shop");
    const articles = (url.searchParams.get("articles") ?? "").trim().split(/[\s,;]+/).filter(Boolean);

    if (!Object.hasOwn(shops, shop) || shops[shop].manual) {
      return json({ error: "shop muss seidel, bochum, berlinski, metz oder rcfox sein." }, 400);
    }
    if (articles.length < 1 || articles.length > MAX_ARTICLES ||
        articles.some(article => !ARTICLE_NUMBER.test(article))) {
      return json({ error: "Erwartet werden 1 bis 10 gültige Artikelnummern." }, 400);
    }

    // Doppelte Nummern nur einmal abfragen; Reihenfolge bleibt erhalten.
    const unique = [...new Set(articles.map(article => article.toUpperCase()))];
    const results = [];

    // Seidel drosseln (sequenziell abrufen), sonst drei Artikel parallel.
    const parallelism = shop === "seidel" ? 1 : 3;
    for (let i = 0; i < unique.length; i += parallelism) {
      results.push(...await Promise.all(unique.slice(i, i + parallelism)
        .map(article => checkArticle(shop, article))));
    }
    return json({ results });
  },
};
