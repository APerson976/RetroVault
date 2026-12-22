/**
 * Cloudflare Pages Function: /api/scrape
 * Place this file at: functions/api/scrape.js in your repository.
 *
 * Handles:
 *  1. ?action=tgdb&name=...&platform_id=...         -> Searches TheGamesDB server-side (no CORS errors)
 *  2. ?action=screenscraper&name=...&system_id=...  -> Searches ScreenScraper.fr server-side & returns proxied image paths
 *  3. ?action=proxy_image&url=...                   -> Streams hotlink-protected images (e.g. ScreenScraper image.php) with proper Referer headers
 */

const ALLOWED_IMAGE_HOSTS = new Set([
  'www.screenscraper.fr',
  'screenscraper.fr',
  'cdn.thegamesdb.net',
  'thegamesdb.net'
]);

const DEFAULT_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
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

async function handleTheGamesDb(url) {
  const name = (url.searchParams.get('name') || '').trim();
  const platformId = (url.searchParams.get('platform_id') || '').trim();
  if (!name) return jsonResponse({ results: [] }, 400);

  const searchParams = new URLSearchParams({ name });
  if (platformId) {
    searchParams.append('platform_id[]', platformId);
  }

  const targetUrl = `https://thegamesdb.net/search.php?${searchParams.toString()}`;
  const resp = await fetch(targetUrl, {
    headers: {
      ...DEFAULT_HEADERS,
      'Referer': 'https://thegamesdb.net/'
    }
  });

  if (!resp.ok) {
    return jsonResponse({ results: [], error: `TGDB HTTP ${resp.status}` }, 502);
  }

  const html = await resp.text();
  const results = [];
  const seen = new Set();

  // Extract boxart image URLs (both relative /images/... and full https://cdn.thegamesdb.net/images/...)
  const imgRegex = /(?:https?:\/\/cdn\.thegamesdb\.net)?\/images\/(?:thumb|small|medium|original)\/boxart\/(front|back)\/(\d+-\d+\.(?:jpg|jpeg|png|webp))/gi;
  let match;
  while ((match = imgRegex.exec(html)) !== null) {
    const sideRaw = match[1].toLowerCase();
    const side = sideRaw === 'back' ? 'Back' : 'Front';
    const filePart = match[2];
    const medUrl = `https://cdn.thegamesdb.net/images/medium/boxart/${sideRaw}/${filePart}`;
    if (!seen.has(medUrl)) {
      seen.add(medUrl);
      results.push({
        artUrl: medUrl,
        title: name,
        source: `TheGamesDB (${side})`
      });
    }
    if (results.length >= 10) break;
  }

  return jsonResponse({ results });
}

async function handleScreenScraper(url) {
  const name = (url.searchParams.get('name') || '').trim();
  const systemId = (url.searchParams.get('system_id') || '').trim();
  const preferredRegion = (url.searchParams.get('region') || 'USA').trim();
  if (!name) return jsonResponse({ results: [] }, 400);

  const searchParams = new URLSearchParams({
    action: 'listejeux',
    recherche: name
  });
  if (systemId) {
    searchParams.set('plateforme', systemId);
  }

  const targetUrl = `https://www.screenscraper.fr/gameinfos.php?${searchParams.toString()}`;
  const resp = await fetch(targetUrl, {
    headers: {
      ...DEFAULT_HEADERS,
      'Referer': 'https://www.screenscraper.fr/'
    }
  });

  if (!resp.ok) {
    return jsonResponse({ results: [], error: `ScreenScraper HTTP ${resp.status}` }, 502);
  }

  const html = await resp.text();
  const gameIds = [];
  const gameIdRegex = /(?:jeu|gameid)=(\d+)/gi;
  let idMatch;
  while ((idMatch = gameIdRegex.exec(html)) !== null) {
    if (!gameIds.includes(idMatch[1])) {
      gameIds.push(idMatch[1]);
    }
    if (gameIds.length >= 3) break;
  }

  const regionCodeMap = { USA: 'us', Europe: 'eu', Japan: 'jp', World: 'wor' };
  const prefCode = regionCodeMap[preferredRegion] || 'us';
  const regionOrder = [...new Set([prefCode, 'us', 'wor', 'eu', 'jp'])];

  const results = [];
  for (const gid of gameIds) {
    for (const reg of regionOrder) {
      const rawImgUrl = `https://www.screenscraper.fr/image.php?plateforme=${encodeURIComponent(systemId)}&gameid=${encodeURIComponent(gid)}&media=box-2D&region=${reg}&maxwidth=400`;
      // Verify server-side that ScreenScraper returns a valid image (> 800 bytes) before returning it
      try {
        const imgCheck = await fetch(rawImgUrl, {
          headers: {
            ...DEFAULT_HEADERS,
            'Referer': 'https://www.screenscraper.fr/'
          }
        });
        const contentType = imgCheck.headers.get('content-type') || '';
        const buf = await imgCheck.arrayBuffer();
        if (imgCheck.ok && contentType.startsWith('image/') && buf.byteLength > 800) {
          // Route through our same-origin image proxy so the browser never hits Referer hotlink blocks
          const proxiedUrl = `/api/scrape?action=proxy_image&url=${encodeURIComponent(rawImgUrl)}`;
          results.push({
            artUrl: proxiedUrl,
            title: name,
            source: `ScreenScraper (${reg.toUpperCase()})`
          });
          break;
        }
      } catch (e) {
        // Try next region
      }
    }
    if (results.length >= 4) break;
  }

  return jsonResponse({ results });
}

async function handleProxyImage(url) {
  const rawTarget = (url.searchParams.get('url') || '').trim();
  if (!rawTarget) return new Response('Missing url', { status: 400 });

  let parsed;
  try {
    parsed = new URL(rawTarget);
  } catch (e) {
    return new Response('Invalid url', { status: 400 });
  }

  if (!ALLOWED_IMAGE_HOSTS.has(parsed.hostname)) {
    return new Response('Disallowed host', { status: 403 });
  }

  const imgResp = await fetch(parsed.toString(), {
    headers: {
      ...DEFAULT_HEADERS,
      'Referer': `${parsed.origin}/`
    }
  });

  if (!imgResp.ok) {
    return new Response('Upstream image error', { status: imgResp.status });
  }

  return new Response(imgResp.body, {
    status: 200,
    headers: {
      'Content-Type': imgResp.headers.get('content-type') || 'image/png',
      'Cache-Control': 'public, max-age=86400',
      'Access-Control-Allow-Origin': '*'
    }
  });
}

export async function onRequestGet(context) {
  try {
    const url = new URL(context.request.url);
    const action = (url.searchParams.get('action') || '').toLowerCase();

    if (action === 'tgdb') {
      return await handleTheGamesDb(url);
    }
    if (action === 'screenscraper') {
      return await handleScreenScraper(url);
    }
    if (action === 'proxy_image') {
      return await handleProxyImage(url);
    }

    return jsonResponse({ error: 'Unknown action' }, 400);
  } catch (err) {
    return jsonResponse({ error: err?.message || 'Scrape function error', results: [] }, 500);
  }
}
