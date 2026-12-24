/**
 * Cloudflare Pages Function: /api/scrape
 *
 * Server-side keyless scraper & image proxy for RetroVault.
 * Supports all EmulatorJS systems across:
 *  - GET /api/scrape?action=tgdb&name=...&platform=...
 *  - GET /api/scrape?action=launchbox&name=...&platform=...&region=...
 *  - GET /api/scrape?action=proxy_image&url=...
 */

const TGDB_PLATFORMS = {
  NES: 7,
  FDS: 4936,
  SNES: 6,
  N64: 3,
  GB: 4,
  GBC: 41,
  GBA: 5,
  NDS: 8,
  'Virtual Boy': 4918,
  'Master System': 35,
  'Game Gear': 20,
  Genesis: 36,
  'Sega 32X': 33,
  'Sega CD': 21,
  Saturn: 17,
  PlayStation: 10,
  PSP: 13,
  'TurboGrafx-16': 34,
  'Atari 2600': 22,
  'Atari 5200': 26,
  'Atari 7800': 27,
  'Atari Lynx': 4924,
  'Atari Jaguar': 28,
  'Neo Geo Pocket': 4922,
  'Neo Geo Pocket Color': 4923,
  WonderSwan: 4925,
  'WonderSwan Color': 4926,
  ColecoVision: 31,
  Intellivision: 32,
  Vectrex: 4939,
  '3DO': 25,
  'Commodore 64': 40,
  Amiga: 4911,
  MSX: 4929,
  'Amstrad CPC': 4914,
  'ZX Spectrum': 4913,
  DOS: 1,
  Arcade: 23
};

const LAUNCHBOX_PLATFORMS = {
  NES: 'Nintendo Entertainment System',
  FDS: 'Nintendo Famicom Disk System',
  SNES: 'Super Nintendo Entertainment System',
  N64: 'Nintendo 64',
  N64DD: 'Nintendo 64DD',
  GB: 'Nintendo Game Boy',
  GBC: 'Nintendo Game Boy Color',
  GBA: 'Nintendo Game Boy Advance',
  NDS: 'Nintendo DS',
  'Virtual Boy': 'Nintendo Virtual Boy',
  'Master System': 'Sega Master System',
  'SG-1000': 'Sega SG-1000',
  'Game Gear': 'Sega Game Gear',
  Genesis: 'Sega Genesis',
  'Sega 32X': 'Sega 32X',
  'Sega CD': 'Sega CD',
  Saturn: 'Sega Saturn',
  PlayStation: 'Sony Playstation',
  PSP: 'Sony PSP',
  'TurboGrafx-16': 'NEC TurboGrafx-16',
  SuperGrafx: 'NEC PC Engine SuperGrafx',
  'Atari 2600': 'Atari 2600',
  'Atari 5200': 'Atari 5200',
  'Atari 7800': 'Atari 7800',
  'Atari Lynx': 'Atari Lynx',
  'Atari Jaguar': 'Atari Jaguar',
  'Neo Geo Pocket': 'SNK Neo Geo Pocket',
  'Neo Geo Pocket Color': 'SNK Neo Geo Pocket Color',
  WonderSwan: 'WonderSwan',
  'WonderSwan Color': 'WonderSwan Color',
  ColecoVision: 'ColecoVision',
  Intellivision: 'Mattel Intellivision',
  Vectrex: 'GCE Vectrex',
  '3DO': '3DO Interactive Multiplayer',
  'Commodore 64': 'Commodore 64',
  Amiga: 'Commodore Amiga',
  MSX: 'Microsoft MSX',
  MSX2: 'Microsoft MSX2',
  'Amstrad CPC': 'Amstrad CPC',
  'ZX Spectrum': 'Sinclair ZX Spectrum',
  DOS: 'MS-DOS',
  Arcade: 'Arcade'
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

const ROMHACK_OR_UNOFFICIAL_RE =
  /\b(?:hack|romhack|rom\s*hack|fangame|fan\s*game|fan\s*made|homebrew|bootleg|pirate|unlicensed|unl|proto|prototype|beta|demo|sample|kiosk|translation|translated|redux|kaizo|randomizer|plus|deluxe\s*hack|edition\s*hack)\b/i;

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
    .replace(/\s*\([^)]*\)/g, ' ')
    .replace(/\s*\[[^\]]*\]/g, ' ')
    .replace(/[_-]+/g, ' ')
    .replace(/[^a-z0-9\s]/g, '')
    .replace(/\bviii\b/g, '8')
    .replace(/\bvii\b/g, '7')
    .replace(/\bvi\b/g, '6')
    .replace(/\biv\b/g, '4')
    .replace(/\bv\b/g, '5')
    .replace(/\biii\b/g, '3')
    .replace(/\bii\b/g, '2')
    .replace(/\bi\b/g, '1')
    .replace(/\s+/g, ' ')
    .trim();
}

