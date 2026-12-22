/**
 * RetroVault Keyless & Hybrid Artwork/Metadata Scrapers (scrapers.js)
 *
 * Provides zero-configuration scraping for:
 *  1. Libretro Thumbnails (Regional Boxarts, Titles, Snaps & GitHub Tree Fuzzy Index)
 *  2. TheGamesDB (Keyless web-search / mirror fallback + optional API v1.1 support)
 */
(() => {
  'use strict';

  const REGION_PRIORITY_MAP = {
    USA: ['(USA)', '(USA, Europe)', '(World)', '(Japan, USA)', '(Europe)', '(Japan)', '(Japan, Korea)'],
    Europe: ['(Europe)', '(USA, Europe)', '(World)', '(USA)', '(Japan)', '(Japan, Korea)'],
    Japan: ['(Japan)', '(Japan, Korea)', '(Japan, USA)', '(World)', '(USA)', '(Europe)'],
    World: ['(World)', '(USA, Europe)', '(USA)', '(Europe)', '(Japan)']
  };

  const TGDB_PLATFORM_SLUGS = {
    NES: { id: 7, slug: 'nintendo-entertainment-system-nes' },
    SNES: { id: 6, slug: 'super-nintendo-snes' },
    GB: { id: 4, slug: 'nintendo-game-boy' },
    GBC: { id: 41, slug: 'nintendo-game-boy-color' },
    GBA: { id: 5, slug: 'nintendo-game-boy-advance' },
    Genesis: { id: 36, slug: 'sega-genesis' }
  };

  // Public CORS-safe proxies for keyless web search fallback when running in a browser
  const CORS_PROXIES = [
    (url) => `https://api.allorigins.win/raw?url=${encodeURIComponent(url)}`,
    (url) => `https://corsproxy.io/?${encodeURIComponent(url)}`
  ];

  // In-memory caches to keep scraping fast and avoid duplicate network calls
  const repoTreeCache = new Map();
  const tgdbQueryCache = new Map();

  function normalizeText(str) {
    return String(str || '')
      .toLowerCase()
      .replace(/\bmegaman\b/g, 'mega man')
      .replace(/[_-]+/g, ' ')
      .replace(/[^a-z0-9\s]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function tokenize(str) {
    return normalizeText(str).split(' ').filter(Boolean);
  }

  function computeSimilarityScore(queryTitle, candidateTitle, preferredRegion = 'USA') {
    const qNorm = normalizeText(queryTitle);
    const cClean = String(candidateTitle || '').replace(/\s*\([^)]*\)/g, '').replace(/\.png$/i, '');
    const cNorm = normalizeText(cClean);
    if (!qNorm || !cNorm) return 0;

    let score = 0;
    if (qNorm === cNorm) score += 100;
    else if (cNorm.startsWith(qNorm) || qNorm.startsWith(cNorm)) score += 70;
    else {
      const qTokens = new Set(tokenize(qNorm));
      const cTokens = tokenize(cNorm);
      let hits = 0;
      for (const t of cTokens) {
        if (qTokens.has(t)) hits++;
      }
      const union = new Set([...qTokens, ...cTokens]).size || 1;
      score += Math.round((hits / union) * 65);
    }

    // Apply regional bonus
    const tags = REGION_PRIORITY_MAP[preferredRegion] || REGION_PRIORITY_MAP.USA;
    for (let i = 0; i < tags.length; i++) {
      if (String(candidateTitle).includes(tags[i])) {
        score += (tags.length - i) * 5;
        break;
      }
    }

    // Penalize demos, betas, protos, hacks
    if (/\((Beta|Proto|Demo|Sample|Promo|Unl)\b/i.test(candidateTitle)) {
      score -= 35;
    }

    return score;
  }

  async function fetchWithCorsFallback(targetUrl, timeoutMs = 8500) {
    // 1. Try direct fetch first
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 4000);
      const directResp = await fetch(targetUrl, { signal: ctrl.signal });
      clearTimeout(t);
      if (directResp.ok) return await directResp.text();
    } catch (e) {
      // Expected for non-CORS endpoints in browser; fall through to proxies
    }

    // 2. Try CORS proxies sequentially
    for (const buildProxy of CORS_PROXIES) {
      try {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), timeoutMs);
        const resp = await fetch(buildProxy(targetUrl), { signal: ctrl.signal });
        clearTimeout(t);
        if (resp.ok) {
          const text = await resp.text();
          if (text && text.length > 60) return text;
        }
      } catch (e) {
        // Try next proxy
      }
    }
    return '';
  }

  /**
   * 1. Build region-prioritized Libretro thumbnail candidates
   */
  function buildRegionOrderedLibretroCandidates(opts) {
    const {
      noExt,
      exSan,
      base,
      allBases = [],
      extraExact = [],
      directArtUrls = {},
      nk = '',
      repo = '',
      preferredRegion = 'USA',
      swapRomanArabicKeys = (k) => [k]
    } = opts || {};

    if (!repo) return [];

    const seen = new Set();
    const results = [];
    const regionTags = REGION_PRIORITY_MAP[preferredRegion] || REGION_PRIORITY_MAP.USA;

    const addCandidate = (url, dbName, source) => {
      if (!url || seen.has(url)) return;
      seen.add(url);
      results.push({ url, dbName, source });
    };

    // Direct curated URLs first
    for (const k of swapRomanArabicKeys(nk)) {
      if (directArtUrls[k]) {
        addCandidate(directArtUrls[k], base || noExt, 'Curated');
      }
    }

    // Exact filename match in Libretro Boxarts
    if (exSan && exSan !== base) {
      addCandidate(
        `https://raw.githubusercontent.com/libretro-thumbnails/${repo}/master/Named_Boxarts/${encodeURIComponent(exSan)}.png`,
        noExt,
        'Libretro Exact'
      );
    }

    // Explicit alias matches
    for (const aliasName of extraExact) {
      addCandidate(
        `https://raw.githubusercontent.com/libretro-thumbnails/${repo}/master/Named_Boxarts/${encodeURIComponent(aliasName)}.png`,
        aliasName,
        'Libretro Alias'
      );
    }

    // Ordered regional boxarts across all candidate titles
    for (const titleCandidate of allBases) {
      if (!titleCandidate) continue;
      for (const tag of regionTags) {
        const fullName = `${titleCandidate} ${tag}`;
        addCandidate(
          `https://raw.githubusercontent.com/libretro-thumbnails/${repo}/master/Named_Boxarts/${encodeURIComponent(fullName)}.png`,
          fullName,
          `Libretro ${tag.replace(/[()]/g, '')}`
        );
      }
      // Tagless fallback
      addCandidate(
        `https://raw.githubusercontent.com/libretro-thumbnails/${repo}/master/Named_Boxarts/${encodeURIComponent(titleCandidate)}.png`,
        titleCandidate,
        'Libretro'
      );
    }

    return results;
  }

  /**
   * 2. Fuzzy index lookup against Libretro's GitHub repository file tree
   */
  async function getRepoBoxartIndex(repo) {
    if (!repo) return [];
    if (repoTreeCache.has(repo)) return repoTreeCache.get(repo);

    const promise = (async () => {
      try {
        const apiUrl = `https://api.github.com/repos/libretro-thumbnails/${repo}/git/trees/master?recursive=1`;
        const resp = await fetch(apiUrl);
        if (!resp.ok) return [];
        const data = await resp.json();
        const files = (data.tree || [])
          .filter((item) => item.type === 'blob' && item.path.startsWith('Named_Boxarts/') && item.path.endsWith('.png'))
          .map((item) => item.path.slice('Named_Boxarts/'.length, -4));
        return files;
      } catch (e) {
        return [];
      }
    })();

    repoTreeCache.set(repo, promise);
    return promise;
  }

  async function findFuzzyRepoBoxarts(repo, candidateTitles = [], preferredRegion = 'USA') {
    const index = await getRepoBoxartIndex(repo);
    if (!index.length || !candidateTitles.length) return [];

    const scored = [];
    for (const fileBase of index) {
      let bestScore = 0;
      for (const qTitle of candidateTitles) {
        const sc = computeSimilarityScore(qTitle, fileBase, preferredRegion);
        if (sc > bestScore) bestScore = sc;
      }
      if (bestScore >= 55) {
        scored.push({
          score: bestScore,
          dbName: fileBase,
          source: 'Libretro Index',
          url: `https://raw.githubusercontent.com/libretro-thumbnails/${repo}/master/Named_Boxarts/${encodeURIComponent(fileBase)}.png`
        });
      }
    }

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, 8);
  }

  /**
   * 3. TheGamesDB Scraper (Keyless Web Fallback + Optional API v1.1)
   */
  async function queryTheGamesDbAll(game, settings = {}) {
    if (!game?.title) return [];
    const cacheKey = `${game.system}:${normalizeText(game.title)}:${settings.tgdbApiKey || 'keyless'}`;
    if (tgdbQueryCache.has(cacheKey)) return tgdbQueryCache.get(cacheKey);

    const task = (async () => {
      const platformInfo = TGDB_PLATFORM_SLUGS[game.system];
      const results = [];
      const seen = new Set();

      const pushResult = (artUrl, title, source) => {
        if (!artUrl || seen.has(artUrl)) return;
        seen.add(artUrl);
        results.push({ artUrl, title: title || game.title, source });
      };

      // Path A: Official API v1.1 if user optionally supplied an API key
      if (settings.enableTheGamesDb && settings.tgdbApiKey && settings.tgdbApiKey.trim()) {
        try {
          const params = new URLSearchParams({
            apikey: settings.tgdbApiKey.trim(),
            name: game.title,
            include: 'boxart'
          });
          if (platformInfo?.id) params.set('filter[platform]', String(platformInfo.id));

          const resp = await fetch(`https://api.thegamesdb.net/v1.1/Games/ByGameName?${params.toString()}`);
          if (resp.ok) {
            const json = await resp.json();
            const gamesList = json?.data?.games || [];
            const boxartMap = json?.include?.boxart?.data || {};
            const baseUrl = json?.include?.boxart?.base_url?.medium || json?.include?.boxart?.base_url?.original || '';

            if (baseUrl) {
              for (const g of gamesList.slice(0, 5)) {
                const arts = boxartMap[String(g.id)] || [];
                for (const a of arts) {
                  if (a.type === 'boxart' && a.filename) {
                    const side = a.side === 'back' ? 'Back' : 'Front';
                    pushResult(`${baseUrl}${a.filename}`, g.game_title || game.title, `TheGamesDB (${side})`);
                  }
                }
              }
            }
          }
        } catch (e) {
          // Fall back to keyless web lookup
        }
      }

      // Path B: Keyless Web Search Lookup on thegamesdb.net (Works with zero API key)
      if (results.length === 0) {
        const searchParams = new URLSearchParams({
          name: game.title,
          platform_id: platformInfo?.id ? String(platformInfo.id) : ''
        });
        const searchUrl = `https://thegamesdb.net/search.php?${searchParams.toString()}`;
        const html = await fetchWithCorsFallback(searchUrl);

        if (html) {
          // Extract game cover thumbnails & titles directly from TheGamesDB search results HTML
          const imgRegex = /https:\/\/cdn\.thegamesdb\.net\/images\/(?:thumb|small|medium|original)\/boxart\/(front|back)\/(\d+-\d+\.(?:jpg|png|webp))/gi;
          let match;
          while ((match = imgRegex.exec(html)) !== null) {
            const side = match[1].toLowerCase() === 'back' ? 'Back' : 'Front';
            const filePart = match[2];
            // Upgrade thumb URL to medium resolution for crisp card rendering
            const medUrl = `https://cdn.thegamesdb.net/images/medium/boxart/${match[1].toLowerCase()}/${filePart}`;
            pushResult(medUrl, game.title, `TheGamesDB (${side})`);
            if (results.length >= 6) break;
          }
        }
      }

      return results;
    })();

    tgdbQueryCache.set(cacheKey, task);
    return task;
  }

  window.RetroVaultScrapers = {
    buildRegionOrderedLibretroCandidates,
    findFuzzyRepoBoxarts,
    queryTheGamesDbAll
  };
})();
