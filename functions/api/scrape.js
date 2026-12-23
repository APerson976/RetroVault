/**
 * Cloudflare Pages Function: /api/scrape
 *
 * Server-side keyless metadata & cover proxy for RetroVault:
 *  - ?action=tgdb&name=...&platform=...
 *  - ?action=launchbox&name=...&platform=...&region=... (Front Box Art ONLY)
 *  - ?action=proxy_image&url=...
 */

const TGDB_PLATFORM_IDS = {
  NES: '7',
  SNES: '6',
  GB: '4',
  GBC: '41',
  GBA: '5',
  Genesis: '36'
};

const LAUNCHBOX_PLATFORM_NAMES = {
  NES: 'Nintendo Entertainment System',
  SNES: 'Super Nintendo Entertainment System',
  GB: 'Nintendo Game Boy',
  GBC: 'Nintendo Game Boy Color',
  GBA: 'Nintendo Game Boy Advance',
  Genesis: 'Sega Genesis'
};

const ALLOWED_IMAGE_HOSTS = [
  'cdn.thegamesdb.net',
  'images.launchbox-app.com',
  'gamesdb-images.launchbox-app.com'
];

const BROWSER_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  'Accept':
    'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9'
};

function jsonResponse(payload, status = 200, maxAgeSec = 900) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': `public, max-age=${maxAgeSec}`
    }
  });
}

function normalizeTitle(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/\bmegaman\b/g, 'mega man')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isStrictTitleMatch(queryTitle, candidateTitle) {
  const qNorm = normalizeTitle(queryTitle);
  const cNorm = normalizeTitle(candidateTitle);
  if (!qNorm || !cNorm) return false;
  if (qNorm === cNorm || cNorm.startsWith(qNorm) || qNorm.startsWith(cNorm)) return true;

  const qTokens = qNorm.split(' ').filter((t) => t.length > 1 || /^\d+$/.test(t));
  const cSet = new Set(cNorm.split(' '));
  if (!qTokens.length) return false;

  const trailingNum = qTokens.find((t) => /^\d+$/.test(t));
  if (trailingNum && !cSet.has(trailingNum)) return false;

  let matched = 0;
  for (const t of qTokens) {
    if (cSet.has(t)) matched++;
  }
  return matched / qTokens.length >= 0.8;
}

/**
 * 1. TheGamesDB Keyless Search Scraper
 */
