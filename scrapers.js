/**
 * RetroVault Keyless & Hybrid Artwork Scrapers (scrapers.js)
 *
 * Provides zero-configuration scraping for:
 *  1. Libretro Thumbnails (Regional Boxarts, Titles, Snaps & GitHub Tree Fuzzy Index)
 *  2. TheGamesDB (via same-origin /api/scrape Cloudflare Function + optional API v1.1)
 *  3. LaunchBox Games Database (Front Box Art ONLY via /api/scrape with rate-limit queue)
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

  // In-memory caches to keep scraping fast and prevent duplicate network calls
  const repoTreeCache = new Map();
  const tgdbQueryCache = new Map();
  const launchBoxQueryCache = new Map();

  // Sequential rate-limiter queue for LaunchBox so we never trigger 429 rate limits
  let launchBoxQueueTail = Promise.resolve();
  let lastLaunchBoxCallAt = 0;
  const LAUNCHBOX_MIN_INTERVAL_MS = 1100;

  function scheduleLaunchBoxTask(fn) {
    const run = async () => {
      const waitMs = Math.max(0, LAUNCHBOX_MIN_INTERVAL_MS - (Date.now() - lastLaunchBoxCallAt));
      if (waitMs > 0) {
        await new Promise((r) => setTimeout(r, waitMs));
      }
      lastLaunchBoxCallAt = Date.now();
      return fn();
    };
    const next = launchBoxQueueTail.then(run, run);
    launchBoxQueueTail = next.catch(() => {});
    return next;
  }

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

    const tags = REGION_PRIORITY_MAP[preferredRegion] || REGION_PRIORITY_MAP.USA;
    for (let i = 0; i < tags.length; i++) {
      if (String(candidateTitle).includes(tags[i])) {
        score += (tags.length - i) * 5;
        break;
      }
    }

    if (/\((Beta|Proto|Demo|Sample|Promo|Unl)\b/i.test(candidateTitle)) {
      score -= 35;
    }

    return score;
  }

  function canUseCloudflareApi() {
    try {
      return window.location.protocol === 'http:' || window.location.protocol === 'https:';
    } catch (e) {
      return false;
    }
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

    for (const k of swapRomanArabicKeys(nk)) {
      if (directArtUrls[k]) {
        addCandidate(directArtUrls[k], base || noExt, 'Curated');
      }
    }

    if (exSan && exSan !== base) {
      addCandidate(
        `https://raw.githubusercontent.com/libretro-thumbnails/${repo}/master/Named_Boxarts/${encodeURIComponent(exSan)}.png`,
        noExt,
        'Libretro Exact'
      );
    }

    for (const aliasName of extraExact) {
      addCandidate(
        `https://raw.githubusercontent.com/libretro-thumbnails/${repo}/master/Named_Boxarts/${encodeURIComponent(aliasName)}.png`,
        aliasName,
        'Libretro Alias'
      );
    }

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
        return (data.tree || [])
          .filter((item) => item.type === 'blob' && item.path.startsWith('Named_Boxarts/') && item.path.endsWith('.png'))
          .map((item) => item.path.slice('Named_Boxarts/'.length, -4));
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
    return scored.slice(0, 25);
  }

  /**
   * 3. TheGamesDB Scraper (Cloudflare /api/scrape Keyless + Optional API v1.1)
   */
  async function queryTheGamesDbAll(game, settings = {}) {
    if (!game?.title) return [];
    const titlesToTry = [...new Set([game.title, ...(game.candidateTitles || [])].filter(Boolean))].slice(0, 2);
    const cacheKey = `${game.system}:${normalizeText(titlesToTry.join('|'))}:${settings.tgdbApiKey || 'keyless'}`;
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
              for (const g of gamesList.slice(0, 6)) {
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
          // Fall back to /api/scrape
        }
      }

      // Path B: Same-Origin Cloudflare Pages Function (/api/scrape?action=tgdb)
      if (results.length === 0 && canUseCloudflareApi()) {
        for (const queryName of titlesToTry) {
          try {
            const params = new URLSearchParams({
              action: 'tgdb',
              name: queryName,
              platform: game.system || ''
            });
            const resp = await fetch(`/api/scrape?${params.toString()}`);
            if (resp.ok && (resp.headers.get('Content-Type') || '').includes('application/json')) {
              const data = await resp.json();
              for (const item of (data.results || [])) {
                pushResult(item.artUrl, item.title || queryName, item.source || 'TheGamesDB');
              }
            }
          } catch (e) {
            // Ignore and continue
          }
          if (results.length >= 12) break;
        }
      }

      return results;
    })();

    tgdbQueryCache.set(cacheKey, task);
    return task;
  }

  /**
   * 4. LaunchBox Games Database Scraper (Front Box Art ONLY, Rate-Limit Safe)
   */
  async function queryLaunchBoxFrontBox(game, settings = {}) {
    if (!game?.title || !canUseCloudflareApi()) return [];
    const region = settings.preferredRegion || 'USA';
    const cacheKey = `${game.system}:${normalizeText(game.title)}:${region}`;
    if (launchBoxQueryCache.has(cacheKey)) return launchBoxQueryCache.get(cacheKey);

    const task = scheduleLaunchBoxTask(async () => {
      try {
        const params = new URLSearchParams({
          action: 'launchbox',
          name: game.title,
          platform: game.system || '',
          region
        });
        const resp = await fetch(`/api/scrape?${params.toString()}`);
        if (!resp.ok || !(resp.headers.get('Content-Type') || '').includes('application/json')) {
          return [];
        }
        const data = await resp.json();
        return Array.isArray(data.results) ? data.results : [];
      } catch (e) {
        return [];
      }
    });

    launchBoxQueryCache.set(cacheKey, task);
    return task;
  }

  window.RetroVaultScrapers = {
    buildRegionOrderedLibretroCandidates,
    findFuzzyRepoBoxarts,
    queryTheGamesDbAll,
    queryLaunchBoxFrontBox
  };
})();
