/**
 * Cloudflare Pages Function: /api/scrape
 *
 * Server-side keyless scraper & image proxy for RetroVault.
 * Supports:
 *  - GET /api/scrape?action=tgdb&name=...&platform=...
 *  - GET /api/scrape?action=launchbox&name=...&platform=...&region=...
 *  - GET /api/scrape?action=proxy_image&url=...
 */

const TGDB_PLATFORMS = {
  NES: 7,
  SNES: 6,
  GB: 4,
  GBC: 41,
  GBA: 5,
  Genesis: 36
};

const LAUNCHBOX_PLATFORMS = {
  NES: 'Nintendo Entertainment System',
  SNES: 'Super Nintendo Entertainment System',
  GB: 'Nintendo Game Boy',
  GBC: 'Nintendo Game Boy Color',
  GBA: 'Nintendo Game Boy Advance',
  Genesis: 'Sega Genesis'
};

const REGION_ORDER = {
  USA: ['North America', 'United States', 'World', 'Europe', 'Japan'],
  Europe: ['Europe', 'United Kingdom', 'World', 'North America', 'Japan'],
  Japan: ['Japan', 'Asia', 'World', 'North America', 'Europe'],
  World: ['World', 'North America', 'Europe', 'Japan']
};

const BROWSER_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9'
};

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-store, no-cache, must-revalidate'
    }
  });
}