function titleTokens(str) {
  return normalizeTitle(str).split(' ').filter(Boolean);
}

function extractNumericTokens(tokens) {
  return tokens.filter((t) => /^\d+$/.test(t));
}

function isNearExactTitleMatch(queryTitle, candidateTitle) {
  const rawCand = String(candidateTitle || '');
  if (ROMHACK_OR_UNOFFICIAL_RE.test(rawCand)) return false;

  const qNorm = normalizeTitle(queryTitle);
  const cNorm = normalizeTitle(rawCand);
  if (!qNorm || !cNorm) return false;
  if (qNorm === cNorm) return true;

  const qToks = titleTokens(qNorm);
  const cToks = titleTokens(cNorm);
  if (!qToks.length || !cToks.length) return false;

  const qNums = extractNumericTokens(qToks);
  const cNums = extractNumericTokens(cToks);
  if (qNums.join(',') !== cNums.join(',')) return false;

  const stopWords = new Set(['the', 'a', 'an', 'of', 'and', 'in', 'to']);
  const qCore = qToks.filter((t) => !stopWords.has(t));
  const cCore = cToks.filter((t) => !stopWords.has(t));
  if (!qCore.length || !cCore.length) return false;

  if (qCore.join(' ') === cCore.join(' ')) return true;

  const qSet = new Set(qCore);
  const cSet = new Set(cCore);
  let hits = 0;
  for (const t of qSet) {
    if (cSet.has(t)) hits++;
  }

  const queryCoverage = hits / qSet.size;
  const candidatePrecision = hits / cSet.size;

  return queryCoverage >= 0.9 && candidatePrecision >= 0.85;
}

/**
 * 1. TheGamesDB Keyless Search (Near-Exact Match Only)
 */
async function handleTheGamesDb(name, platform) {
  const platformId = TGDB_PLATFORMS[platform] || '';
  const searchParams = new URLSearchParams({ name });
  if (platformId) searchParams.set('platform_id[]', String(platformId));

  const targetUrl = `https://thegamesdb.net{searchParams.toString()}`;
  const resp = await fetch(targetUrl, {
    headers: {
      ...BROWSER_HEADERS,
      Referer: 'https://thegamesdb.net'
    }
  });

  if (!resp.ok) return [];
  const html = await resp.text();

  const results = [];
  const seen = new Set();

  const cardRegex =
    /<a[^>]+href=["']\/game\.php\?id=(\d+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = cardRegex.exec(html)) !== null) {
    const block = match[2];
    const imgMatch = block.match(
      /(?:https:\/\/cdn\.thegamesdb\.net)?\/images\/(?:thumb|small|medium|original)\/boxart\/(front|back)\/(\d+-\d+\.(?:jpg|jpeg|png|webp))/i
    );
    if (!imgMatch) continue;

    const titleTagMatch = block.match(/<(?:h[1-6]|p|div|span)[^>]*>([^<]{2,90})<\/(?:h[1-6]|p|div|span)>/i);
    const textOnly = (titleTagMatch ? titleTagMatch[1] : block.replace(/<[^>]+>/g, ' '))
      .replace(/\s+/g, ' ')
      .trim();

    if (!textOnly || !isNearExactTitleMatch(name, textOnly)) continue;

    const side = imgMatch[1].toLowerCase() === 'back' ? 'Back' : 'Front';
    const filePart = imgMatch[2];
    const medUrl = `https://thegamesdb.net{imgMatch[1].toLowerCase()}/${filePart}`;
    if (seen.has(medUrl)) continue;
    seen.add(medUrl);

    results.push({
      artUrl: medUrl,
      title: textOnly,
      source: `TheGamesDB (${side})`
    });

    if (results.length >= 8) break;
  }

  return results;
}

