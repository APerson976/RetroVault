/**
 * Cloudflare Pages Function: /api/scrape
 *
 * Server-side keyless scraper & image proxy for RetroVault on Cloudflare Pages.
 * Supports:
 *  - ?action=tgdb&name=...&platform=...
 *  - ?action=launchbox&name=...&platform=...&region=... (Front Box Art only, rate-limit safe)
 *  - ?action=proxy_image&url=...
 */

const TGDB_PLATFORMS = {
  NES: 7,
  SNES: 6,
  GB: 4,
  GBC: 41,
  GBA: 5,
  Genesis: 36
};

const LAUNCHBOX_PLATFORM_NAMES = {
  NES: 'Nintendo Entertainment System',
  SNES: 'Super Nintendo Entertainment System',
  GB: 'Nintendo Game Boy',
  GBC: 'Nintendo Game Boy Color',
  GBA: 'Nintendo Game Boy Advance',
  Genesis: 'Sega Genesis'
};

const LAUNCHBOX_REGION_ORDER = {
  USA: ['North America', 'United States', 'World', 'Europe', 'Japan'],
  Europe: ['Europe', 'United Kingdom', 'World', 'North America', 'United States', 'Japan'],
  Japan: ['Japan', 'Asia', 'World', 'North America', 'United States', 'Europe'],
  World: ['World', 'North America', 'United States', 'Europe', 'Japan']
};

const ALLOWED_IMAGE_HOSTS = [
  'cdn.thegamesdb.net',
  'images.launchbox-app.com'
];

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

function corsHeaders(extra = {}) {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    ...extra
  };
}

