/**
 * RetroVault Keyless & Hybrid Artwork/Metadata Scrapers (scrapers.js)
 *
 * Works 100% client-side on static hosting (Cloudflare Pages, GitHub Pages, local)
 * with zero backend functions, zero CORS proxies, and zero required API keys:
 *  1. Libretro Thumbnails (Regional Boxarts, Titles, Snaps & GitHub Tree Fuzzy Index)
 *  2. Wikipedia & Wikimedia Commons API (Native CORS origin=*, high-res game box art)
 *  3. Internet Archive API (Native CORS, retro game cover & manual scans)
 *  4. TheGamesDB & ScreenScraper.fr (Optional official API v1.1 / v2 when keys are provided)
 */
(() => {
  'use strict';

  const REGION_PRIORITY_MAP = {
    USA: ['(USA)', '(USA, Europe)', '(World)', '(Japan, USA)', '(Europe)', '(Japan)', '(Japan, Korea)'],
    Europe: ['(Europe)', '(USA, Europe)', '(World)', '(USA)', '(Japan)', '(Japan, Korea)'],
    Japan: ['(Japan)', '(Japan, Korea)', '(Japan, USA)', '(World)', '(USA)', '(Europe)'],
    World: ['(World)', '(USA, Europe)', '(USA)', '(Europe)', '(Japan)']
  };

  const SYSTEM_WIKI_KEYWORDS = {
    NES: ['nes', 'nintendo entertainment system', 'famicom', 'video game'],
    SNES: ['super nintendo', 'snes', 'super famicom', 'video game'],
    GB: ['game boy', 'video game'],
    GBC: ['game boy color', 'game boy', 'video game'],
    GBA: ['game boy advance', 'video game'],
    Genesis: ['sega genesis', 'mega drive', 'video game']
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

  // In-memory caches to keep scraping fast and avoid duplicate network calls
  const repoTreeCache = new Map();
  const wikiArtCache = new Map();
  const archiveArtCache = new Map();
  const tgdbQueryCache = new Map();
  const ssQueryCache = new Map();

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
   * 3. Keyless Wikipedia & Wikimedia Commons Box-Art Scraper (Native CORS origin=*)
   */
  async function queryWikipediaBoxart(game) {
    if (!game?.title) return [];
    const cacheKey = `${game.system}:${normalizeText(game.title)}`;
    if (wikiArtCache.has(cacheKey)) return wikiArtCache.get(cacheKey);

    const task = (async () => {
      const results = [];
      const seen = new Set();
      const sysHints = SYSTEM_WIKI_KEYWORDS[game.system] || ['video game'];
      const queries = [`${game.title} (${game.system} video game)`, `${game.title} video game`, game.title];

      for (const q of queries) {
        if (results.length >= 4) break;
        try {
          const params = new URLSearchParams({
            action: 'query',
            generator: 'search',
            gsrsearch: q,
            gsrlimit: '4',
            prop: 'pageimages|pageterms',
            piprop: 'thumbnail|original',
            pithumbsize: '500',
            format: 'json',
            origin: '*'
          });
          const resp = await fetch(`https://en.wikipedia.org/w/api.php?${params.toString()}`);
          if (!resp.ok) continue;
          const json = await resp.json();
          const pages = Object.values(json?.query?.pages || {});
          pages.sort((a, b) => (a.index || 99) - (b.index || 99));

          for (const page of pages) {
            const imgUrl = page?.thumbnail?.source || page?.original?.source;
            if (!imgUrl || seen.has(imgUrl)) continue;
            // Filter out generic Wikipedia icons/SVG logos
            if (/\.svg(\.png)?$/i.test(imgUrl) || /Wiki-logo|Commons-logo|Ambox|Question_book|Crystal_Clear/i.test(imgUrl)) {
              continue;
            }
            const desc = normalizeText(`${page.title || ''} ${(page.terms?.description || []).join(' ')}`);
            const isGameRelated = sysHints.some((kw) => desc.includes(kw)) || normalizeText(page.title).includes(normalizeText(game.title));
            if (!isGameRelated) continue;

            seen.add(imgUrl);
            results.push({
              artUrl: imgUrl,
              title: String(page.title || game.title).replace(/\s*\([^)]*video game[^)]*\)/i, '').trim(),
              source: 'Wikipedia Cover'
            });
          }
        } catch (e) {
          // Continue to next query variant
        }
      }
      return results;
    })();

    wikiArtCache.set(cacheKey, task);
    return task;
  }

  /**
   * 4. Keyless Internet Archive Cover Scraper (Native CORS)
   */
  async function queryInternetArchiveBoxart(game) {
    if (!game?.title) return [];
    const cacheKey = `${game.system}:${normalizeText(game.title)}`;
    if (archiveArtCache.has(cacheKey)) return archiveArtCache.get(cacheKey);

    const task = (async () => {
      const results = [];
      try {
        const cleanQ = game.title.replace(/["'()]/g, ' ').trim();
        const searchQ = `title:("${cleanQ}") AND (${game.system} OR boxart OR cover) AND mediatype:(image OR software OR texts)`;
        const params = new URLSearchParams({
          q: searchQ,
          'fl[]': 'identifier,title',
          rows: '5',
          output: 'json'
        });
        const resp = await fetch(`https://archive.org/advancedsearch.php?${params.toString()}`);
        if (!resp.ok) return [];
        const json = await resp.json();
        const docs = json?.response?.docs || [];
        for (const doc of docs) {
          if (!doc.identifier) continue;
          results.push({
            artUrl: `https://archive.org/services/img/${encodeURIComponent(doc.identifier)}`,
            title: doc.title || game.title,
            source: 'Internet Archive'
          });
        }
      } catch (e) {
        // Ignore network errors
      }
      return results;
    })();

    archiveArtCache.set(cacheKey, task);
    return task;
  }

  /**
   * 5. TheGamesDB Scraper (Optional Official API v1.1 + Keyless Wikipedia/Archive Fallback)
   */
  async function queryTheGamesDbAll(game, settings = {}) {
    if (!game?.title) return [];
    const cacheKey = `${game.system}:${normalizeText(game.title)}:${settings.tgdbApiKey || 'keyless'}`;
    if (tgdbQueryCache.has(cacheKey)) return tgdbQueryCache.get(cacheKey);

    const task = (async () => {
      const platformId = TGDB_PLATFORM_IDS[game.system];
      const results = [];
      const seen = new Set();

      const pushResult = (artUrl, title, source) => {
        if (!artUrl || seen.has(artUrl)) return;
        seen.add(artUrl);
        results.push({ artUrl, title: title || game.title, source });
      };

      // Official API v1.1 if user entered a free Public API key in Settings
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
        } catch (e) {
          // Fall through to keyless sources
        }
      }

      // Keyless CORS-native Wikipedia & Internet Archive fallback when no API key is set
      if (results.length === 0) {
        const [wikiRes, archiveRes] = await Promise.all([
          queryWikipediaBoxart(game),
          queryInternetArchiveBoxart(game)
        ]);
        for (const item of [...wikiRes, ...archiveRes]) {
          pushResult(item.artUrl, item.title, item.source);
        }
      }

      return results;
    })();

    tgdbQueryCache.set(cacheKey, task);
    return task;
  }

  /**
   * 6. ScreenScraper.fr Scraper (Official API v2 when credentials are provided + Keyless Fallback)
   */
  async function queryScreenScraperAll(game, settings = {}) {
    if (!game?.title) return [];
    const cacheKey = `${game.system}:${normalizeText(game.title)}:${settings.ssDevId || 'keyless'}`;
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

      // Official API v2 if developer credentials are provided in Settings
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
        } catch (e) {
          // Fall through to keyless fallback
        }
      }

      // Keyless fallback if no ScreenScraper dev credentials were entered
      if (results.length === 0) {
        const wikiRes = await queryWikipediaBoxart(game);
        for (const item of wikiRes) {
          pushResult(item.artUrl, item.title, item.source);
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
    queryWikipediaBoxart,
    queryInternetArchiveBoxart,
    queryTheGamesDbAll,
    queryScreenScraperAll,
    queryScreenScraper
  };
})();