function isStrictOfficialBoxFront(labelText) {
  const clean = String(labelText || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  if (!clean) return false;
  if (!/\bBox\s*-\s*Front\b|\bBox\s+Front\b/i.test(clean)) return false;
  if (
    /\b(?:Fanart|Reconstructed|Custom|Mockup|3D|Back|Spine|Flyer|Screenshot|Banner|Clear\s*Logo|Disc|Cart|Advertisement|Arcade)\b/i.test(
      clean
    )
  ) {
    return false;
  }
  return true;
}

/**
 * 2. LaunchBox Games Database (Official Front Box Art ONLY — Near-Exact Title Match)
 */
async function handleLaunchBox(name, platform, preferredRegion = 'USA') {
  const lbPlatform = LAUNCHBOX_PLATFORMS[platform] || '';
  const searchParams = new URLSearchParams({ title: name });
  if (lbPlatform) searchParams.set('platform', lbPlatform);

  const searchUrl = `https://launchbox-app.com{searchParams.toString()}`;
  const searchResp = await fetch(searchUrl, {
    headers: {
      ...BROWSER_HEADERS,
      Referer: 'https://gamesdb.launchbox-app.com/'
    }
  });

  if (!searchResp.ok) return [];
  const searchHtml = await searchResp.text();

  const linkRegex =
    /href=["'](?:https:\/\/gamesdb\.launchbox-app\.com)?\/games\/details\/(\d+-[a-z0-9-]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let bestSlug = '';
  let bestTitle = name;
  let match;

  while ((match = linkRegex.exec(searchHtml)) !== null) {
    const slug = match[1];
    const headingMatch = match[2].match(/<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/i);
    const rawText = (headingMatch ? headingMatch[1] : match[2]).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    const slugReadable = slug.replace(/^\d+-/, '').replace(/-/g, ' ');

    if (isNearExactTitleMatch(name, slugReadable) || (rawText && isNearExactTitleMatch(name, rawText))) {
      bestSlug = slug;
      bestTitle = rawText && rawText.length <= 80 && !ROMHACK_OR_UNOFFICIAL_RE.test(rawText) ? rawText : name;
      break;
    }
  }

  if (!bestSlug) return [];

  const imagesUrl = `https://launchbox-app.com{bestSlug}`;
  const imagesResp = await fetch(imagesUrl, {
    headers: {
      ...BROWSER_HEADERS,
      Referer: searchUrl
    }
  });

  if (!imagesResp.ok) return [];
  const imagesHtml = await imagesResp.text();

  const candidates = [];
  const seenUrls = new Set();

  const cardPairRegex =
    /<a[^>]+href=["'](https:\/\/images\.launchbox-app\.com\/[^"']+\.(?:jpg|jpeg|png|webp))["'][^>]*>([\s\S]*?)<\/a>([\s\S]{0,350}?)(?=<a[^>]+href=["']https:\/\/images\.launchbox-app\.com\/|<\/section>|<\/main>|$)/gi;

  while ((match = cardPairRegex.exec(imagesHtml)) !== null) {
    const imgUrl = match[1];
    const insideAnchor = match[2] || '';
const trailingCaption = match[3] || '';
const cardLabel = ${insideAnchor} ${trailingCaption};
if (!isStrictOfficialBoxFront(cardLabel)) continue;
if (seenUrls.has(imgUrl)) continue;
seenUrls.add(imgUrl);
let regionLabel = 'Front';
const regionMatch = cardLabel.match(/Box\s*-?\sFront\s\(([^)]+)\)/i);
if (regionMatch) regionLabel = regionMatch[1].trim();
candidates.push({
artUrl: imgUrl,
title: bestTitle,
regionLabel,
source: LaunchBox (${regionLabel})
});
}
if (candidates.length === 0) {
const imgTagRegex = /<img[^>]+>/gi;
while ((match = imgTagRegex.exec(imagesHtml)) !== null) {
const tag = match[0];
const altMatch = tag.match(/\b(?:alt|title)="'["']/i);
if (!altMatch || !isStrictOfficialBoxFront(altMatch[1])) continue;
const srcMatch = tag.match(
/\b(?:data-src|src)="'["']/i
);
if (!srcMatch) continue;
const imgUrl = srcMatch[1];
if (seenUrls.has(imgUrl)) continue;
seenUrls.add(imgUrl);
let regionLabel = 'Front';
const regionMatch = altMatch[1].match(/Box\s*-?\sFront\s\(([^)]+)\)/i);
if (regionMatch) regionLabel = regionMatch[1].trim();
candidates.push({
artUrl: imgUrl,
title: bestTitle,
regionLabel,
source: LaunchBox (${regionLabel})
});
}
}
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
function isWidescreenFanartDimensions(bytes, contentType) {
try {
if (contentType.includes('png') && bytes.length >= 24) {
const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const w = view.getUint32(16, false);
const h = view.getUint32(20, false);
if (w > 0 && h > 0 && w / h > 1.55) return true;
} else if ((contentType.includes('jpeg') || contentType.includes('jpg')) && bytes.length >= 16) {
let i = 2;
while (i + 9 < bytes.length) {
if (bytes[i] !== 0xff) break;
const marker = bytes[i + 1];
const len = (bytes[i + 2] << 8) | bytes[i + 3];
if (marker >= 0xc0 && marker <= 0xc3) {
const h = (bytes[i + 5] << 8) | bytes[i + 6];
const w = (bytes[i + 7] << 8) | bytes[i + 8];
if (w > 0 && h > 0 && w / h > 1.55) return true;
break;
}
i += 2 + len;
}
}
} catch {
// Ignore dimension parse errors
}
return false;
}
/**
• 
	3. Hotlink-Safe Image Proxy for LaunchBox & TheGamesDB
*/
async function handleProxyImage(rawUrl) {
let parsed;
try {
parsed = new URL(rawUrl);
} catch {
return new Response('Invalid URL', { status: 400 });
}
const allowedHosts = [
'launchbox-app.com',
'gamesdb.launchbox-app.com',
'cdn.thegamesdb.net'
];
if (!allowedHosts.includes(parsed.hostname)) {
return new Response('Host not allowed', { status: 403 });
}
const referer = parsed.hostname.includes('launchbox-app.com')
? 'https://gamesdb.launchbox-app.com/'
: 'thegamesdb.net';
const imgResp = await fetch(parsed.toString(), {
headers: {
'User-Agent': BROWSER_HEADERS['User-Agent'],
Accept: 'image/avif,image/webp,image/apng,image/,/*;q=0.8',
Referer: referer
}
});
if (!imgResp.ok) {
return new Response('Upstream image error', { status: imgResp.status });
}
const contentType = imgResp.headers.get('Content-Type') || 'image/jpeg';
const buf = await imgResp.arrayBuffer();
const bytes = new Uint8Array(buf);
if (parsed.hostname.includes('launchbox-app.com') && isWidescreenFanartDimensions(bytes, contentType)) {
return new Response('Rejected widescreen fanart', { status: 422 });
}
return new Response(buf, {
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
