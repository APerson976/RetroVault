/**
 * Cloudflare Pages Function: /api/scrape
 *
 * Server-side keyless scraper & hotlink-safe image proxy for RetroVault.
 * Handles:
 *  - ?action=tgdb&name=...&platform=...
 *  - ?action=screenscraper&name=...&platform=...&region=...
 *  - ?action=proxy_image&url=...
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

const ALLOWED_IMAGE_HOSTS = new Set([
  'www.screenscraper.fr',
  'screenscraper.fr',
  'neoclone.screenscraper.fr',
  'cdn.thegamesdb.net',
  'thegamesdb.net'
]);

const STOP_WORDS = new Set(['the', 'a', 'an', 'of', 'and', 'in', 'to', 'for', 'on', 'with', 'version', 'edition']);

// Minimum byte size to reject ScreenScraper's small grey arcade cabinet "missing media" placeholder
const MIN_VALID_IMAGE_BYTES = 5500;

function jsonResponse(payload, status = 200, maxAge = 300) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': `public, max-age=${maxAge}`
    }
  });
}

function normalizeTitle(str) {
  return String(str || '')
    .replace(/&amp;/gi, '&')
    .replace(/&#039;|&apos;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/<[^>]*>/g, ' ')
    .toLowerCase()
    .replace(/\bmegaman\b/g, 'mega man')
    .replace(/\bviii\b/g, '8')
    .replace(/\bvii\b/g, '7')
    .replace(/\bvi\b/g, '6')
    .replace(/\biv\b/g, '4')
    .replace(/\bv\b/g, '5')
    .replace(/\biii\b/g, '3')
    .replace(/\bii\b/g, '2')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function significantTokens(str) {
  return normalizeTitle(str)
    .split(' ')
    .filter((w) => w && !STOP_WORDS.has(w));
}

/**
 * Strict title matcher requiring >= 80% token overlap (and exact sequel number match)
 * so unrelated featured games (like Mega Man: The Wily Wars) are rejected.
 */
function isStrictTitleMatch(queryTitle, candidateTitle) {
  const qNorm = normalizeTitle(queryTitle);
  const cNorm = normalizeTitle(candidateTitle);
  if (!qNorm || !cNorm) return false;
  if (qNorm === cNorm) return true;

  // Ensure trailing sequel numbers match if present in query (e.g. "2" vs "3" or none)
  const qNumMatch = qNorm.match(/\b([2-9]|10)\b\s*$/);
  const cNumMatch = cNorm.match(/\b([2-9]|10)\b\s*$/);
  if (qNumMatch && (!cNumMatch || qNumMatch[1] !== cNumMatch[1])) {
    return false;
  }

  const qTokens = significantTokens(queryTitle);
  const cTokens = significantTokens(candidateTitle);
  if (!qTokens.length || !cTokens.length) return false;

  const cSet = new Set(cTokens);
  let hits = 0;
  for (const t of qTokens) {
    if (cSet.has(t)) hits++;
  }

  const queryCoverage = hits / qTokens.length;
  const candidateCoverage = hits / cTokens.length;

  return queryCoverage >= 0.8 && candidateCoverage >= 0.6;
}

function buildSearchHeaders(referer) {
  return {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
    'Referer': referer
  };
}

/**
 * Extract verified TheGamesDB game cards and covers matching the query title
 */