function normalizeTitle(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/&amp;/g, 'and')
    .replace(/\bmegaman\b/g, 'mega man')
    .replace(/[_-]+/g, ' ')
    .replace(/[^a-z0-9\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function titleTokens(str) {
  return normalizeTitle(str).split(' ').filter(Boolean);
}

function isTitleMatch(queryTitle, candidateTitle) {
  const qNorm = normalizeTitle(queryTitle);
  const cNorm = normalizeTitle(candidateTitle);
  if (!qNorm || !cNorm) return false;
  if (qNorm === cNorm) return true;
  if (cNorm.startsWith(qNorm) || qNorm.startsWith(cNorm)) return true;

  const qToks = titleTokens(qNorm);
  const cToks = new Set(titleTokens(cNorm));
  if (!qToks.length) return false;

  // Enforce trailing sequel number match when present
  const qNum = qToks[qToks.length - 1];
  if (/^\d+$/.test(qNum) && !cToks.has(qNum)) return false;

  let hits = 0;
  for (const t of qToks) {
    if (cToks.has(t)) hits++;
  }
  return hits / qToks.length >= 0.75;
}

/**
 * 1. TheGamesDB Keyless Search
 */
async function handleTheGamesDb(name, platform) {
  const platformId = TGDB_PLATFORMS[platform] || '';
  const searchParams = new URLSearchParams({ name });
  if (platformId) searchParams.set('platform_id[]', String(platformId));

  const targetUrl = `https://thegamesdb.net/search.php?${searchParams.toString()}`;
  const resp = await fetch(targetUrl, {
    headers: {
      ...BROWSER_HEADERS,
      Referer: 'https://thegamesdb.net/'
    }
  });

  if (!resp.ok) return [];
  const html = await resp.text();

  const results = [];
  const seen = new Set();

  // Match game cards on TheGamesDB search results page
  const cardRegex =
    /<a[^>]+href=["']\/game\.php\?id=(\d+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = cardRegex.exec(html)) !== null) {
    const block = match[2];
    const imgMatch = block.match(
      /(?:https:\/\/cdn\.thegamesdb\.net)?\/images\/(?:thumb|small|medium|original)\/boxart\/(front|back)\/(\d+-\d+\.(?:jpg|jpeg|png|webp))/i
    );
    if (!imgMatch) continue;

    const textOnly = block.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    if (textOnly && !isTitleMatch(name, textOnly)) continue;

    const side = imgMatch[1].toLowerCase() === 'back' ? 'Back' : 'Front';
    const filePart = imgMatch[2];
    const medUrl = `https://cdn.thegamesdb.net/images/medium/boxart/${imgMatch[1].toLowerCase()}/${filePart}`;
    if (seen.has(medUrl)) continue;
    seen.add(medUrl);

    results.push({
      artUrl: medUrl,
      title: textOnly || name,
      source: `TheGamesDB (${side})`
    });

    if (results.length >= 10) break;
  }

  // Fallback scan if card anchor markup varied
  if (results.length === 0) {
    const fallbackRegex =
      /(?:https:\/\/cdn\.thegamesdb\.net)?\/images\/(?:thumb|small|medium|original)\/boxart\/(front|back)\/(\d+-\d+\.(?:jpg|jpeg|png|webp))/gi;
    while ((match = fallbackRegex.exec(html)) !== null) {
      const side = match[1].toLowerCase() === 'back' ? 'Back' : 'Front';
      const medUrl = `https://cdn.thegamesdb.net/images/medium/boxart/${match[1].toLowerCase()}/${match[2]}`;
      if (seen.has(medUrl)) continue;
      seen.add(medUrl);

      results.push({
        artUrl: medUrl,
        title: name,
        source: `TheGamesDB (${side})`
      });
      if (results.length >= 6) break;
    }
  }

  return results;
}

/**
 * 2. LaunchBox Games Database (Official Front Box Art ONLY — Section-Sliced)
 */
async function handleLaunchBox(name, platform, preferredRegion = 'USA') {
  const lbPlatform = LAUNCHBOX_PLATFORMS[platform] || '';
  const searchParams = new URLSearchParams({ title: name });
  if (lbPlatform) searchParams.set('platform', lbPlatform);

  const searchUrl = `https://gamesdb.launchbox-app.com/games/results/?${searchParams.toString()}`;
  const searchResp = await fetch(searchUrl, {
    headers: {
      ...BROWSER_HEADERS,
      Referer: 'https://gamesdb.launchbox-app.com/'
    }
  });

  if (!searchResp.ok) return [];
  const searchHtml = await searchResp.text();

  // Find the top matching /games/details/{id}-{slug} link
  const linkRegex = /href=["'](?:https:\/\/gamesdb\.launchbox-app\.com)?\/games\/details\/(\d+-[a-z0-9-]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let bestSlug = '';
  let bestTitle = name;
  let match;

  while ((match = linkRegex.exec(searchHtml)) !== null) {
    const slug = match[1];
    const rawText = match[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    const slugReadable = slug.replace(/^\d+-/, '').replace(/-/g, ' ');
    const candidateTitle = rawText || slugReadable;

    if (isTitleMatch(name, candidateTitle) || isTitleMatch(name, slugReadable)) {
      bestSlug = slug;
      bestTitle = rawText || name;
      break;
    }
  }

  if (!bestSlug) return [];

  // Fetch the dedicated /games/images/{id}-{slug} page where categorized sections live
  const imagesUrl = `https://gamesdb.launchbox-app.com/games/images/${bestSlug}`;
  const imagesResp = await fetch(imagesUrl, {
    headers: {
      ...BROWSER_HEADERS,
      Referer: searchUrl
    }
  });

  if (!imagesResp.ok) return [];
  const imagesHtml = await imagesResp.text();

  // Slice strictly from the "Box - Front" section header until the next media category heading
  const frontHeaderMatch = /<h[1-6][^>]*>\s*Box\s*-\s*Front\s*<\/h[1-6]>/i.exec(imagesHtml);
  let targetHtml = '';

  if (frontHeaderMatch) {
    const afterFront = imagesHtml.slice(frontHeaderMatch.index + frontHeaderMatch[0].length);
    const nextHeaderMatch = /<h[1-6][^>]*>\s*(?:Box\s*-|Fanart|Clear\s*Logo|Banner|Screenshot|Cart|Disc|Advertisement|Flyer|Manual|Arcade|Steam|Epic)/i.exec(afterFront);
    targetHtml = nextHeaderMatch ? afterFront.slice(0, nextHeaderMatch.index) : afterFront.slice(0, 25000);
  } else {
    // Fallback if headings use non-h tags: locate "Box - Front" text boundary directly
    const textHeaderMatch = />\s*Box\s*-\s*Front\s*</i.exec(imagesHtml);
    if (textHeaderMatch) {
      const afterFront = imagesHtml.slice(textHeaderMatch.index + textHeaderMatch[0].length);
      const nextSectionMatch = />\s*(?:Box\s*-\s*(?:Back|3D|Spine)|Fanart|Clear\s*Logo|Banner|Screenshot|Cart|Disc|Advertisement|Flyer)\b/i.exec(afterFront);
      targetHtml = nextSectionMatch ? afterFront.slice(0, nextSectionMatch.index) : afterFront.slice(0, 25000);
    }
  }

  if (!targetHtml) return [];

  const candidates = [];
  const seenUrls = new Set();

  // Extract full-res image URLs exclusively inside the sliced Box - Front section
  const urlRegex = /https:\/\/images\.launchbox-app\.com\/[a-zA-Z0-9/_-]+\.(?:jpg|jpeg|png|webp)/gi;
  while ((match = urlRegex.exec(targetHtml)) !== null) {
    const imgUrl = match[0];
    if (seenUrls.has(imgUrl)) continue;
    seenUrls.add(imgUrl);

    // Check immediate surrounding text (within 250 chars) for region tags like (North America) or (Europe)
    const contextSnippet = targetHtml.slice(Math.max(0, match.index - 120), match.index + imgUrl.length + 220).replace(/<[^>]+>/g, ' ');
    if (/Fanart|Reconstructed|Custom|Mockup/i.test(contextSnippet)) continue;

    let regionLabel = 'Front';
    const regionMatch = contextSnippet.match(/\((North America|United States|Europe|United Kingdom|Japan|World|Australia|Germany|France|Spain|Italy|Brazil)\)/i);
    if (regionMatch) regionLabel = regionMatch[1].trim();

    candidates.push({
      artUrl: imgUrl,
      title: bestTitle,
      regionLabel,
      source: `LaunchBox (${regionLabel})`
    });
  }

  // Sort by user's preferred region and return up to 3 Official Front Box Art covers
  const prefList = REGION_ORDER[preferredRegion] || REGION_ORDER.USA;
  candidates.sort((a, b) => {
    const idxA = prefList.findIndex((r) => a.regionLabel.toLowerCase().includes(r.toLowerCase()));
    const idxB = prefList.findIndex((r) => b.regionLabel.toLowerCase().includes(r.toLowerCase()));
    const rankA = idxA === -1 ? 99 : idxA;
    const rankB = idxB === -1 ? 99 : idxB;
    return rankA - rankB;
  });

  return candidates.slice(0, 3).map(({ artUrl, title, source }) => ({
    artUrl,
    title,
    source
  }));
}

/**
 * 3. Hotlink-Safe Image Proxy for LaunchBox & TheGamesDB
 */
async function handleProxyImage(rawUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return new Response('Invalid URL', { status: 400 });
  }

  const allowedHosts = [
    'images.launchbox-app.com',
    'gamesdb.launchbox-app.com',
    'cdn.thegamesdb.net'
  ];

  if (!allowedHosts.includes(parsed.hostname)) {
    return new Response('Host not allowed', { status: 403 });
  }

  const referer = parsed.hostname.includes('launchbox-app.com')
    ? 'https://gamesdb.launchbox-app.com/'
    : 'https://thegamesdb.net/';

  const imgResp = await fetch(parsed.toString(), {
    headers: {
      'User-Agent': BROWSER_HEADERS['User-Agent'],
      Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
      Referer: referer
    }
  });

  if (!imgResp.ok) {
    return new Response('Upstream image error', { status: imgResp.status });
  }

  const contentType = imgResp.headers.get('Content-Type') || 'image/jpeg';
  const body = await imgResp.arrayBuffer();

  return new Response(body, {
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

  try {
    if (action === 'proxy_image') {
      const target = url.searchParams.get('url') || '';
      if (!target) return new Response('Missing url parameter', { status: 400 });
      return await handleProxyImage(target);
    }

    const name = (url.searchParams.get('name') || '').trim();
    const platform = (url.searchParams.get('platform') || '').trim();
    const region = (url.searchParams.get('region') || 'USA').trim();

    if (!name) {
      return jsonResponse({ results: [], error: 'Missing game name' }, 400);
    }

    if (action === 'tgdb') {
      const results = await handleTheGamesDb(name, platform);
      return jsonResponse({ results }, 200);
    }

    if (action === 'launchbox') {
      const results = await handleLaunchBox(name, platform, region);
      return jsonResponse({ results }, 200);
    }

    return jsonResponse({ results: [], error: 'Unknown action' }, 400);
  } catch (err) {
    return jsonResponse({ results: [], error: String(err?.message || err) }, 500);
  }
}
