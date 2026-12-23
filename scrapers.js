/**
 * RetroVault Keyless & Hybrid Artwork/Metadata Scrapers (scrapers.js)
 *
 * Works seamlessly with your original index.html (zero HTML changes needed):
 *  1. Libretro Thumbnails (Regional Boxarts & GitHub Tree Fuzzy Index)
 *  2. TheGamesDB (via /api/scrape?action=tgdb + optional API v1.1 support)
 *  3. LaunchBox Games Database (Front Box Art ONLY, throttled & cached via /api/scrape?action=launchbox)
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

  const ROMHACK_OR_UNOFFICIAL_RE =
    /\b(?:hack|romhack|rom\s*hack|fangame|fan\s*game|fan\s*made|homebrew|bootleg|pirate|unlicensed|unl|proto|prototype|beta|demo|sample|kiosk|translation|translated|redux|kaizo|randomizer)\b/i;

  const TITLE_STOP_WORDS = new Set(['the', 'a', 'an', 'of', 'and', 'in', 'to']);

  // In-memory caches to keep scraping fast and prevent LaunchBox rate limits
  const repoTreeCache = new Map();
  const tgdbQueryCache = new Map();
  const launchboxQueryCache = new Map();

  // Sequential queue with cooldown for LaunchBox so we never trigger 429 rate limits
  let lbQueueTail = Promise.resolve();
  let lastLbRequestTs = 0;
  const LB_MIN_INTERVAL_MS = 1200;

  function scheduleLaunchBoxTask(fn) {
    const run = lbQueueTail.then(async () => {
      const wait = Math.max(0, LB_MIN_INTERVAL_MS - (Date.now() - lastLbRequestTs));
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      lastLbRequestTs = Date.now();
      return fn();
    });
    lbQueueTail = run.catch(() => {});
    return run;
  }

  function normalizeText(str) {
    return String(str || '')
      .toLowerCase()
      .replace(/&amp;/g, 'and')
      .replace(/\bmegaman\b/g, 'mega man')
      .replace(/\s*\([^)]*\)/g, ' ')
      .replace(/\s*\[[^\]]*\]/g, ' ')
      .replace(/\.png$/i, '')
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

  function tokenize(str) {
    return normalizeText(str).split(' ').filter(Boolean);
  }

  function extractNumericTokens(tokens) {
    return tokens.filter((t) => /^\d+$/.test(t));
  }

  /**
   * Universal near-exact title verification across all games & series:
   * - Rejects ROM hacks, fan games, homebrew, bootlegs, prototypes, demos, and translations
   * - Enforces exact parity on numeric/Roman-numeral sequel identifiers across any franchise
   * - Requires high bidirectional token overlap so sequels, prequels, and spin-offs never cross-match
   */
  function isNearExactTitleMatch(queryTitle, candidateTitle) {
    const rawCand = String(candidateTitle || '');
    if (ROMHACK_OR_UNOFFICIAL_RE.test(rawCand)) return false;

    const qNorm = normalizeText(queryTitle);
    const cNorm = normalizeText(rawCand);
    if (!qNorm || !cNorm) return false;
    if (qNorm === cNorm) return true;

    const qToks = tokenize(qNorm);
    const cToks = tokenize(cNorm);
    if (!qToks.length || !cToks.length) return false;

    const qNums = extractNumericTokens(qToks);
    const cNums = extractNumericTokens(cToks);
    if (qNums.join(',') !== cNums.join(',')) return false;

    const qCore = qToks.filter((t) => !TITLE_STOP_WORDS.has(t));
    const cCore = cToks.filter((t) => !TITLE_STOP_WORDS.has(t));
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

  function computeSimilarityScore(queryTitle, candidateTitle, preferredRegion = 'USA') {
    if (!isNearExactTitleMatch(queryTitle, candidateTitle)) return 0;

    const qNorm = normalizeText(queryTitle);
    const cNorm = normalizeText(candidateTitle);
    let score = qNorm === cNorm ? 100 : 88;

    const tags = REGION_PRIORITY_MAP[preferredRegion] || REGION_PRIORITY_MAP.USA;
    for (let i = 0; i < tags.length; i++) {
      if (String(candidateTitle).includes(tags[i])) {
        score += (tags.length - i) * 5;
        break;
      }
    }

    return score;
  }

  function proxyImageUrlIfNeeded(rawUrl) {
    if (!rawUrl) return '';
    if (rawUrl.includes('launchbox-app.com')) {
      return `/api/scrape?action=proxy_image&url=${encodeURIComponent(rawUrl)}`;
    }
    return rawUrl;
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
   * 2. Fuzzy index lookup against Libretro's GitHub repository file tree (Near-Exact Only)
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
      if (bestScore >= 85) {
        scored.push({
          score: bestScore,
          dbName: fileBase,
          source: 'Libretro Index',
          url: `https://raw.githubusercontent.com/libretro-thumbnails/${repo}/master/Named_Boxarts/${encodeURIComponent(fileBase)}.png`
        });
      }
    }

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, 12);
  }

  /**
   * 3. LaunchBox Games Database (Front Box Art ONLY, Rate-Limit Safe via /api/scrape)
   */
  async function queryLaunchBoxFrontBox(game, settings = {}) {
    if (!game?.title) return [];
    const region = settings.preferredRegion || 'USA';
    const cacheKey = `${game.system}:${normalizeText(game.title)}:${region}`;
    if (launchboxQueryCache.has(cacheKey)) return launchboxQueryCache.get(cacheKey);

    const task = scheduleLaunchBoxTask(async () => {
      try {
        const params = new URLSearchParams({
          action: 'launchbox',
          name: game.title,
          platform: game.system || '',
          region
        });
        const resp = await fetch(`/api/scrape?${params.toString()}`);
        if (!resp.ok) return [];
        const json = await resp.json();
        return (json.results || [])
          .filter((item) => !item.title || isNearExactTitleMatch(game.title, item.title))
          .map((item) => ({
            artUrl: proxyImageUrlIfNeeded(item.artUrl),
            title: item.title || game.title,
            source: item.source || 'LaunchBox (Front)'
          }));
      } catch (e) {
        return [];
      }
    });

    launchboxQueryCache.set(cacheKey, task);
    return task;
  }

  /**
   * 4. Combined TheGamesDB + LaunchBox (Front Box Art) Lookup
   *    Called automatically by your existing index.html without any HTML changes!
   */
  async function queryTheGamesDbAll(game, settings = {}) {
    if (!game?.title) return [];
    const cacheKey = `${game.system}:${normalizeText(game.title)}:${settings.tgdbApiKey || 'keyless'}:${settings.preferredRegion || 'USA'}`;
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

      const tgdbPromise = (async () => {
        const tgdbItems = [];
        // Optional official API v1.1 if user provided a key
        if (settings.tgdbApiKey && settings.tgdbApiKey.trim()) {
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
                for (const g of gamesList.slice(0, 8)) {
                  const candidateName = g.game_title || '';
                  if (!isNearExactTitleMatch(game.title, candidateName)) continue;

                  const arts = boxartMap[String(g.id)] || [];
                  for (const a of arts) {
                    if (a.type === 'boxart' && a.filename) {
                      const side = a.side === 'back' ? 'Back' : 'Front';
                      tgdbItems.push({
                        artUrl: `${baseUrl}${a.filename}`,
                        title: candidateName || game.title,
                        source: `TheGamesDB (${side})`
                      });
                    }
                  }
                }
              }
            }
          } catch (e) {
            // Fall through to /api/scrape keyless lookup
          }
        }

        // Keyless server-side lookup via Cloudflare Pages Function (/api/scrape?action=tgdb)
        if (tgdbItems.length === 0) {
          try {
            const params = new URLSearchParams({
              action: 'tgdb',
              name: game.title,
              platform: game.system || ''
            });
            const resp = await fetch(`/api/scrape?${params.toString()}`);
            if (resp.ok) {
              const json = await resp.json();
              for (const item of json.results || []) {
                if (item.title && !isNearExactTitleMatch(game.title, item.title)) continue;
                tgdbItems.push({
                  artUrl: item.artUrl,
                  title: item.title || game.title,
                  source: item.source || 'TheGamesDB'
                });
              }
            }
          } catch (e) {
            // Ignore network errors
          }
        }
        return tgdbItems;
      })();

      const lbPromise = queryLaunchBoxFrontBox(game, settings);

      const [tgdbItems, lbItems] = await Promise.all([tgdbPromise, lbPromise]);

      for (const item of tgdbItems) {
        if (item.source.includes('Front')) pushResult(item.artUrl, item.title, item.source);
      }
      for (const item of lbItems) {
        pushResult(item.artUrl, item.title, item.source);
      }
      for (const item of tgdbItems) {
        if (!item.source.includes('Front')) pushResult(item.artUrl, item.title, item.source);
      }

      return results;
    })();

    tgdbQueryCache.set(cacheKey, task);
    return task;
  }

  window.RetroVaultScrapers = {
    buildRegionOrderedLibretroCandidates,
    findFuzzyRepoBoxarts,
    queryTheGamesDbAll,
    queryLaunchBoxFrontBox
  };
})();
