/**
 * Cloudflare Pages Function: /api/scrape
 * Place this file at `functions/api/scrape.js` in the root of your GitHub repository.
 *
 * Handles server-side keyless scraping for TheGamesDB & ScreenScraper.fr
 * with strict title verification so showcase/random widgets never leak into results.
 */

const TGDB_PLATFORM_IDS = {
  NES: 7,
  SNES: 6,
  GB: 4,
  GBC: 41,
  GBA: 5,
  Genesis: 36
};

const SS_SYSTEM_IDS = {
  NES: 3,
  SNES: 4,
  GB: 9,
  GBC: 10,
  GBA: 12,
  Genesis: 1
};

const REGION_CODE_MAP = {
  USA: 'us',
  Europe: 'eu',
  Japan: 'jp',
  World: 'wor'
};

const BROWSER_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9'
};

const STOP_WORDS = new Set(['the', 'and', 'of', 'in', 'to', 'a', 'an', 'for', 'on', 'at', 'by', 'with', 'version']);

function normalizeTitle(str) {
  return String(str || '')
    .replace(/&amp;/g, 'and')
    .replace(/&#0*39;|&apos;/g, '')
    .replace(/&quot;/g, '')
    .replace(/<[^>]+>/g, ' ')
    .toLowerCase()
    .replace(/\bmegaman\b/g, 'mega man')
    .replace(/[_-]+/g, ' ')
    .replace(/[^a-z0-9\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function getSignificantTokens(str) {
  return normalizeTitle(str)
    .split(' ')
    .filter((t) => t && !STOP_WORDS.has(t));
}

function isTitleMatch(queryName, candidateName) {
  const qNorm = normalizeTitle(queryName);
  const cNorm = normalizeTitle(candidateName);
  if (!qNorm || !cNorm) return false;
  if (qNorm === cNorm) return true;
  if (cNorm.includes(qNorm) || qNorm.includes(cNorm)) return true;

  const qTokens = getSignificantTokens(qNorm);
  const cTokens = new Set(getSignificantTokens(cNorm));
  if (!qTokens.length || !cTokens.size) return false;

  let hits = 0;
  for (const tok of qTokens) {
    if (cTokens.has(tok)) hits++;
  }
  const ratio = hits / qTokens.length;
  return hits >= 1 && ratio >= 0.6;
}

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'public, max-age=300'
    }
  });
}

async function handleTheGamesDb(name, system) {
  const platformId = TGDB_PLATFORM_IDS[system] || '';
  const searchParams = new URLSearchParams({ name });
  if (platformId) searchParams.append('platform_id[]', String(platformId));

  const targetUrl = `https://thegamesdb.net/search.php?${searchParams.toString()}`;
  const resp = await fetch(targetUrl, { headers: BROWSER_HEADERS });

  if (!resp.ok) return [];
  const html = await resp.text();

  const results = [];
  const seen = new Set();

  // Pair each game link/card title with its boxart image so sidebar/featured games are excluded
  const cardRegex = /<a[^>]+href=["'][^"']*game\.php\?id=\d+[^"']*["'][^>]*>([\s\S]*?)<\/a>/gi;
  let cardMatch;
  while ((cardMatch = cardRegex.exec(html)) !== null) {
    const block = cardMatch[1];
    const imgMatch = block.match(/(?:https:\/\/cdn\.thegamesdb\.net)?\/images\/(?:thumb|small|medium|original)\/boxart\/(front|back)\/(\d+-\d+\.(?:jpg|jpeg|png|webp))/i);
    if (!imgMatch) continue;

    const altMatch = block.match(/alt=["']([^"']+)["']/i);
    const textTitle = block.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    const cardTitle = (altMatch?.[1] || textTitle || '').trim();

    if (cardTitle && !isTitleMatch(name, cardTitle)) continue;

    const sideRaw = imgMatch[1].toLowerCase();
    const sideLabel = sideRaw === 'back' ? 'Back' : 'Front';
    const medUrl = `https://cdn.thegamesdb.net/images/medium/boxart/${sideRaw}/${imgMatch[2]}`;

    if (!seen.has(medUrl)) {
      seen.add(medUrl);
      results.push({
        artUrl: medUrl,
        title: cardTitle || name,
        source: `TheGamesDB (${sideLabel})`
      });
    }
    if (results.length >= 16) break;
  }

  return results;
}

function extractVerifiedScreenScraperIds(html, queryName) {
  const matchedIds = [];

  // Match anchor tags pointing to a ScreenScraper game page and verify the link text matches queryName
  const anchorRegex = /<a\b[^>]*href=["'][^"']*(?:gameinfos\.php\?[^"']*(?:gameid|jeu|id)=|gameinfos(?:\/|%2F))(\d{2,8})[^"']*["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = anchorRegex.exec(html)) !== null) {
    const gid = m[1];
    const innerHtml = m[2] || '';
    const titleAttrMatch = innerHtml.match(/title=["']([^"']+)["']/i) || innerHtml.match(/alt=["']([^"']+)["']/i);
    const visibleText = innerHtml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    const candidateTitle = visibleText || titleAttrMatch?.[1] || '';

    // Reject random showcase/featured links whose title does not match the queried game
    if (!candidateTitle || !isTitleMatch(queryName, candidateTitle)) {
      continue;
    }

    if (!matchedIds.includes(gid)) {
      matchedIds.push(gid);
    }
    if (matchedIds.length >= 5) break;
  }

  return matchedIds;
}

