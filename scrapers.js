/**
 * RetroVault Keyless & Hybrid Artwork/Metadata Scrapers (scrapers.js)
 *
 * Connects directly to your Cloudflare Pages Function (/api/scrape) for
 * keyless TheGamesDB & ScreenScraper queries + hotlink-safe image proxying,
 * while also supporting Libretro Thumbnails, Wikipedia/Wikimedia Commons,
 * and optional user-provided API keys.
 */
(() => {
  'use strict';

  const REGION_PRIORITY_MAP = {
    USA: ['(USA)', '(USA, Europe)', '(World)', '(Japan, USA)', '(Europe)', '(Japan)', '(Japan, Korea)'],
    Europe: ['(Europe)', '(USA, Europe)', '(World)', '(USA)', '(Japan)', '(Japan, Korea)'],
    Japan: ['(Japan)', '(Japan, Korea)', '(Japan, USA)', '(World)', '(USA)', '(Europe)'],
    World: ['(World)', '(USA, Europe)', '(USA)', '(Europe)', '(Japan)']
  };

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

  const WIKI_SYSTEM_HINTS = {
    NES: 'NES video game',
    SNES: 'Super Nintendo video game',
    GB: 'Game Boy video game',
    GBC: 'Game Boy Color video game',
    GBA: 'Game Boy Advance video game',
    Genesis: 'Sega Genesis video game'
  };

  const repoTreeCache = new Map();
  const tgdbQueryCache = new Map();
  const ssQueryCache = new Map();
  const wikiQueryCache = new Map();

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

  function canUseSameOriginPagesApi() {
    return typeof window !== 'undefined' && /^https?:$/i.test(window.location.protocol);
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
    return scored.slice(0, 8);
  }

  /**
   * 3. Wikipedia / Wikimedia Commons CORS-Native Cover Fallback
   */
  async function queryWikipediaCoverAll(game) {
    if (!game?.title) return [];
    const cacheKey = `${game.system}:${normalizeText(game.title)}`;
    if (wikiQueryCache.has(cacheKey)) return wikiQueryCache.get(cacheKey);

    const task = (async () => {
      try {
        const hint = WIKI_SYSTEM_HINTS[game.system] || 'video game';
        const q = `${game.title} ${hint}`;
        const url = `https://en.wikipedia.org/w/api.php?action=query&format=json&origin=*&generator=search&gsrsearch=${encodeURIComponent(q)}&gsrlimit=3&prop=pageimages&piprop=thumbnail&pithumbsize=500`;
        const resp = await fetch(url);
        if (!resp.ok) return [];
        const data = await resp.json();
        const pages = Object.values(data?.query?.pages || {});
        const out = [];
        for (const p of pages) {
          if (p?.thumbnail?.source && !/logo|icon|symbol|flag/i.test(p.thumbnail.source)) {
            out.push({
              artUrl: p.thumbnail.source,
              title: p.title || game.title,
              source: 'Wikipedia'
            });
          }
        }
        return out;
      } catch (e) {
        return [];
      }
    })();

    wikiQueryCache.set(cacheKey, task);
    return task;
  }

  /**
   * 4. TheGamesDB Scraper (Official API v1.1 if key provided, otherwise /api/scrape)
   */
  async function queryTheGamesDbAll(game, settings = {}) {
    if (!game?.title) return [];
    const cacheKey = `${game.system}:${normalizeText(game.title)}:${settings.tgdbApiKey || 'pages-api'}`;
    if (tgdbQueryCache.has(cacheKey)) return tgdbQueryCache.get(cacheKey);

    const task = (async () => {
      const results = [];
      const seen = new Set();
      const platformId = TGDB_PLATFORM_IDS[game.system];

      const pushResult = (artUrl, title, source) => {
        if (!artUrl || seen.has(artUrl)) return;
        seen.add(artUrl);
        results.push({ artUrl, title: title || game.title, source });
      };

      // Path A: Official API v1.1 if user optionally supplied an API key
      if (settings.tgdbApiKey && settings.tgdbApiKey.trim()) {
        try {
          const params = new URLSearchParams({
            apikey: settings.tgdbApiKey.trim(),
            name: game.title,
            include: 'boxart'
          });
          if (platformId) params.set('filter[platform]', String(platformId));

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
        } catch (e) {}
      }

      // Path B: Keyless Cloudflare Pages Function (/api/scrape?action=tgdb)
      if (results.length === 0 && canUseSameOriginPagesApi()) {
        try {
          const params = new URLSearchParams({
            action: 'tgdb',
            name: game.title,
            system: game.system || ''
          });
          const resp = await fetch(`/api/scrape?${params.toString()}`);
          const contentType = resp.headers.get('content-type') || '';
          if (resp.ok && contentType.includes('application/json')) {
            const data = await resp.json();
            for (const item of (data.results || [])) {
              pushResult(item.artUrl, item.title || game.title, item.source || 'TheGamesDB');
            }
          }
        } catch (e) {}
      }

      return results;
    })();

    tgdbQueryCache.set(cacheKey, task);
    return task;
  }

  /**
   * 5. ScreenScraper.fr Scraper (Official API v2 if credentials provided, otherwise /api/scrape + Wiki fallback)
   */
  async function queryScreenScraperAll(game, settings = {}) {
    if (!game?.title) return [];
    const cacheKey = `${game.system}:${normalizeText(game.title)}:${settings.ssDevId || 'pages-api'}`;
    if (ssQueryCache.has(cacheKey)) return ssQueryCache.get(cacheKey);

    const task = (async () => {
      const results = [];
      const seen = new Set();
      const sysId = SS_SYSTEM_IDS[game.system] || '';

      const pushResult = (artUrl, title, source, releaseYear = null) => {
        if (!artUrl || seen.has(artUrl)) return;
        seen.add(artUrl);
        results.push({
          artUrl,
          title: title || game.title,
          source,
          releaseYear
        });
      };

      // Path A: Official API v2 if user optionally supplied developer credentials
      if (settings.ssDevId?.trim() && settings.ssDevPassword?.trim()) {
        try {
          const params = new URLSearchParams({
            devid: settings.ssDevId.trim(),
            devpassword: settings.ssDevPassword.trim(),
            softname: 'RetroVault',
            output: 'json',
            recherche: game.title
          });
          if (sysId) params.set('systemeid', String(sysId));
          if (settings.ssUser?.trim()) params.set('ssid', settings.ssUser.trim());
          if (settings.ssPassword?.trim()) params.set('sspassword', settings.ssPassword.trim());

          const resp = await fetch(`https://api.screenscraper.fr/api2/jeuRecherche.php?${params.toString()}`);
          if (resp.ok) {
            const json = await resp.json();
            const jeux = json?.response?.jeux || [];
            const regionCodeMap = { USA: 'us', Europe: 'eu', Japan: 'jp', World: 'wor' };
            const prefCode = regionCodeMap[settings.preferredRegion] || 'us';

            for (const jeu of jeux.slice(0, 4)) {
              const noms = jeu.noms || [];
              const matchedNom = noms.find((n) => n.region === prefCode) || noms.find((n) => n.region === 'us') || noms[0];
              const cleanName = matchedNom?.text || game.title;

              const dates = jeu.dates || [];
              const matchedDate = dates.find((d) => d.region === prefCode) || dates[0];
              const yearMatch = String(matchedDate?.text || '').match(/\b(19[789]\d|20[012]\d)\b/);
              const releaseYear = yearMatch ? Number(yearMatch[1]) : null;

              const medias = jeu.medias || [];
              const box2d = medias.filter((m) => m.type === 'box-2D');
              const orderedBox = [
                ...box2d.filter((m) => m.region === prefCode),
                ...box2d.filter((m) => m.region !== prefCode)
              ];

              for (const m of orderedBox.slice(0, 3)) {
                if (m.url) {
                  pushResult(m.url, cleanName, `ScreenScraper (${(m.region || 'BOX').toUpperCase()})`, releaseYear);
                }
              }
            }
          }
        } catch (e) {}
      }

      // Path B: Keyless Cloudflare Pages Function (/api/scrape?action=screenscraper)
      if (results.length === 0 && canUseSameOriginPagesApi()) {
        try {
          const params = new URLSearchParams({
            action: 'screenscraper',
            name: game.title,
            system: game.system || '',
            region: settings.preferredRegion || 'USA'
          });
          const resp = await fetch(`/api/scrape?${params.toString()}`);
          const contentType = resp.headers.get('content-type') || '';
          if (resp.ok && contentType.includes('application/json')) {
            const data = await resp.json();
            for (const item of (data.results || [])) {
              pushResult(item.artUrl, item.title || game.title, item.source || 'ScreenScraper', item.releaseYear || null);
            }
          }
        } catch (e) {}
      }

      // Path C: Wikipedia CORS-native fallback if /api/scrape is unavailable or returns empty
      if (results.length === 0) {
        const wikiItems = await queryWikipediaCoverAll(game);
        for (const w of wikiItems) {
          pushResult(w.artUrl, w.title, w.source);
        }
      }

      return results;
    })();

    ssQueryCache.set(cacheKey, task);
    return task;
  }

  async function queryScreenScraper(game, settings = {}) {
    const list = await queryScreenScraperAll(game, settings);
    return list[0] || null;
  }

  window.RetroVaultScrapers = {
    buildRegionOrderedLibretroCandidates,
    findFuzzyRepoBoxarts,
    queryTheGamesDbAll,
    queryScreenScraperAll,
    queryScreenScraper,
    queryWikipediaCoverAll
  };
})();