async function handleTheGamesDb(name, platform) {
  const platformId = TGDB_PLATFORM_IDS[platform] || '';
  const searchParams = new URLSearchParams({ name });
  if (platformId) searchParams.append('platform_id[]', String(platformId));

  const targetUrl = `https://thegamesdb.net/search.php?${searchParams.toString()}`;
  const resp = await fetch(targetUrl, {
    headers: buildSearchHeaders('https://thegamesdb.net/')
  });

  if (!resp.ok) {
    return jsonResponse({ results: [], error: `TGDB HTTP ${resp.status}` }, 200, 60);
  }

  const html = await resp.text();
  const results = [];
  const seen = new Set();

  // Match anchor cards on TheGamesDB search page to verify game title alongside cover art
  const cardRegex = /<a\b[^>]*href=["']\/game\.php\?id=(\d+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let cardMatch;

  while ((cardMatch = cardRegex.exec(html)) !== null) {
    const block = cardMatch[2];
    const titleMatch = block.match(/<p[^>]*>([\s\S]*?)<\/p>/i) || block.match(/title=["']([^"']+)["']/i) || block.match(/alt=["']([^"']+)["']/i);
    const cardTitle = titleMatch ? titleMatch[1].replace(/<[^>]*>/g, '').trim() : '';

    if (cardTitle && !isStrictTitleMatch(name, cardTitle)) {
      continue;
    }

    const imgMatch = block.match(/(?:https:\/\/cdn\.thegamesdb\.net)?\/images\/(?:thumb|small|medium|original)\/boxart\/(front|back)\/(\d+-\d+\.(?:jpg|jpeg|png|webp))/i);
    if (imgMatch) {
      const side = imgMatch[1].toLowerCase() === 'back' ? 'Back' : 'Front';
      const medUrl = `https://cdn.thegamesdb.net/images/medium/boxart/${imgMatch[1].toLowerCase()}/${imgMatch[2]}`;
      if (!seen.has(medUrl)) {
        seen.add(medUrl);
        results.push({
          artUrl: medUrl,
          title: cardTitle || name,
          source: `TheGamesDB (${side})`
        });
      }
    }
    if (results.length >= 16) break;
  }

  return jsonResponse({ results });
}

/**
 * Extract ScreenScraper game IDs only when the link text strictly matches the queried game name
 */
function extractVerifiedScreenScraperIds(html, queryTitle) {
  const ids = [];
  const anchorRegex = /<a\b([^>]*)href=["']([^"']*(?:gameinfos\.php\?[^"']*(?:gameid|jeu|id)=|gameinfos(?:\/|%2F))(\d{1,8})[^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;

  while ((m = anchorRegex.exec(html)) !== null) {
    const attrs = m[1] || '';
    const gid = m[3];
    const innerHtml = m[4] || '';

    const titleAttrMatch = attrs.match(/\btitle=["']([^"']+)["']/i);
    const altAttrMatch = innerHtml.match(/\balt=["']([^"']+)["']/i);
    const visibleText = innerHtml.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

    const candidateLabels = [
      visibleText,
      titleAttrMatch ? titleAttrMatch[1] : '',
      altAttrMatch ? altAttrMatch[1] : ''
    ].filter(Boolean);

    if (!candidateLabels.length) continue;

    const matched = candidateLabels.some((lbl) => isStrictTitleMatch(queryTitle, lbl));
    if (matched && !ids.includes(gid)) {
      ids.push(gid);
      if (ids.length >= 4) break;
    }
  }

  return ids;
}

/**
 * Extract the primary game title from a ScreenScraper game detail page
 */
function extractScreenScraperPageTitle(detailHtml) {
  const h1Match = detailHtml.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  if (h1Match) {
    const cleaned = h1Match[1].replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
    if (cleaned) return cleaned;
  }
  const titleTagMatch = detailHtml.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (titleTagMatch) {
    const rawTitle = titleTagMatch[1].replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
    // Strip site suffix like " - ScreenScraper" or " - Mega Drive"
    return rawTitle.split(/\s+[-|]\s+/)[0].trim();
  }
  return '';
}

/**
 * Search ScreenScraper.fr with strict 80%+ title validation on both search links and detail pages
 */
async function handleScreenScraper(name, platform, region, requestOrigin) {
  const sysId = SS_SYSTEM_IDS[platform] || '';
  const candidateUrls = [
    `https://www.screenscraper.fr/gameinfos.php?action=listejeux&plateforme=${sysId}&recherche=${encodeURIComponent(name)}`,
    `https://www.screenscraper.fr/recherche.php?texte=${encodeURIComponent(name)}&plateforme=${sysId}`
  ];

  let gameIds = [];
  for (const url of candidateUrls) {
    try {
      const resp = await fetch(url, {
        headers: buildSearchHeaders('https://www.screenscraper.fr/')
      });
      if (resp.ok) {
        const html = await resp.text();
        const found = extractVerifiedScreenScraperIds(html, name);
        for (const id of found) {
          if (!gameIds.includes(id)) gameIds.push(id);
        }
        if (gameIds.length >= 3) break;
      }
    } catch (e) {
      // Continue to next endpoint
    }
  }

  if (!gameIds.length) {
    return jsonResponse({ results: [] }, 200, 300);
  }

  const regionCodeMap = { USA: 'us', Europe: 'eu', Japan: 'jp', World: 'wor' };
  const prefCode = regionCodeMap[region] || 'us';
  const regionOrder = [...new Set([prefCode, 'us', 'wor', 'eu', 'jp'])];

  const results = [];
  const seen = new Set();

  const pushMedia = (rawMediaUrl, gameTitle, label) => {
    const proxied = `${requestOrigin}/api/scrape?action=proxy_image&url=${encodeURIComponent(rawMediaUrl)}`;
    if (!seen.has(proxied)) {
      seen.add(proxied);
      results.push({
        artUrl: proxied,
        title: gameTitle,
        source: label
      });
    }
  };

  for (const gid of gameIds.slice(0, 3)) {
    let verifiedPageTitle = '';
    let detailHtml = '';

    try {
      const detailUrl = `https://www.screenscraper.fr/gameinfos.php?gameid=${gid}${sysId ? `&plateforme=${sysId}` : ''}`;
      const detailResp = await fetch(detailUrl, {
        headers: buildSearchHeaders('https://www.screenscraper.fr/')
      });
      if (detailResp.ok) {
        detailHtml = await detailResp.text();
        verifiedPageTitle = extractScreenScraperPageTitle(detailHtml);
      }
    } catch (e) {
      // Skip if detail page cannot be fetched
    }

    // Strict check: verify the actual ScreenScraper game page title matches >= 80% of the queried title
    if (!verifiedPageTitle || !isStrictTitleMatch(name, verifiedPageTitle)) {
      continue;
    }

    // Extract direct image.php URLs belonging strictly to this verified gameid
    if (detailHtml) {
      const mediaRegex = /(?:https?:\/\/(?:www\.|neoclone\.)?screenscraper\.fr)?\/image\.php\?[^"'\s<>]+/gi;
      let m;
      while ((m = mediaRegex.exec(detailHtml)) !== null) {
        let raw = m[0].replace(/&amp;/g, '&');
        if (raw.startsWith('/')) raw = `https://www.screenscraper.fr${raw}`;

        const idParamMatch = raw.match(/(?:gameid|jeu)=(\d+)/i);
        if (!idParamMatch || idParamMatch[1] !== gid) continue;

        if (/media=(box-2D|box-3D|ss|sstitle|wheel|support-2D)/i.test(raw)) {
          const typeMatch = raw.match(/media=([^&]+)/i);
          const regMatch = raw.match(/region=([^&]+)/i);
          const mType = typeMatch ? typeMatch[1].toUpperCase() : 'MEDIA';
          const mReg = regMatch ? regMatch[1].toUpperCase() : 'INT';
          pushMedia(raw, verifiedPageTitle, `ScreenScraper (${mType} - ${mReg})`);
          if (results.length >= 16) break;
        }
      }
    }

    // Add standard 2D & 3D boxart URLs for the verified game ID across preferred regions
    if (results.length < 16) {
      const mediaTypes = [
        { code: 'box-2D', label: '2D' },
        { code: 'box-3D', label: '3D' },
        { code: 'sstitle', label: 'TITLE' },
        { code: 'ss', label: 'SNAP' }
      ];
      for (const mt of mediaTypes) {
        for (const reg of regionOrder) {
          const directImgUrl = `https://www.screenscraper.fr/image.php?plateforme=${sysId}&gameid=${gid}&media=${mt.code}&region=${reg}&maxwidth=420`;
          pushMedia(directImgUrl, verifiedPageTitle, `ScreenScraper (${mt.label} - ${reg.toUpperCase()})`);
          if (results.length >= 16) break;
        }
        if (results.length >= 16) break;
      }
    }

    if (results.length >= 16) break;
  }

  return jsonResponse({ results: results.slice(0, 16) });
}

/**
 * Hotlink-safe image proxy that rejects ScreenScraper's tiny grey arcade cabinet placeholder
 */
async function handleProxyImage(imageUrl) {
  if (!imageUrl) return new Response('Missing url', { status: 400 });

  let parsed;
  try {
    parsed = new URL(imageUrl);
  } catch (e) {
    return new Response('Invalid url', { status: 400 });
  }

  if (!ALLOWED_IMAGE_HOSTS.has(parsed.hostname)) {
    return new Response('Host not allowed', { status: 403 });
  }

  const upstream = await fetch(parsed.toString(), {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      'Accept': 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
      'Referer': `${parsed.origin}/`
    }
  });

  if (!upstream.ok) {
    return new Response('Upstream image not found', { status: 404 });
  }

  const contentType = upstream.headers.get('Content-Type') || '';
  if (!contentType.startsWith('image/')) {
    return new Response('Not an image', { status: 404 });
  }

  const buffer = await upstream.arrayBuffer();

  // Filter out ScreenScraper's tiny grey arcade cabinet "No Image Available" placeholder (< 5.5 KB)
  if (parsed.hostname.includes('screenscraper.fr') && buffer.byteLength < MIN_VALID_IMAGE_BYTES) {
    return new Response('Placeholder image filtered', { status: 404 });
  }

  return new Response(buffer, {
    status: 200,
    headers: {
      'Content-Type': contentType,
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'public, max-age=86400'
    }
  });
}

export async function onRequestGet(context) {
  const url = new URL(context.request.url);
  const action = url.searchParams.get('action') || '';
  const name = (url.searchParams.get('name') || '').trim();
  const platform = (url.searchParams.get('platform') || '').trim();
  const region = (url.searchParams.get('region') || 'USA').trim();

  if (action === 'proxy_image') {
    return handleProxyImage(url.searchParams.get('url') || '');
  }

  if (!name) {
    return jsonResponse({ results: [], error: 'Missing name parameter' }, 400, 0);
  }

  if (action === 'tgdb') {
    return handleTheGamesDb(name, platform);
  }

  if (action === 'screenscraper') {
    return handleScreenScraper(name, platform, region, url.origin);
  }

  return jsonResponse({ error: 'Unknown action' }, 400, 0);
}
