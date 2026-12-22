/**
 * RetroVault Keyless Artwork & Metadata Scrapers (scrapers.js)
 *
 * Works out-of-the-box with zero API keys required:
 * 1. Libretro Thumbnails (Regional Boxarts + Full GitHub Repository Fuzzy Tree Index)
 * 2. Same-Origin Cloudflare Pages Function (/api/scrape) for TheGamesDB & ScreenScraper.fr
 * 3. Optional Official APIs (TheGamesDB v1.1 / ScreenScraper v2) if credentials are provided
 * 4. Wikipedia / Wikimedia Commons API (native CORS fallback for offline/static hosting)
 */
(() => {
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

  const REGION_TAG_PRIORITY = {
    USA: ['(USA)', '(USA, Europe)', '(World)', '(USA) (Rev 1)', '(USA) (Rev A)', '(USA) (Rev B)', '(Europe)', '(Japan)', '(Japan, USA)', '(Japan, Korea)'],
    Europe: ['(Europe)', '(USA, Europe)', '(World)', '(Europe) (En,Fr,De)', '(Europe) (En,Fr,De,Es,It)', '(USA)', '(Japan)'],
    Japan: ['(Japan)', '(Japan, Korea)', '(Japan, USA)', '(Japan) (Rev 1)', '(World)', '(USA, Europe)', '(USA)', '(Europe)'],
    World: ['(World)', '(USA, Europe)', '(USA)', '(Europe)', '(Japan)']
  };

  const WIKI_SYSTEM_SUFFIX = {
    NES: 'video game',
    SNES: 'video game',
    GB: 'Game Boy',
    GBC: 'Game Boy Color',
    GBA: 'Game Boy Advance',
    Genesis: 'video game'
  };

  const repoTreeCache = new Map();
  const tgdbQueryCache = new Map();
  const ssQueryCache = new Map();
  const wikiQueryCache = new Map();

  function normalizeTitleTokens(str) {
    return String(str || '')
      .toLowerCase()
      .replace(/\.[^.]+$/, '')
      .replace(/\([^)]*\)/g, ' ')
      .replace(/\[[^\]]*\]/g, ' ')
      .replace(/\bmegaman\b/g, 'mega man')
      .replace(/[_:-]+/g, ' ')
      .replace(/[^a-z0-9\s]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function scoreRegionTag(filename, preferredRegion = 'USA') {
    const order = REGION_TAG_PRIORITY[preferredRegion] || REGION_TAG_PRIORITY.USA;
    for (let i = 0; i < order.length; i++) {
      if (filename.includes(order[i])) return 100 - i * 6;
    }
    if (/\(Rev\s/i.test(filename)) return 40;
    if (/\(Beta|\(Proto|\(Demo|\(Sample/i.test(filename)) return 10;
    return 30;
  }

  function buildRegionOrderedLibretroCandidates(opts) {
    const {
      noExt = '',
      exSan = '',
      base = '',
      allBases = [],
      extraExact = [],
      directArtUrls = {},
      nk = '',
      repo = '',
      preferredRegion = 'USA',
      swapRomanArabicKeys = (k) => [k]
    } = opts || {};

    const seen = new Set();
    const candidates = [];

    const addUrl = (url, dbName, source) => {
      if (!url || seen.has(url)) return;
      seen.add(url);
      candidates.push({ url, dbName, source });
    };

    // 1. Direct verified overrides
    if (nk && directArtUrls[nk]) {
      addUrl(directArtUrls[nk], base || noExt, 'Direct');
    }
    for (const k of swapRomanArabicKeys(nk)) {
      if (directArtUrls[k]) {
        addUrl(directArtUrls[k], base || noExt, 'Direct');
      }
    }

    // 2. Exact filename match
    if (exSan && repo) {
      addUrl(
        `https://raw.githubusercontent.com/libretro-thumbnails/${repo}/master/Named_Boxarts/${encodeURIComponent(exSan)}.png`,
        noExt,
        'Libretro Exact'
      );
    }

    // 3. Explicit alias art names
    for (const aliasName of extraExact) {
      if (!aliasName || !repo) continue;
      addUrl(
        `https://raw.githubusercontent.com/libretro-thumbnails/${repo}/master/Named_Boxarts/${encodeURIComponent(aliasName)}.png`,
        aliasName,
        'Libretro Alias'
      );
    }

    // 4. Region-prioritized combinations across all title aliases
    const regionTags = REGION_TAG_PRIORITY[preferredRegion] || REGION_TAG_PRIORITY.USA;
    for (const titleBase of allBases) {
      if (!titleBase || !repo) continue;
      for (const tag of regionTags) {
        const fullName = `${titleBase} ${tag}`;
        addUrl(
          `https://raw.githubusercontent.com/libretro-thumbnails/${repo}/master/Named_Boxarts/${encodeURIComponent(fullName)}.png`,
          fullName,
          `Libretro (${preferredRegion})`
        );
      }
    }

    return candidates;
  }

  async function fetchRepoBoxartIndex(repo) {
    if (!repo) return [];
    if (repoTreeCache.has(repo)) return repoTreeCache.get(repo);

    const promise = (async () => {
      try {
        const apiUrl = `https://api.github.com/repos/libretro-thumbnails/${repo}/git/trees/master?recursive=1`;
        const resp = await fetch(apiUrl, { headers: { Accept: 'application/vnd.github.v3+json' } });
        if (!resp.ok) return [];
        const data = await resp.json();
        const tree = Array.isArray(data?.tree) ? data.tree : [];
        const entries = [];
        for (const node of tree) {
          if (node.type !== 'blob' || !node.path || !node.path.endsWith('.png')) continue;
          if (!node.path.startsWith('Named_Boxarts/') && !node.path.startsWith('Named_Titles/') && !node.path.startsWith('Named_Snaps/')) {
            continue;
          }
          const slashIdx = node.path.indexOf('/');
          const folder = node.path.slice(0, slashIdx);
          const fileWithExt = node.path.slice(slashIdx + 1);
          const dbName = fileWithExt.slice(0, -4);
          entries.push({
            folder,
            dbName,
            norm: normalizeTitleTokens(dbName),
            url: `https://raw.githubusercontent.com/libretro-thumbnails/${repo}/master/${folder}/${encodeURIComponent(dbName)}.png`
          });
        }
        return entries;
      } catch (e) {
        return [];
      }
    })();

    repoTreeCache.set(repo, promise);
    return promise;
  }

  async function findFuzzyRepoBoxarts(repo, titleBases, preferredRegion = 'USA', maxResults = 25) {
    const entries = await fetchRepoBoxartIndex(repo);
    if (!entries.length) return [];

    const targetNorms = [...new Set((titleBases || []).map(normalizeTitleTokens).filter(Boolean))];
    if (!targetNorms.length) return [];

    const scored = [];
    for (const entry of entries) {
      if (!entry.norm) continue;
      let matchScore = 0;

      for (const target of targetNorms) {
        if (entry.norm === target) {
          matchScore = Math.max(matchScore, 1000);
        } else if (entry.norm.startsWith(target + ' ') || target.startsWith(entry.norm + ' ')) {
          matchScore = Math.max(matchScore, 750 - Math.abs(entry.norm.length - target.length));
        } else {
          const tWords = target.split(' ');
          const eWords = new Set(entry.norm.split(' '));
          let hits = 0;
          for (const w of tWords) {
            if (eWords.has(w)) hits++;
          }
          if (hits === tWords.length && tWords.length >= 2) {
            matchScore = Math.max(matchScore, 600 - Math.abs(entry.norm.length - target.length));
          }
        }
      }

      if (matchScore > 0) {
        const folderBonus = entry.folder === 'Named_Boxarts' ? 200 : (entry.folder === 'Named_Titles' ? 80 : 40);
        const regBonus = scoreRegionTag(entry.dbName, preferredRegion);
        const label = entry.folder === 'Named_Boxarts'
          ? 'Libretro Boxart'
          : (entry.folder === 'Named_Titles' ? 'Libretro Title' : 'Libretro Snap');

        scored.push({
          url: entry.url,
          dbName: entry.dbName,
          source: label,
          score: matchScore + folderBonus + regBonus
        });
      }
    }

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, maxResults);
  }

  function buildSearchQueryVariants(game) {
    const rawTitle = String(game.title || '').trim();
    const cleaned = rawTitle.replace(/\s*\([^)]*\)/g, '').replace(/\s*\[[^\]]*\]/g, '').trim();
    const noSubtitle = cleaned.split(/\s*[:\-–]\s*/)[0].trim();
    const variants = [cleaned];
    if (noSubtitle && noSubtitle.length >= 4 && noSubtitle.toLowerCase() !== cleaned.toLowerCase()) {
      variants.push(noSubtitle);
    }
    return [...new Set(variants.filter(Boolean))];
  }

  async function queryWikipediaFallback(game) {
    const cacheKey = `${game.system}:${game.title}`;
    if (wikiQueryCache.has(cacheKey)) return wikiQueryCache.get(cacheKey);

    const promise = (async () => {
      const results = [];
      const seen = new Set();
      const suffix = WIKI_SYSTEM_SUFFIX[game.system] || 'video game';
      const queries = [`${game.title} ${suffix}`, game.title];

      for (const q of queries) {
        try {
          const params = new URLSearchParams({
            action: 'query',
            generator: 'search',
            gsrsearch: q,
            gsrlimit: '5',
            prop: 'pageimages',
            piprop: 'original|thumbnail',
            pithumbsize: '500',
            format: 'json',
            origin: '*'
          });
          const resp = await fetch(`https://en.wikipedia.org/w/api.php?${params.toString()}`);
          if (!resp.ok) continue;
          const data = await resp.json();
          const pages = Object.values(data?.query?.pages || {});
          for (const p of pages) {
            const imgUrl = p?.original?.source || p?.thumbnail?.source || '';
            if (!imgUrl || seen.has(imgUrl)) continue;
            if (/\.svg$/i.test(imgUrl) || /icon|logo|flag|commons-logo/i.test(imgUrl)) continue;
            seen.add(imgUrl);
            results.push({
              artUrl: imgUrl,
              title: p.title || game.title,
              source: 'Wikipedia'
            });
          }
          if (results.length >= 6) break;
        } catch (e) {}
      }
      return results;
    })();

    wikiQueryCache.set(cacheKey, promise);
    return promise;
  }

  async function queryTheGamesDbAll(game, settings = {}) {
    if (!game?.title) return [];
    const apiKey = (settings.tgdbApiKey || '').trim();
    const cacheKey = `${game.system}:${game.title}:${apiKey ? 'auth' : 'keyless'}`;
    if (tgdbQueryCache.has(cacheKey)) return tgdbQueryCache.get(cacheKey);

    const promise = (async () => {
      const out = [];
      const seen = new Set();
      const addResult = (item) => {
        if (!item?.artUrl || seen.has(item.artUrl)) return;
        seen.add(item.artUrl);
        out.push(item);
      };

      // 1. Optional official API v1.1 if user supplied a key
      if (apiKey) {
        const platformId = TGDB_PLATFORM_IDS[game.system];
        if (platformId) {
          try {
            const params = new URLSearchParams({
              apikey: apiKey,
              name: game.title,
              'filter[platform]': String(platformId),
              include: 'boxart'
            });
            const resp = await fetch(`https://api.thegamesdb.net/v1.1/Games/ByGameName?${params.toString()}`);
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
                      addResult({
                        source: `TheGamesDB (${side})`,
                        title: g.game_title || game.title,
                        artUrl: `${baseUrl}${a.filename}`
                      });
                    }
                  }
                }
              }
            }
          } catch (e) {}
        }
      }

      // 2. Keyless same-origin Cloudflare Pages Function (/api/scrape) across title variants
      if (typeof window !== 'undefined' && window.location?.protocol?.startsWith('http')) {
        const variants = buildSearchQueryVariants(game);
        for (const variantName of variants) {
          try {
            const params = new URLSearchParams({
              action: 'tgdb',
              name: variantName,
              system: game.system || ''
            });
            const resp = await fetch(`/api/scrape?${params.toString()}`);
            if (resp.ok) {
              const json = await resp.json();
              for (const item of (json?.results || [])) {
                addResult(item);
              }
            }
          } catch (e) {}
        }
      }

      // 3. Wikipedia fallback if fewer than 2 results found
      if (out.length < 2) {
        const wikiItems = await queryWikipediaFallback(game);
        for (const w of wikiItems) addResult(w);
      }

      return out;
    })();

    tgdbQueryCache.set(cacheKey, promise);
    return promise;
  }

  async function queryScreenScraperAll(game, settings = {}) {
    if (!game?.title) return [];
    const devId = (settings.ssDevId || '').trim();
    const devPass = (settings.ssDevPassword || '').trim();
    const prefRegion = settings.preferredRegion || 'USA';
    const cacheKey = `${game.system}:${game.title}:${prefRegion}:${devId ? 'auth' : 'keyless'}`;
    if (ssQueryCache.has(cacheKey)) return ssQueryCache.get(cacheKey);

    const promise = (async () => {
      const out = [];
      const seen = new Set();
      const addResult = (item) => {
        if (!item?.artUrl || seen.has(item.artUrl)) return;
        seen.add(item.artUrl);
        out.push(item);
      };

      // 1. Optional official ScreenScraper API v2 if developer credentials are provided
      if (devId && devPass) {
        const sysId = SS_SYSTEM_IDS[game.system];
        if (sysId) {
          try {
            const params = new URLSearchParams({
              devid: devId,
              devpassword: devPass,
              softname: 'RetroVault',
              output: 'json',
              systemeid: String(sysId),
              recherche: game.title
            });
            if (settings.ssUser) params.set('ssid', settings.ssUser.trim());
            if (settings.ssPassword) params.set('sspassword', settings.ssPassword.trim());

            const resp = await fetch(`https://api.screenscraper.fr/api2/jeuRecherche.php?${params.toString()}`);
            if (resp.ok) {
              const json = await resp.json();
              const jeux = json?.response?.jeux || [];
              const regOrder = prefRegion === 'Europe' ? ['eu', 'wor', 'us', 'jp']
                : (prefRegion === 'Japan' ? ['jp', 'wor', 'us', 'eu'] : ['us', 'wor', 'eu', 'jp']);

              for (const jeu of jeux.slice(0, 5)) {
                const medias = Array.isArray(jeu?.medias) ? jeu.medias : [];
                const nomObj = Array.isArray(jeu?.noms) ? jeu.noms.find((n) => regOrder.includes(n.region)) || jeu.noms[0] : null;
                const titleStr = nomObj?.text || game.title;
                const dateObj = Array.isArray(jeu?.dates) ? jeu.dates.find((d) => regOrder.includes(d.region)) || jeu.dates[0] : null;
                const yearMatch = String(dateObj?.text || '').match(/(19[789]\d|20[012]\d)/);
                const releaseYear = yearMatch ? Number(yearMatch[1]) : null;

                for (const mType of ['box-2D', 'box-3D', 'sstitle', 'ss']) {
                  for (const reg of regOrder) {
                    const hit = medias.find((m) => m.type === mType && m.region === reg && m.url);
                    if (hit) {
                      addResult({
                        artUrl: hit.url,
                        title: titleStr,
                        releaseYear,
                        source: `ScreenScraper (${mType} · ${reg.toUpperCase()})`
                      });
                    }
                  }
                }
              }
            }
          } catch (e) {}
        }
      }

      // 2. Keyless same-origin Cloudflare Pages Function (/api/scrape) across title variants
      if (typeof window !== 'undefined' && window.location?.protocol?.startsWith('http')) {
        const variants = buildSearchQueryVariants(game);
        for (const variantName of variants) {
          try {
            const params = new URLSearchParams({
              action: 'screenscraper',
              name: variantName,
              system: game.system || '',
              region: prefRegion
            });
            const resp = await fetch(`/api/scrape?${params.toString()}`);
            if (resp.ok) {
              const json = await resp.json();
              for (const item of (json?.results || [])) {
                addResult(item);
              }
            }
          } catch (e) {}
        }
      }

      return out;
    })();

    ssQueryCache.set(cacheKey, promise);
    return promise;
  }

  async function queryScreenScraper(game, settings = {}) {
    const all = await queryScreenScraperAll(game, settings);
    return all[0] || null;
  }

  window.RetroVaultScrapers = {
    buildRegionOrderedLibretroCandidates,
    findFuzzyRepoBoxarts,
    queryTheGamesDbAll,
    queryScreenScraper,
    queryScreenScraperAll
  };
})();
