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
  const resp = await fetch(targetUrl, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
    }
  });

  if (!resp.ok) return [];
  const html = await resp.text();

  const results = [];
  const seen = new Set();

  // Match both absolute CDN URLs and relative /images/... paths in search results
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
    if (results.length >= 6) break;
  }

  return results;
}

async function handleScreenScraper(name, system, preferredRegion, originUrl) {
  const sysId = SS_SYSTEM_IDS[system] || '';
  const searchParams = new URLSearchParams({
    action: 'listejeux',
    recherche: name
  });
  if (sysId) searchParams.set('plateforme', String(sysId));

  const searchUrl = `https://www.screenscraper.fr/gameinfos.php?${searchParams.toString()}`;
  const resp = await fetch(searchUrl, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Referer': 'https://www.screenscraper.fr/'
    }
  });

  if (!resp.ok) return [];
  const html = await resp.text();

  const gameIds = [];
  const idRegex = /(?:jeu|gameid)=(\d+)/gi;
  let m;
  while ((m = idRegex.exec(html)) !== null) {
    if (!gameIds.includes(m[1])) gameIds.push(m[1]);
    if (gameIds.length >= 3) break;
  }

  if (!gameIds.length) return [];

  const prefCode = REGION_CODE_MAP[preferredRegion] || 'us';
  const regionOrder = [...new Set([prefCode, 'us', 'wor', 'eu', 'jp'])];
  const results = [];
  const seen = new Set();

  for (const gid of gameIds) {
    for (const reg of regionOrder) {
      const upstreamImgUrl = `https://www.screenscraper.fr/image.php?plateforme=${sysId}&gameid=${gid}&media=box-2D&region=${reg}&maxwidth=400`;
      const proxiedUrl = `${originUrl}/api/scrape?action=proxy_image&url=${encodeURIComponent(upstreamImgUrl)}`;

      if (!seen.has(proxiedUrl)) {
        seen.add(proxiedUrl);
        results.push({
          artUrl: proxiedUrl,
          title: name,
          source: `ScreenScraper (${reg.toUpperCase()})`
        });
      }
      if (results.length >= 6) break;
    }
    if (results.length >= 6) break;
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

  // Restrict proxy strictly to trusted retro artwork domains
  const allowedHosts = ['www.screenscraper.fr', 'screenscraper.fr', 'cdn.thegamesdb.net'];
  if (!allowedHosts.includes(parsed.hostname.toLowerCase())) {
    return new Response('Host not allowed', { status: 403 });
  }

  const upstreamResp = await fetch(parsed.toString(), {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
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