async function handleScreenScraper(name, system, preferredRegion, originUrl) {
  const sysId = SS_SYSTEM_IDS[system] || '';

  const candidateUrls = [];
  const p1 = new URLSearchParams({ action: 'listejeux', recherche: name });
  if (sysId) p1.set('plateforme', String(sysId));
  candidateUrls.push(`https://www.screenscraper.fr/gameinfos.php?${p1.toString()}`);

  const p2 = new URLSearchParams({ texte: name });
  if (sysId) p2.set('plateforme', String(sysId));
  candidateUrls.push(`https://www.screenscraper.fr/recherche.php?${p2.toString()}`);

  let gameIds = [];
  for (const searchUrl of candidateUrls) {
    try {
      const resp = await fetch(searchUrl, {
        headers: {
          ...BROWSER_HEADERS,
          'Referer': 'https://www.screenscraper.fr/'
        }
      });
      if (!resp.ok) continue;
      const html = await resp.text();
      gameIds = extractVerifiedScreenScraperIds(html, name);
      if (gameIds.length > 0) break;
    } catch (e) {}
  }

  if (!gameIds.length) return [];

  const prefCode = REGION_CODE_MAP[preferredRegion] || 'us';
  const regionOrder = [...new Set([prefCode, 'us', 'wor', 'eu', 'jp'])];
  const results = [];
  const seen = new Set();

  for (const gid of gameIds) {
    let discoveredUrls = [];
    try {
      const detailUrl = `https://www.screenscraper.fr/gameinfos.php?gameid=${gid}`;
      const detailResp = await fetch(detailUrl, {
        headers: {
          ...BROWSER_HEADERS,
          'Referer': 'https://www.screenscraper.fr/'
        }
      });
      if (detailResp.ok) {
        const detailHtml = await detailResp.text();
        // Verify the detail page heading itself matches our queried title
        const h1Match = detailHtml.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) || detailHtml.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
        const pageTitle = h1Match ? h1Match[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() : '';
        if (pageTitle && !isTitleMatch(name, pageTitle)) {
          continue;
        }

        const mediaRegex = /(?:https?:\/\/(?:www\.|neoclone\.)?screenscraper\.fr)?\/?(?:image\.php\?[^"'\s<>]+|medias\/\d+\/[^"'\s<>]+\.(?:png|jpg|jpeg|webp))/gi;
        let mm;
        while ((mm = mediaRegex.exec(detailHtml)) !== null) {
          let raw = mm[0].replace(/&amp;/g, '&');
          // Only accept media URLs tied specifically to this verified game ID
          if (!raw.includes(gid)) continue;
          if (!raw.startsWith('http')) {
            raw = `https://www.screenscraper.fr/${raw.replace(/^\/+/, '')}`;
          }
          if (/box-2D|box-3D|sstitle|ss|wheel/i.test(raw) && !discoveredUrls.includes(raw)) {
            discoveredUrls.push(raw);
          }
        }
      }
    } catch (e) {}

    for (const rawUrl of discoveredUrls.slice(0, 8)) {
      const proxiedUrl = `${originUrl}/api/scrape?action=proxy_image&url=${encodeURIComponent(rawUrl)}`;
      if (!seen.has(proxiedUrl)) {
        seen.add(proxiedUrl);
        let typeTag = 'Media';
        if (/box-3D/i.test(rawUrl)) typeTag = '3D Box';
        else if (/box-2D/i.test(rawUrl)) typeTag = '2D Box';
        else if (/sstitle/i.test(rawUrl)) typeTag = 'Title';
        else if (/wheel/i.test(rawUrl)) typeTag = 'Logo';
        else if (/ss/i.test(rawUrl)) typeTag = 'Snap';

        results.push({
          artUrl: proxiedUrl,
          title: name,
          source: `ScreenScraper (${typeTag})`
        });
      }
      if (results.length >= 16) break;
    }

    const mediaTypes = [
      { code: 'box-2D', label: '2D' },
      { code: 'box-3D', label: '3D' },
      { code: 'sstitle', label: 'Title' }
    ];
    for (const mType of mediaTypes) {
      for (const reg of regionOrder) {
        if (results.length >= 16) break;
        const upstreamImgUrl = `https://www.screenscraper.fr/image.php?plateforme=${sysId}&gameid=${gid}&media=${mType.code}&region=${reg}&maxwidth=400`;
        const proxiedUrl = `${originUrl}/api/scrape?action=proxy_image&url=${encodeURIComponent(upstreamImgUrl)}`;

        if (!seen.has(proxiedUrl)) {
          seen.add(proxiedUrl);
          results.push({
            artUrl: proxiedUrl,
            title: name,
            source: `ScreenScraper (${mType.label} · ${reg.toUpperCase()})`
          });
        }
      }
    }
    if (results.length >= 16) break;
  }

  return results;
}

async function handleProxyImage(imageUrl) {
  if (!imageUrl) {
    return new Response('Missing url parameter', { status: 400 });
  }

  let parsed;
  try {
    parsed = new URL(imageUrl);
  } catch (e) {
    return new Response('Invalid url parameter', { status: 400 });
  }

  const host = parsed.hostname.toLowerCase();
  const isAllowed =
    host === 'screenscraper.fr' ||
    host.endsWith('.screenscraper.fr') ||
    host === 'cdn.thegamesdb.net';

  if (!isAllowed) {
    return new Response('Host not allowed', { status: 403 });
  }

  const upstreamResp = await fetch(parsed.toString(), {
    headers: {
      ...BROWSER_HEADERS,
      'Referer': 'https://www.screenscraper.fr/',
      'Accept': 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8'
    }
  });

  if (!upstreamResp.ok) {
    return new Response('Upstream image not found', { status: upstreamResp.status });
  }

  const contentType = upstreamResp.headers.get('content-type') || '';
  if (!contentType.startsWith('image/')) {
    return new Response('Upstream response is not an image', { status: 404 });
  }

  return new Response(upstreamResp.body, {
    status: 200,
    headers: {
      'Content-Type': contentType,
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'public, max-age=86400'
    }
  });
}

export async function onRequestGet(context) {
  const { request } = context;
  const reqUrl = new URL(request.url);
  const action = (reqUrl.searchParams.get('action') || '').toLowerCase();

  try {
    if (action === 'proxy_image') {
      const target = reqUrl.searchParams.get('url') || '';
      return await handleProxyImage(target);
    }

    const name = (reqUrl.searchParams.get('name') || '').trim();
    const system = (reqUrl.searchParams.get('system') || '').trim();
    const region = (reqUrl.searchParams.get('region') || 'USA').trim();

    if (!name) {
      return jsonResponse({ results: [], error: 'Missing game name' }, 400);
    }

    if (action === 'tgdb') {
      const results = await handleTheGamesDb(name, system);
      return jsonResponse({ results });
    }

    if (action === 'screenscraper') {
      const results = await handleScreenScraper(name, system, region, reqUrl.origin);
      return jsonResponse({ results });
    }

    return jsonResponse({ results: [], error: 'Unknown action' }, 400);
  } catch (err) {
    return jsonResponse({ results: [], error: err.message || 'Scrape failed' }, 500);
  }
}
