// Preisfuchs: Preis- und Lagerabfrage für Modellbau-Shops.
//
// Ablauf pro Artikelnummer: Suchergebnisseite abrufen, daraus den
// eindeutigen Produktlink ermitteln, die Produktdetailseite auslesen
// und Preis sowie Lagerstatus melden. Fehler werden pro Artikel als
// `status` gemeldet, nie geworfen.
//
// Shop-Konfiguration, Artikelnummern-Regel, Statustexte und die
// öffentliche /api/config stehen in config.js.

import { ARTICLE_NUMBER, articleRule, publicConfig, shops } from "./config.js";


// ---------------------------------------------------------------------------
// Text-Helfer
// ---------------------------------------------------------------------------

// Entities der Shop-Seiten auflösen und Whitespace zusammenfassen.
function normalize(value) {
  return value.replace(/&(?:nbsp|#160|#x0*a0);/gi, " ")
    .replace(/&(?:euro|#8364|#x20ac);/gi, "€").replace(/\s+/g, " ").trim();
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
  const options = /** @type {RequestInit} */ ({ signal, redirect: "manual" });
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
    if (articles.length < 1 || articles.length > articleRule.max ||
        articles.some(article => !ARTICLE_NUMBER.test(article))) {
      return json({ error: "Erwartet werden 1 bis " + articleRule.max +
        " gültige Artikelnummern." }, 400);
    }

    // Doppelte Nummern nur einmal abfragen; Reihenfolge bleibt erhalten.
    const unique = [...new Set(articles.map(article => article.toUpperCase()))];
    const results = [];

    // Shop-spezifische Drosselung, sonst drei Artikel parallel.
    const parallelism = shops[shop].parallelism ?? 3;
    for (let i = 0; i < unique.length; i += parallelism) {
      results.push(...await Promise.all(unique.slice(i, i + parallelism)
        .map(article => checkArticle(shop, article))));
    }
    return json({ results });
  },
};
