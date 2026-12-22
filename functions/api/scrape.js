/**
 * Cloudflare Pages Function: /api/scrape
 *
 * Server-side keyless scraper for TheGamesDB, avoiding browser CORS restrictions.
 */

const TGDB_PLATFORMS = {
  NES: { id: 7, slug: 'nintendo-entertainment-system-nes' },
  SNES: { id: 6, slug: 'super-nintendo-snes' },
  GB: { id: 4, slug: 'nintendo-game-boy' },
  GBC: { id: 41, slug: 'nintendo-game-boy-color' },
  GBA: { id: 5, slug: 'nintendo-game-boy-advance' },
  Genesis: { id: 36, slug: 'sega-genesis' }
};

const BROWSER_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9'
};

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'public, max-age=300'
    }
  });
}

function normalizeTokens(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/\bmegaman\b/g, 'mega man')
    .replace(/&amp;/g, 'and')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

function isStrictTitleMatch(queryName, candidateName) {
  const qTokens = normalizeTokens(queryName);
  const cTokens = normalizeTokens(candidateName);
  if (!qTokens.length || !cTokens.length) return false;

  const cSet = new Set(cTokens);
  let hits = 0;
  for (const t of qTokens) {
    if (cSet.has(t)) hits++;
  }

  const ratio = hits / qTokens.length;
  if (ratio < 0.8) return false;

  const qNum = qTokens.find((t) => /^\d+$/.test(t));
  const cNum = cTokens.find((t) => /^\d+$/.test(t));
  if (qNum && cNum && qNum !== cNum) return false;

  return true;
}

async function handleTheGamesDb(url) {
  const name = (url.searchParams.get('name') || '').trim();
  const system = (url.searchParams.get('platform') || '').trim();
  const apiKey = (url.searchParams.get('apikey') || '').trim();

  if (!name) return jsonResponse({ results: [] });

  const platformInfo = TGDB_PLATFORMS[system];
  const results = [];
  const seen = new Set();

  const addResult = (artUrl, title, source) => {
    if (!artUrl || seen.has(artUrl)) return;
    seen.add(artUrl);
    results.push({ artUrl, title: title || name, source });
  };

  // 1. Official API v1.1 if optional key provided
  if (apiKey) {
    try {
      const params = new URLSearchParams({
        apikey: apiKey,
        name,
        include: 'boxart'
      });
      if (platformInfo?.id) params.set('filter[platform]', String(platformInfo.id));

      const resp = await fetch(`https://api.thegamesdb.net/v1.1/Games/ByGameName?${params.toString()}`, {
        headers: { 'Accept': 'application/json' }
      });
      if (resp.ok) {
        const json = await resp.json();
        const gamesList = json?.data?.games || [];
        const boxartMap = json?.include?.boxart?.data || {};
        const baseUrl = json?.include?.boxart?.base_url?.medium || json?.include?.boxart?.base_url?.original || '';

        if (baseUrl) {
          for (const g of gamesList.slice(0, 8)) {
            const arts = boxartMap[String(g.id)] || [];
            for (const a of arts) {
              if (a.type === 'boxart' && a.filename) {
                const side = a.side === 'back' ? 'Back' : 'Front';
                addResult(`${baseUrl}${a.filename}`, g.game_title || name, `TheGamesDB (${side})`);
              }
            }
          }
        }
      }
    } catch (e) {
      // Fall back to keyless search
    }
  }

  // 2. Keyless server-side search on TheGamesDB
  if (results.length === 0) {
    const searchUrls = [];
    if (platformInfo?.id) {
      searchUrls.push(`https://thegamesdb.net/search.php?name=${encodeURIComponent(name)}&platform_id%5B%5D=${platformInfo.id}`);
    }
    searchUrls.push(`https://thegamesdb.net/search.php?name=${encodeURIComponent(name)}`);

    for (const targetUrl of searchUrls) {
      try {
        const resp = await fetch(targetUrl, { headers: BROWSER_HEADERS });
        if (!resp.ok) continue;
        const html = await resp.text();

        const cardRegex = /<div[^>]*class="[^"]*card[^"]*"[^>]*>([\s\S]*?)<\/div>\s*<\/a>/gi;
        let cardMatch;
        while ((cardMatch = cardRegex.exec(html)) !== null) {
          const block = cardMatch[1];
          const titleMatch = block.match(/<p[^>]*>([^<]+)<\/p>/i) || block.match(/alt="([^"]+)"/i);
          const cardTitle = titleMatch ? titleMatch[1].trim() : '';
          if (cardTitle && !isStrictTitleMatch(name, cardTitle)) continue;

          const imgMatch = block.match(/(?:https:\/\/cdn\.thegamesdb\.net)?\/images\/(?:thumb|small|medium|original)\/boxart\/(front|back)\/(\d+-\d+\.(?:jpg|jpeg|png|webp))/i);
          if (imgMatch) {
            const side = imgMatch[1].toLowerCase() === 'back' ? 'Back' : 'Front';
            const medUrl = `https://cdn.thegamesdb.net/images/medium/boxart/${imgMatch[1].toLowerCase()}/${imgMatch[2]}`;
            addResult(medUrl, cardTitle || name, `TheGamesDB (${side})`);
          }
          if (results.length >= 16) break;
        }

        if (results.length === 0) {
          const imgRegex = /(?:https:\/\/cdn\.thegamesdb\.net)?\/images\/(?:thumb|small|medium|original)\/boxart\/(front|back)\/(\d+-\d+\.(?:jpg|jpeg|png|webp))/gi;
          let match;
          while ((match = imgRegex.exec(html)) !== null) {
            const side = match[1].toLowerCase() === 'back' ? 'Back' : 'Front';
            const filePart = match[2];
            const medUrl = `https://cdn.thegamesdb.net/images/medium/boxart/${match[1].toLowerCase()}/${filePart}`;
            addResult(medUrl, name, `TheGamesDB (${side})`);
            if (results.length >= 12) break;
          }
        }
        if (results.length > 0) break;
      } catch (e) {
        // Try next URL
      }
    }
  }

  return jsonResponse({ results });
}

export async function onRequestGet(context) {
  const url = new URL(context.request.url);
  const action = (url.searchParams.get('action') || '').toLowerCase();

  if (action === 'tgdb') {
    return handleTheGamesDb(url);
  }

  return jsonResponse({ error: 'Invalid action' }, 400);
}
