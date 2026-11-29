const shops = {
  seidel: ["Seidel", "https://www.modellbau-seidel.de/index.php?incl=9&sfirma=alle&mth3=sinfo", "sbest"],
  bochum: ["Bochum", "https://www.modellbau-bochum.de/search/", "qs"],
  berlinski: ["Berlinski", "https://www.modellbau-berlinski.de/katalog/search", "do"],
  tamico: ["Tamico", "https://tamico.de/", null],
};

const amount = /(\d+(?:[.,]\d{3})*[.,]\d{2})\s*€/.source;
const prices = {
  seidel: new RegExp("\\bPreis:\\s*" + amount, "i"),
  bochum: new RegExp(amount + "\\s*$"),
  berlinski: new RegExp("^" + amount),
};

function normalize(value) {
  return value.replace(/&(?:nbsp|#160|#x0*a0);/gi, " ")
    .replace(/&(?:euro|#8364|#x20ac);/gi, "€").replace(/\s+/g, " ").trim();
}

function sameNumber(a, b) {
  const key = value => value.toUpperCase().replace(/^(?:TA-?)?3000(?=\d{5}$)|^TA-?(?=\d{5}$)/, "");
  return key(a) === key(b);
}

function shopLink(href, base) {
  const target = href?.replace(/&(?:amp|#38|#x26);/gi, "&");
  if (!target || !URL.canParse(target, base)) return null;
  const url = new URL(target, base);
  if (url.origin !== base.origin || url.username || url.password) return null;
  url.hash = "";
  return url;
}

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

async function readSearch(response, search, shop, article) {
  let title = "";
  let candidate;
  let card;
  const links = new Set();

  function add(href, label) {
    const url = shopLink(href, search);
    if (!url) return;
    const matches = shop === "seidel"
      ? url.pathname === "/index.php" && url.searchParams.has("firma") &&
        sameNumber(url.searchParams.get("best") ?? "", article)
      : (label.match(/[A-Za-z0-9][A-Za-z0-9._/-]*/g) ?? [])
        .some(token => sameNumber(token.replace(/[.]+$/, ""), article));
    if (!matches) return;
    if (shop === "seidel") {
      const { searchParams } = url;
      url.search = new URLSearchParams({
        firma: searchParams.get("firma"),
        best: searchParams.get("best"),
      });
    } else {
      url.searchParams.delete("slotID");
    }
    links.add(url.href);
  }

  const rewriter = new HTMLRewriter()
    .on("title", { text(chunk) { title += chunk.text; } });

  if (shop === "seidel") {
    rewriter.on('a[href*="best="]', { element(el) { add(el.getAttribute("href"), ""); } });
  } else if (shop === "bochum") {
    rewriter.on(".product-list .productbox-title a[href]", {
      element(el) {
        candidate = { href: el.getAttribute("href"), label: "" };
        const current = candidate;
        el.onEndTag(() => add(current.href, current.label));
      },
      text(chunk) { candidate.label += chunk.text; },
    });
  } else {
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
  }

  await rewriter.transform(response).arrayBuffer();
  return { title: normalize(title), links: [...links] };
}

async function readOffer(response, shop) {
  let title = "";
  let body = "";
  const headings = [];
  const seidelLabels = [];
  const stock = new Set();

  const rewriter = new HTMLRewriter()
    .on("title", { text(chunk) { title += chunk.text; } })
    .on("body", { text(chunk) {
      if (shop === "seidel" && body.length < 80000) {
        body += chunk.text + (chunk.lastInTextNode ? " " : "");
      }
    } })
    .on("h2", {
      element() { headings.push(""); },
      text(chunk) { headings[headings.length - 1] += chunk.text; },
    })
    .on('[itemprop="availability"]', { element(el) {
      const value = el.getAttribute("href") ?? el.getAttribute("content");
      if (value) stock.add(value.split("/").pop());
    } });

  if (shop === "seidel") {
    rewriter.on('a[href*="incl=15"] font', {
      element() { seidelLabels.push(""); },
      text(chunk) { seidelLabels[seidelLabels.length - 1] += chunk.text; },
    });
  }

  await rewriter.transform(response).arrayBuffer();

  for (const label of seidelLabels.map(normalize)) {
    if (/^auf lager\s*sofort lieferbar$/i.test(label)) stock.add("InStock");
    if (/^nicht lieferbar$/i.test(label)) stock.add("OutOfStock");
  }

  const sources = { seidel: [body], bochum: [title], berlinski: headings };
  const candidates = new Set();
  for (const source of sources[shop]) {
    const match = normalize(source).match(prices[shop]);
    if (match) candidates.add(Number(match[1].replace(/[.,]/g, "")));
  }

  return {
    priceCents: candidates.size === 1 ? [...candidates][0] : null,
    availability: stock.size === 1 ? [...stock][0] || null : null,
  };
}

async function checkArticle(shop, article) {
  const [, base, param] = shops[shop];
  const search = new URL(base);
  if (param) search.searchParams.set(param, article);
  else search.hash = "bms_q=" + encodeURIComponent(article) + "|filter";

  const row = {
    article,
    links: { search: search.href, product: null },
    priceCents: null,
    availability: null,
  };
  if (!param) return { ...row, status: "manual_only" };

  try {
    const response = await get(search);
    if (!response.ok) {
      await response.body?.cancel();
      return { ...row, status: "search_http_error", httpStatus: response.status };
    }

    const { title, links } = await readSearch(response, search, shop, article);
    if (!links.length) {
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

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin");
    const allowedOrigin = env.SITE_ORIGIN?.trim();
    const json = (data, status = 200, extraHeaders = {}) => {
      const headers = new Headers(extraHeaders);
      headers.set("Vary", "Origin");
      headers.set("Cache-Control", "no-store");
      if (origin && origin === allowedOrigin) {
        headers.set("Access-Control-Allow-Origin", origin);
      }
      return Response.json(data, { status, headers });
    };

    const url = new URL(request.url);
    if (url.pathname !== "/" && url.pathname !== "/api") return json({ error: "Dieser Pfad existiert nicht." }, 404);
    if (request.method !== "GET") {
      return json({ error: "Diese Methode ist nicht verfügbar." }, 405, { Allow: "GET" });
    }

    const shop = url.searchParams.get("shop");
    const articles = (url.searchParams.get("articles") ?? "").trim().split(/[\s,;]+/).filter(Boolean);
    if (!Object.hasOwn(shops, shop)) {
      return json({ error: "shop muss seidel, bochum, berlinski oder tamico sein." }, 400);
    }
    if (articles.length < 1 || articles.length > 10 ||
        articles.some(article => !/^[a-z0-9][a-z0-9._/-]{0,39}$/i.test(article))) {
      return json({ error: "Erwartet werden 1 bis 10 gültige Artikelnummern." }, 400);
    }

    const unique = [...new Set(articles.map(article => article.toUpperCase()))];
    const results = [];
    const parallelism = shop === "seidel" ? 1 : 3;
    for (let i = 0; i < unique.length; i += parallelism) {
      results.push(...await Promise.all(unique.slice(i, i + parallelism).map(article => checkArticle(shop, article))));
    }
    return json({ shop: shops[shop][0], currency: "EUR", results });
  },
};
