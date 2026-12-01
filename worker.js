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
// priceSources  Liefert die Textquellen, aus denen der Preis gelesen wird.
// ---------------------------------------------------------------------------

const shops = {
  seidel: {
    name: "Seidel",
    search: "https://www.modellbau-seidel.de/index.php?incl=9&sfirma=alle&mth3=sinfo",
    param: "sbest",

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

// Preismuster pro Shop. `amount` erkennt Beträge wie "1.234,56 €".
const amount = /(\d+(?:[.,]\d{3})*[.,]\d{2})\s*€/.source;
const pricePatterns = {
  seidel: new RegExp("\\bPreis:\\s*" + amount, "i"),
  bochum: new RegExp(amount + "\\s*$"),
  berlinski: new RegExp("^" + amount),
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

// Produktdetailseite parsen: Preis aus der Shop-eigenen Preisquelle und
// Lagerstatus aus schema.org-Microdaten; bei Seidel zusätzlich aus
// Textlabels der Detailansicht.
async function readOffer(response, shop) {
  const page = { title: "", body: "", headings: [], labels: [] };
  const stock = new Set();

  const rewriter = new HTMLRewriter()
    .on("title", { text(chunk) { page.title += chunk.text; } })
    .on('[itemprop="availability"]', { element(el) {
      const value = el.getAttribute("href") ?? el.getAttribute("content");
      if (value) stock.add(value.split("/").pop());
    } });

  // Shop-spezifische Preisquellen einsammeln.
  shops[shop].collectOffer(rewriter, page);

  await rewriter.transform(response).arrayBuffer();

  // Seidel: Lagerstatus zusätzlich aus Textlabels ("Auf Lager – sofort lieferbar").
  for (const label of page.labels.map(normalize)) {
    if (/^auf lager\s*sofort lieferbar$/i.test(label)) stock.add("InStock");
    if (/^nicht lieferbar$/i.test(label)) stock.add("OutOfStock");
  }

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
    if (links.length > 1) return { ...row, status: "ambiguous", candidates: links };

    row.links.product = links[0];
    const detail = await get(links[0]);
    if (!detail.ok) {
      await detail.body?.cancel();
      return { ...row, status: "product_http_error", httpStatus: detail.status };
    }

    return { ...row, status: "found", ...await readOffer(detail, shop) };
  } catch (error) {
    return { ...row, status: "request_failed", error: error.message };
  }
}

// ---------------------------------------------------------------------------
// HTTP-Schnittstelle
//
// GET /api?shop=<name>&articles=<1 bis 10 Artikelnummern>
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
    if (url.pathname !== "/api") return json({ error: "Dieser Pfad existiert nicht." }, 404);
    if (request.method !== "GET") {
      return json({ error: "Diese Methode ist nicht verfügbar." }, 405, { Allow: "GET" });
    }

    const shop = url.searchParams.get("shop");
    const articles = (url.searchParams.get("articles") ?? "").trim().split(/[\s,;]+/).filter(Boolean);

    if (!Object.hasOwn(shops, shop)) {
      return json({ error: "shop muss seidel, bochum oder berlinski sein." }, 400);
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