async function handleTheGamesDb(url) {
  const name = (url.searchParams.get('name') || '').trim();
  const platform = (url.searchParams.get('platform') || '').trim();
  if (!name) return jsonResponse({ results: [] });

  const platformId = TGDB_PLATFORM_IDS[platform] || '';
  const searchParams = new URLSearchParams({ name });
  if (platformId) searchParams.append('platform_id[]', platformId);

  const targetUrl = `https://thegamesdb.net/search.php?${searchParams.toString()}`;
  const resp = await fetch(targetUrl, { headers: BROWSER_HEADERS });
  if (!resp.ok) return jsonResponse({ results: [], error: `TGDB HTTP ${resp.status}` }, 200, 120);

  const html = await resp.text();
  const results = [];
  const seen = new Set();

  // Extract game cards pairing cover art with title text to reject unrelated sidebar items
  const cardRegex = /<a[^>]+href=["'][^"']*game\.php\?id=(\d+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let cardMatch;
  while ((cardMatch = cardRegex.exec(html)) !== null) {
    const inner = cardMatch[2];
    const titleMatch =
      inner.match(/<p[^>]*>([^<]+)<\/p>/i) ||
      inner.match(/alt=["']([^"']+)["']/i) ||
      inner.match(/title=["']([^"']+)["']/i);
    const cardTitle = titleMatch ? titleMatch[1].replace(/\s+/g, ' ').trim() : '';

    if (cardTitle && !isStrictTitleMatch(name, cardTitle)) continue;

    const imgRegex =
      /(?:https:\/\/cdn\.thegamesdb\.net)?\/images\/(?:thumb|small|medium|original)\/boxart\/(front|back)\/(\d+-\d+\.(?:jpg|jpeg|png|webp))/gi;
    let imgMatch;
    while ((imgMatch = imgRegex.exec(inner)) !== null) {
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
    }
    if (results.length >= 12) break;
  }

  return jsonResponse({ results });
}

/**
 * 2. LaunchBox Games Database Scraper (Front Box Art ONLY, Rate-Limit Safe)
 */
async function handleLaunchBox(url) {
  const name = (url.searchParams.get('name') || '').trim();
  const platform = (url.searchParams.get('platform') || '').trim();
  const region = (url.searchParams.get('region') || 'USA').trim();
  if (!name) return jsonResponse({ results: [] });

  const lbPlatform = LAUNCHBOX_PLATFORM_NAMES[platform] || '';
  const searchParams = new URLSearchParams({ title: name });
  if (lbPlatform) searchParams.set('platform', lbPlatform);

  const searchUrl = `https://gamesdb.launchbox-app.com/games/results/?${searchParams.toString()}`;
  const searchResp = await fetch(searchUrl, {
    headers: {
      ...BROWSER_HEADERS,
      Referer: 'https://gamesdb.launchbox-app.com/'
    }
  });

  if (!searchResp.ok) {
    return jsonResponse({ results: [], error: `LaunchBox Search HTTP ${searchResp.status}` }, 200, 180);
  }

  const searchHtml = await searchResp.text();

  // Match the single best-scoring game details link (/games/details/{id}-{slug})
  const linkRegex = /href=["'](?:https:\/\/gamesdb\.launchbox-app\.com)?\/games\/details\/(\d+-[a-z0-9-]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let bestSlug = null;
  let bestTitle = name;
  let m;

  while ((m = linkRegex.exec(searchHtml)) !== null) {
    const slug = m[1];
    const cleanText = m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    const slugTitle = slug.replace(/^\d+-/, '').replace(/-/g, ' ');
    const candidateTitle = cleanText.length >= 2 ? cleanText : slugTitle;

    if (isStrictTitleMatch(name, candidateTitle)) {
      bestSlug = slug;
      bestTitle = candidateTitle;
      break;
    }
  }

  if (!bestSlug) {
    return jsonResponse({ results: [] }, 200, 600);
  }

  // Fetch LaunchBox's dedicated images page (/games/images/{id}-{slug}) where Box - Front entries live
  const imagesUrl = `https://gamesdb.launchbox-app.com/games/images/${bestSlug}`;
  const imagesResp = await fetch(imagesUrl, {
    headers: {
      ...BROWSER_HEADERS,
      Referer: searchUrl
    }
  });

  if (!imagesResp.ok) {
    return jsonResponse({ results: [], error: `LaunchBox Images HTTP ${imagesResp.status}` }, 200, 180);
  }

  const imagesHtml = await imagesResp.text();
  const frontCovers = [];
  const seen = new Set();

  // Match image links/cards whose caption, alt, or title explicitly specifies "Box - Front"
  const mediaBlockRegex =
    /<a[^>]+href=["'](https:\/\/(?:images|gamesdb-images)\.launchbox-app\.com\/[^"']+\.(?:jpg|jpeg|png|webp))["'][^>]*>([\s\S]*?)<\/a>/gi;
  let blockMatch;

  while ((blockMatch = mediaBlockRegex.exec(imagesHtml)) !== null) {
    const imgUrl = blockMatch[1];
    const innerHtml = blockMatch[2];
    const nearbyContext = imagesHtml.slice(
      Math.max(0, blockMatch.index - 120),
      Math.min(imagesHtml.length, blockMatch.index + blockMatch[0].length + 280)
    );

    const isFrontBox = /Box\s*-\s*Front/i.test(innerHtml) || /Box\s*-\s*Front/i.test(nearbyContext);
    const isBackOr3D = /Box\s*-\s*(?:Back|3D|Spine)/i.test(innerHtml);
    if (!isFrontBox || isBackOr3D || seen.has(imgUrl)) continue;

    seen.add(imgUrl);

    let detectedRegion = 'World';
    if (/North America|United States|\bUSA\b/i.test(nearbyContext)) detectedRegion = 'USA';
    else if (/\bEurope\b|\bUK\b|\bGermany\b|\bFrance\b/i.test(nearbyContext)) detectedRegion = 'Europe';
    else if (/\bJapan\b/i.test(nearbyContext)) detectedRegion = 'Japan';

    frontCovers.push({
      artUrl: imgUrl,
      title: bestTitle,
      source: detectedRegion === 'World' ? 'LaunchBox (Front)' : `LaunchBox (${detectedRegion} Front)`,
      priority: detectedRegion === region ? 0 : detectedRegion === 'USA' ? 1 : 2
    });
  }

  // Fallback check for <img> tags with alt="... Box - Front ..."
  if (frontCovers.length === 0) {
    const imgTagRegex =
      /<img[^>]+src=["'](https:\/\/(?:images|gamesdb-images)\.launchbox-app\.com\/[^"']+\.(?:jpg|jpeg|png|webp))["'][^>]*>/gi;
    let tagMatch;
    while ((tagMatch = imgTagRegex.exec(imagesHtml)) !== null) {
      const tag = tagMatch[0];
      const imgUrl = tagMatch[1];
      if (/Box\s*-\s*Front/i.test(tag) && !/Box\s*-\s*(?:Back|3D|Spine)/i.test(tag) && !seen.has(imgUrl)) {
        seen.add(imgUrl);
        frontCovers.push({
          artUrl: imgUrl,
          title: bestTitle,
          source: 'LaunchBox (Front)',
          priority: 1
        });
      }
    }
  }

  frontCovers.sort((a, b) => a.priority - b.priority);

  // Return at most 3 Front Box Art results to stay lightweight and rate-limit safe
  const results = frontCovers.slice(0, 3).map(({ artUrl, title, source }) => ({
    artUrl,
    title,
    source
  }));

  return jsonResponse({ results }, 200, 1800);
}

/**
 * 3. Hotlink-Safe Image Proxy
 */
async function handleProxyImage(url) {
  const rawTarget = (url.searchParams.get('url') || '').trim();
  if (!rawTarget) return new Response('Missing url', { status: 400 });

  let parsed;
  try {
    parsed = new URL(rawTarget);
  } catch (e) {
    return new Response('Invalid url', { status: 400 });
  }

  if (!ALLOWED_IMAGE_HOSTS.includes(parsed.hostname)) {
    return new Response('Disallowed host', { status: 403 });
  }

  const referer = parsed.hostname.includes('launchbox-app.com')
    ? 'https://gamesdb.launchbox-app.com/'
    : 'https://thegamesdb.net/';

  const resp = await fetch(parsed.toString(), {
    headers: {
      'User-Agent': BROWSER_HEADERS['User-Agent'],
      Accept: 'image/avif,image/webp,image/png,image/jpeg,*/*',
      Referer: referer
    }
  });

  if (!resp.ok) return new Response('Upstream error', { status: 502 });

  const buf = await resp.arrayBuffer();
  if (buf.byteLength < 2500) {
    return new Response('Placeholder image filtered', { status: 404 });
  }

  return new Response(buf, {
    status: 200,
    headers: {
      'Content-Type': resp.headers.get('Content-Type') || 'image/jpeg',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'public, max-age=86400'
    }
  });
}

export async function onRequestGet(context) {
  const url = new URL(context.request.url);
  const action = (url.searchParams.get('action') || '').toLowerCase();

  try {
    if (action === 'tgdb') return await handleTheGamesDb(url);
    if (action === 'launchbox') return await handleLaunchBox(url);
    if (action === 'proxy_image') return await handleProxyImage(url);
    return jsonResponse({ error: 'Unknown action' }, 400, 60);
  } catch (err) {
    return jsonResponse({ results: [], error: String(err?.message || err) }, 200, 60);
  }
}