function jsonResponse(data, status = 200, maxAge = 600) {
  return new Response(JSON.stringify(data), {
    status,
    headers: corsHeaders({
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': `public, max-age=${maxAge}`
    })
  });
}

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeTitle(str) {
  return decodeHtmlEntities(str)
    .toLowerCase()
    .replace(/\bmegaman\b/g, 'mega man')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function scoreTitleMatch(queryTitle, candidateTitle) {
  const qNorm = normalizeTitle(queryTitle);
  const cNorm = normalizeTitle(candidateTitle);
  if (!qNorm || !cNorm) return 0;
  if (qNorm === cNorm) return 100;

  const qTokens = qNorm.split(' ').filter(Boolean);
  const cTokens = cNorm.split(' ').filter(Boolean);
  if (!qTokens.length || !cTokens.length) return 0;

  // Enforce trailing sequel number match when present
  const qNum = qTokens[qTokens.length - 1];
  const cNum = cTokens[cTokens.length - 1];
  if (/^(?:[2-9]|ii|iii|iv|v|vi)$/.test(qNum) && qNum !== cNum) {
    return 0;
  }

  const cSet = new Set(cTokens);
  let hits = 0;
  for (const t of qTokens) {
    if (cSet.has(t)) hits++;
  }
  const ratio = hits / qTokens.length;
  if (ratio < 0.8) return 0;

  const extraPenalty = Math.max(0, cTokens.length - qTokens.length) * 5;
  return Math.max(1, Math.round(ratio * 90) - extraPenalty);
}

/**
 * 1. Keyless TheGamesDB Scraper
 */
async function handleTheGamesDb(name, platform) {
  const platformId = TGDB_PLATFORMS[platform] || '';
  const params = new URLSearchParams({ name });
  if (platformId) params.set('platform_id[]', String(platformId));

  const searchUrl = `https://thegamesdb.net/search.php?${params.toString()}`;
  const resp = await fetch(searchUrl, {
    headers: {
      'User-Agent': UA,
      'Accept': 'text/html,application/xhtml+xml',
      'Referer': 'https://thegamesdb.net/'
    }
  });

  if (!resp.ok) {
    return jsonResponse({ results: [], error: `TGDB HTTP ${resp.status}` }, 200, 120);
  }

  const html = await resp.text();
  const results = [];
  const seen = new Set();

  const imgRegex = /(?:https:\/\/cdn\.thegamesdb\.net)?\/images\/(?:thumb|small|medium|original)\/boxart\/(front|back)\/(\d+-\d+\.(?:jpg|jpeg|png|webp))/gi;
  let match;
  while ((match = imgRegex.exec(html)) !== null) {
    const side = match[1].toLowerCase() === 'back' ? 'Back' : 'Front';
    const filePart = match[2];
    const medUrl = `https://cdn.thegamesdb.net/images/medium/boxart/${match[1].toLowerCase()}/${filePart}`;
    if (!seen.has(medUrl)) {
      seen.add(medUrl);
      results.push({
        artUrl: medUrl,
        title: name,
        source: `TheGamesDB (${side})`
      });
    }
    if (results.length >= 16) break;
  }

  return jsonResponse({ results }, 200, 900);
}

/**
 * 2. Rate-Limit-Safe LaunchBox Games Database Scraper (Front Box Art ONLY)
 *    - Fetches at most 1 search page + 1 top-matching game details page
 *    - Extracts strictly "Box - Front" images (max 2 covers) to avoid rate limits
 */
async function handleLaunchBoxFrontBox(name, platform, region = 'USA') {
  const targetPlatform = LAUNCHBOX_PLATFORM_NAMES[platform] || '';
  const searchUrl = `https://gamesdb.launchbox-app.com/games/results/${encodeURIComponent(name)}`;

  const searchResp = await fetch(searchUrl, {
    headers: {
      'User-Agent': UA,
      'Accept': 'text/html,application/xhtml+xml',
      'Referer': 'https://gamesdb.launchbox-app.com/'
    }
  });

  if (!searchResp.ok) {
    return jsonResponse({ results: [], error: `LaunchBox HTTP ${searchResp.status}` }, 200, 300);
  }

  const searchHtml = await searchResp.text();

  // Match game result cards linking to /games/details/{id}-{slug}
  const cardRegex = /<a[^>]+href=["'](\/games\/details\/(\d+)[^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let bestMatch = null;
  let m;

  while ((m = cardRegex.exec(searchHtml)) !== null) {
    const detailPath = m[1];
    const blockText = decodeHtmlEntities(m[3]);
    if (!blockText) continue;

    // Platform filter: if targetPlatform is known, require the card text to mention it
    if (targetPlatform && !blockText.toLowerCase().includes(targetPlatform.toLowerCase())) {
      continue;
    }

    // Extract title portion before platform name
    const titlePart = targetPlatform
      ? blockText.split(new RegExp(targetPlatform.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'))[0].trim()
      : blockText;

    const score = scoreTitleMatch(name, titlePart || blockText);
    if (score > 0 && (!bestMatch || score > bestMatch.score)) {
      bestMatch = {
        score,
        detailUrl: `https://gamesdb.launchbox-app.com${detailPath}`,
        matchedTitle: titlePart || name
      };
    }
  }

  if (!bestMatch) {
    return jsonResponse({ results: [] }, 200, 900);
  }

  // Fetch ONLY the single top-matching game page
  const detailResp = await fetch(bestMatch.detailUrl, {
    headers: {
      'User-Agent': UA,
      'Accept': 'text/html,application/xhtml+xml',
      'Referer': searchUrl
    }
  });

  if (!detailResp.ok) {
    return jsonResponse({ results: [], error: `LaunchBox Detail HTTP ${detailResp.status}` }, 200, 300);
  }

  const detailHtml = await detailResp.text();
  const frontCandidates = [];
  const seenUrls = new Set();

  // Extract ONLY images explicitly tagged as "Box - Front"
  const imgTagRegex = /<img\b[^>]*>/gi;
  let imgMatch;
  while ((imgMatch = imgTagRegex.exec(detailHtml)) !== null) {
    const tag = imgMatch[0];
    if (!/Box\s*-\s*Front/i.test(tag)) continue;

    const srcMatch = tag.match(/\b(?:src|data-src)=["'](https:\/\/images\.launchbox-app\.com\/[^"']+)["']/i);
    if (!srcMatch) continue;

    const imgUrl = srcMatch[1];
    if (seenUrls.has(imgUrl)) continue;
    seenUrls.add(imgUrl);

    const altMatch = tag.match(/\balt=["']([^"']*)["']/i);
    const altText = decodeHtmlEntities(altMatch ? altMatch[1] : '');

    frontCandidates.push({
      artUrl: imgUrl,
      altText
    });
  }

  // Sort strictly by preferred region and cap at 2 front covers to prevent rate limiting
  const regionPrefs = LAUNCHBOX_REGION_ORDER[region] || LAUNCHBOX_REGION_ORDER.USA;
  frontCandidates.sort((a, b) => {
    const rankA = regionPrefs.findIndex((r) => a.altText.toLowerCase().includes(r.toLowerCase()));
    const rankB = regionPrefs.findIndex((r) => b.altText.toLowerCase().includes(r.toLowerCase()));
    const scoreA = rankA === -1 ? 99 : rankA;
    const scoreB = rankB === -1 ? 99 : rankB;
    return scoreA - scoreB;
  });

  const results = frontCandidates.slice(0, 2).map((item) => ({
    artUrl: item.artUrl,
    title: bestMatch.matchedTitle,
    source: 'LaunchBox (Front)'
  }));

  // Long cache TTL (1 hour) so repeated views never hit LaunchBox rate limits
  return jsonResponse({ results }, 200, 3600);
}

/**
 * 3. Hotlink-Safe Image Proxy (Restricted to whitelisted artwork CDNs)
 */
async function handleProxyImage(rawUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch (e) {
    return new Response('Invalid URL', { status: 400, headers: corsHeaders() });
  }

  if (!ALLOWED_IMAGE_HOSTS.includes(parsed.hostname)) {
    return new Response('Host not allowed', { status: 403, headers: corsHeaders() });
  }

  const upstream = await fetch(parsed.toString(), {
    headers: {
      'User-Agent': UA,
      'Referer': `${parsed.protocol}//${parsed.hostname}/`,
      'Accept': 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8'
    }
  });

  if (!upstream.ok) {
    return new Response('Upstream image not found', { status: 404, headers: corsHeaders() });
  }

  const contentType = upstream.headers.get('Content-Type') || 'image/png';
  if (!contentType.startsWith('image/')) {
    return new Response('Not an image', { status: 404, headers: corsHeaders() });
  }

  const bytes = await upstream.arrayBuffer();
  if (bytes.byteLength < 1500) {
    return new Response('Invalid placeholder image', { status: 404, headers: corsHeaders() });
  }

  return new Response(bytes, {
    status: 200,
    headers: corsHeaders({
      'Content-Type': contentType,
      'Cache-Control': 'public, max-age=86400'
    })
  });
}

export async function onRequest(context) {
  const { request } = context;

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders() });
  }

  const url = new URL(request.url);
  const action = url.searchParams.get('action') || '';

  try {
    if (action === 'tgdb') {
      const name = (url.searchParams.get('name') || '').trim();
      const platform = (url.searchParams.get('platform') || '').trim();
      if (!name) return jsonResponse({ results: [] });
      return await handleTheGamesDb(name, platform);
    }

    if (action === 'launchbox') {
      const name = (url.searchParams.get('name') || '').trim();
      const platform = (url.searchParams.get('platform') || '').trim();
      const region = (url.searchParams.get('region') || 'USA').trim();
      if (!name) return jsonResponse({ results: [] });
      return await handleLaunchBoxFrontBox(name, platform, region);
    }

    if (action === 'proxy_image') {
      const targetUrl = url.searchParams.get('url') || '';
      if (!targetUrl) return new Response('Missing url', { status: 400, headers: corsHeaders() });
      return await handleProxyImage(targetUrl);
    }

    return jsonResponse({ error: 'Unknown action' }, 400, 60);
  } catch (err) {
    return jsonResponse({ results: [], error: err?.message || 'Scrape error' }, 200, 60);
  }
}
