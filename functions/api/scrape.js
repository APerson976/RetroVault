/**
 * Cloudflare Pages Function: /api/scrape
 * Place this file at `functions/api/scrape.js` in the root of your GitHub repository.
 *
 * Handles server-side keyless scraping for TheGamesDB & ScreenScraper.fr
 * and proxies hotlink-protected cover art images with proper Referer headers.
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

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'public, max-age=3600'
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

  // Match all front/back boxarts across matching game cards on the search page
  const imgRegex = /(?:https:\/\/cdn\.thegamesdb\.net)?\/images\/(?:thumb|small|medium|original)\/boxart\/(front|back)\/(\d+-\d+\.(?:jpg|jpeg|png|webp))/gi;
  let match;
  while ((match = imgRegex.exec(html)) !== null) {
    const sideRaw = match[1].toLowerCase();
    const sideLabel = sideRaw === 'back' ? 'Back' : 'Front';
    const filePart = match[2];
    const medUrl = `https://cdn.thegamesdb.net/images/medium/boxart/${sideRaw}/${filePart}`;

    if (!seen.has(medUrl)) {
      seen.add(medUrl);
      results.push({
        artUrl: medUrl,
        title: name,
        source: `TheGamesDB (${sideLabel})`
      });
    }
    if (results.length >= 16) break;
  }

  return results;
}

async function extractScreenScraperIdsFromHtml(html) {
  const ids = [];
  const patterns = [
    /(?:gameid|jeu|id)=(\d{2,8})/gi,
    /gameinfos(?:\/|%2F)(\d{2,8})/gi,
    /medias\/(\d{2,8})\//gi
  ];
  for (const re of patterns) {
    let m;
    while ((m = re.exec(html)) !== null) {
      if (!ids.includes(m[1])) ids.push(m[1]);
      if (ids.length >= 6) return ids;
    }
  }
  return ids;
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
      gameIds = await extractScreenScraperIdsFromHtml(html);
      if (gameIds.length > 0) break;
    } catch (e) {}
  }

  if (!gameIds.length) return [];

  const prefCode = REGION_CODE_MAP[preferredRegion] || 'us';
  const regionOrder = [...new Set([prefCode, 'us', 'wor', 'eu', 'jp'])];
  const results = [];
  const seen = new Set();

  for (const gid of gameIds) {
    // 1. Discover exact media URLs directly from the game's detail page (2D box, 3D box, title screen, screenshot, wheel)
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
        const mediaRegex = /(?:https?:\/\/(?:www\.|neoclone\.)?screenscraper\.fr)?\/?(?:image\.php\?[^"'\s<>]+|medias\/\d+\/[^"'\s<>]+\.(?:png|jpg|jpeg|webp))/gi;
        let mm;
        while ((mm = mediaRegex.exec(detailHtml)) !== null) {
          let raw = mm[0].replace(/&amp;/g, '&');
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

    // 2. Also probe standard regional 2D Box, 3D Box & Title Screen endpoints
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
