/**
 * RetroVault Systems Registry (systems.js)
 *
 * Centralizes all EmulatorJS-supported consoles, file extensions, core mappings,
 * Libretro repository names, TheGamesDB / LaunchBox platform identifiers,
 * default release years, and cover-art aspect-ratio CSS rules.
 */
(() => {
  'use strict';

  const SYSTEMS_BY_EXT = {
    // Nintendo
    nes: { label: 'NES', core: 'nes', prefix: 'fceumm', ratioClass: 'ratio-nes', repo: 'Nintendo_-_Nintendo_Entertainment_System' },
    fds: { label: 'FDS', core: 'fds', prefix: 'nestopia', ratioClass: 'ratio-nes', repo: 'Nintendo_-_Family_Computer_Disk_System' },
    unf: { label: 'NES', core: 'nes', prefix: 'fceumm', ratioClass: 'ratio-nes', repo: 'Nintendo_-_Nintendo_Entertainment_System' },
    unif: { label: 'NES', core: 'nes', prefix: 'fceumm', ratioClass: 'ratio-nes', repo: 'Nintendo_-_Nintendo_Entertainment_System' },
    sfc: { label: 'SNES', core: 'snes', prefix: 'snes9x', ratioClass: 'ratio-snes', repo: 'Nintendo_-_Super_Nintendo_Entertainment_System' },
    smc: { label: 'SNES', core: 'snes', prefix: 'snes9x', ratioClass: 'ratio-snes', repo: 'Nintendo_-_Super_Nintendo_Entertainment_System' },
    fig: { label: 'SNES', core: 'snes', prefix: 'snes9x', ratioClass: 'ratio-snes', repo: 'Nintendo_-_Super_Nintendo_Entertainment_System' },
    swc: { label: 'SNES', core: 'snes', prefix: 'snes9x', ratioClass: 'ratio-snes', repo: 'Nintendo_-_Super_Nintendo_Entertainment_System' },
    z64: { label: 'N64', core: 'n64', prefix: 'mupen64plus_next', ratioClass: 'ratio-n64', repo: 'Nintendo_-_Nintendo_64' },
    n64: { label: 'N64', core: 'n64', prefix: 'mupen64plus_next', ratioClass: 'ratio-n64', repo: 'Nintendo_-_Nintendo_64' },
    v64: { label: 'N64', core: 'n64', prefix: 'mupen64plus_next', ratioClass: 'ratio-n64', repo: 'Nintendo_-_Nintendo_64' },
    ndd: { label: 'N64DD', core: 'n64', prefix: 'mupen64plus_next', ratioClass: 'ratio-n64', repo: 'Nintendo_-_Nintendo_64DD' },
    gb: { label: 'GB', core: 'gb', prefix: 'gambatte', ratioClass: 'ratio-gb', repo: 'Nintendo_-_Game_Boy' },
    gbc: { label: 'GBC', core: 'gbc', prefix: 'gambatte', ratioClass: 'ratio-gb', repo: 'Nintendo_-_Game_Boy_Color' },
    gba: { label: 'GBA', core: 'gba', prefix: 'mgba', ratioClass: 'ratio-gb', repo: 'Nintendo_-_Game_Boy_Advance' },
    nds: { label: 'NDS', core: 'nds', prefix: 'melonds', ratioClass: 'ratio-nds', repo: 'Nintendo_-_Nintendo_DS' },
    vb: { label: 'Virtual Boy', core: 'vb', prefix: 'beetle_vb', ratioClass: 'ratio-vb', repo: 'Nintendo_-_Virtual_Boy' },
    vboy: { label: 'Virtual Boy', core: 'vb', prefix: 'beetle_vb', ratioClass: 'ratio-vb', repo: 'Nintendo_-_Virtual_Boy' },

    // Sega
    sms: { label: 'Master System', core: 'segaMS', prefix: 'genesis_plus_gx', ratioClass: 'ratio-sms', repo: 'Sega_-_Master_System_-_Mark_III' },
    gg: { label: 'Game Gear', core: 'segaGG', prefix: 'genesis_plus_gx', ratioClass: 'ratio-gg', repo: 'Sega_-_Game_Gear' },
    sg: { label: 'SG-1000', core: 'segaSG', prefix: 'genesis_plus_gx', ratioClass: 'ratio-sms', repo: 'Sega_-_SG-1000' },
    md: { label: 'Genesis', core: 'segaMD', prefix: 'genesis_plus_gx', ratioClass: 'ratio-genesis', repo: 'Sega_-_Mega_Drive_-_Genesis' },
    gen: { label: 'Genesis', core: 'segaMD', prefix: 'genesis_plus_gx', ratioClass: 'ratio-genesis', repo: 'Sega_-_Mega_Drive_-_Genesis' },
    smd: { label: 'Genesis', core: 'segaMD', prefix: 'genesis_plus_gx', ratioClass: 'ratio-genesis', repo: 'Sega_-_Mega_Drive_-_Genesis' },
    bin: { label: 'Genesis', core: 'segaMD', prefix: 'genesis_plus_gx', ratioClass: 'ratio-genesis', repo: 'Sega_-_Mega_Drive_-_Genesis' },
    '32x': { label: 'Sega 32X', core: 'sega32x', prefix: 'picodrive', ratioClass: 'ratio-genesis', repo: 'Sega_-_32X' },
    cdi: { label: 'Sega CD', core: 'segaCD', prefix: 'genesis_plus_gx', ratioClass: 'ratio-cd', repo: 'Sega_-_Mega-CD_-_Sega_CD' },
    chd: { label: 'PlayStation', core: 'psx', prefix: 'pcsx_rearmed', ratioClass: 'ratio-cd', repo: 'Sony_-_PlayStation' },
    cue: { label: 'PlayStation', core: 'psx', prefix: 'pcsx_rearmed', ratioClass: 'ratio-cd', repo: 'Sony_-_PlayStation' },
    iso: { label: 'PSP', core: 'psp', prefix: 'ppsspp', ratioClass: 'ratio-psp', repo: 'Sony_-_PlayStation_Portable' },
    cso: { label: 'PSP', core: 'psp', prefix: 'ppsspp', ratioClass: 'ratio-psp', repo: 'Sony_-_PlayStation_Portable' },
    pbp: { label: 'PlayStation', core: 'psx', prefix: 'pcsx_rearmed', ratioClass: 'ratio-cd', repo: 'Sony_-_PlayStation' },
    sat: { label: 'Saturn', core: 'segaSaturn', prefix: 'yabause', ratioClass: 'ratio-saturn', repo: 'Sega_-_Saturn' },

    // NEC / PC Engine
    pce: { label: 'TurboGrafx-16', core: 'pce', prefix: 'mednafen_pce', ratioClass: 'ratio-cd', repo: 'NEC_-_PC_Engine_-_TurboGrafx_16' },
    sgx: { label: 'SuperGrafx', core: 'pce', prefix: 'mednafen_pce', ratioClass: 'ratio-cd', repo: 'NEC_-_PC_Engine_SuperGrafx' },

    // Atari
    a26: { label: 'Atari 2600', core: 'atari2600', prefix: 'stella2014', ratioClass: 'ratio-atari', repo: 'Atari_-_2600' },
    a52: { label: 'Atari 5200', core: 'atari5200', prefix: 'a5200', ratioClass: 'ratio-atari', repo: 'Atari_-_5200' },
    a78: { label: 'Atari 7800', core: 'atari7800', prefix: 'prosystem', ratioClass: 'ratio-atari', repo: 'Atari_-_7800' },
    lnx: { label: 'Atari Lynx', core: 'lynx', prefix: 'handy', ratioClass: 'ratio-lynx', repo: 'Atari_-_Lynx' },
    j64: { label: 'Atari Jaguar', core: 'jaguar', prefix: 'virtualjaguar', ratioClass: 'ratio-jaguar', repo: 'Atari_-_Jaguar' },
    jag: { label: 'Atari Jaguar', core: 'jaguar', prefix: 'virtualjaguar', ratioClass: 'ratio-jaguar', repo: 'Atari_-_Jaguar' },

    // SNK / Bandai / Other Consoles & Handhelds
    ngp: { label: 'Neo Geo Pocket', core: 'ngp', prefix: 'mednafen_ngp', ratioClass: 'ratio-ngp', repo: 'SNK_-_Neo_Geo_Pocket' },
    ngc: { label: 'Neo Geo Pocket Color', core: 'ngc', prefix: 'mednafen_ngp', ratioClass: 'ratio-ngp', repo: 'SNK_-_Neo_Geo_Pocket_Color' },
    ws: { label: 'WonderSwan', core: 'ws', prefix: 'mednafen_wswan', ratioClass: 'ratio-ws', repo: 'Bandai_-_WonderSwan' },
    wsc: { label: 'WonderSwan Color', core: 'wsc', prefix: 'mednafen_wswan', ratioClass: 'ratio-ws', repo: 'Bandai_-_WonderSwan_Color' },
    col: { label: 'ColecoVision', core: 'coleco', prefix: 'gearcoleco', ratioClass: 'ratio-atari', repo: 'Coleco_-_ColecoVision' },
    cv: { label: 'ColecoVision', core: 'coleco', prefix: 'gearcoleco', ratioClass: 'ratio-atari', repo: 'Coleco_-_ColecoVision' },
    int: { label: 'Intellivision', core: 'intellivision', prefix: 'freeintv', ratioClass: 'ratio-atari', repo: 'Mattel_-_Intellivision' },
    vec: { label: 'Vectrex', core: 'vectrex', prefix: 'vecx', ratioClass: 'ratio-atari', repo: 'GCE_-_Vectrex' },
    '3do': { label: '3DO', core: '3do', prefix: 'opera', ratioClass: 'ratio-saturn', repo: 'The_3DO_Company_-_3DO' },

    // Home Computers & Arcade
    d64: { label: 'Commodore 64', core: 'vice_x64', prefix: 'vice_x64', ratioClass: 'ratio-cd', repo: 'Commodore_-_64' },
    t64: { label: 'Commodore 64', core: 'vice_x64', prefix: 'vice_x64', ratioClass: 'ratio-cd', repo: 'Commodore_-_64' },
    prg: { label: 'Commodore 64', core: 'vice_x64', prefix: 'vice_x64', ratioClass: 'ratio-cd', repo: 'Commodore_-_64' },
    crt: { label: 'Commodore 64', core: 'vice_x64', prefix: 'vice_x64', ratioClass: 'ratio-cd', repo: 'Commodore_-_64' },
    adf: { label: 'Amiga', core: 'amiga', prefix: 'puae', ratioClass: 'ratio-cd', repo: 'Commodore_-_Amiga' },
    mx1: { label: 'MSX', core: 'msx', prefix: 'bluemsx', ratioClass: 'ratio-cd', repo: 'Microsoft_-_MSX' },
    mx2: { label: 'MSX2', core: 'msx', prefix: 'bluemsx', ratioClass: 'ratio-cd', repo: 'Microsoft_-_MSX2' },
    cpc: { label: 'Amstrad CPC', core: 'cpc', prefix: 'cap32', ratioClass: 'ratio-cd', repo: 'Amstrad_-_CPC' },
    tzx: { label: 'ZX Spectrum', core: 'zxspectrum', prefix: 'fuse', ratioClass: 'ratio-cd', repo: 'Sinclair_-_ZX_Spectrum' },
    tap: { label: 'ZX Spectrum', core: 'zxspectrum', prefix: 'fuse', ratioClass: 'ratio-cd', repo: 'Sinclair_-_ZX_Spectrum' },
    z80: { label: 'ZX Spectrum', core: 'zxspectrum', prefix: 'fuse', ratioClass: 'ratio-cd', repo: 'Sinclair_-_ZX_Spectrum' },
    dos: { label: 'DOS', core: 'dos', prefix: 'dosbox_pure', ratioClass: 'ratio-cd', repo: 'DOS' },
    fba: { label: 'Arcade', core: 'arcade', prefix: 'fbneo', ratioClass: 'ratio-arcade', repo: 'FBNeo_-_Arcade_Games' },
    mame: { label: 'Arcade', core: 'mame2003_plus', prefix: 'mame2003_plus', ratioClass: 'ratio-arcade', repo: 'MAME' }
  };

  const CORE_PREFIX_MAP = {
    nes: 'fceumm',
    fds: 'nestopia',
    snes: 'snes9x',
    n64: 'mupen64plus_next',
    gb: 'gambatte',
    gbc: 'gambatte',
    gba: 'mgba',
    nds: 'melonds',
    vb: 'beetle_vb',
    segaMS: 'genesis_plus_gx',
    segaGG: 'genesis_plus_gx',
    segaSG: 'genesis_plus_gx',
    segaMD: 'genesis_plus_gx',
    sega32x: 'picodrive',
    segaCD: 'genesis_plus_gx',
    segaSaturn: 'yabause',
    psx: 'pcsx_rearmed',
    psp: 'ppsspp',
    pce: 'mednafen_pce',
    atari2600: 'stella2014',
    atari5200: 'a5200',
    atari7800: 'prosystem',
    lynx: 'handy',
    jaguar: 'virtualjaguar',
    ngp: 'mednafen_ngp',
    ngc: 'mednafen_ngp',
    ws: 'mednafen_wswan',
    wsc: 'mednafen_wswan',
    coleco: 'gearcoleco',
    intellivision: 'freeintv',
    vectrex: 'vecx',
    '3do': 'opera',
    vice_x64: 'vice_x64',
    amiga: 'puae',
    msx: 'bluemsx',
    cpc: 'cap32',
    zxspectrum: 'fuse',
    dos: 'dosbox_pure',
    arcade: 'fbneo',
    mame2003_plus: 'mame2003_plus'
  };

  const LEGACY_CORE_MAP = {
    fceumm: 'nes',
    nestopia: 'fds',
    snes9x: 'snes',
    mupen64plus_next: 'n64',
    mgba: 'gba',
    melonds: 'nds',
    beetle_vb: 'vb',
    picodrive: 'sega32x',
    yabause: 'segaSaturn',
    pcsx_rearmed: 'psx',
    ppsspp: 'psp',
    mednafen_pce: 'pce',
    stella2014: 'atari2600',
    a5200: 'atari5200',
    prosystem: 'atari7800',
    handy: 'lynx',
virtualjaguar: 'jaguar',
gearcoleco: 'coleco',
freeintv: 'intellivision',
vecx: 'vectrex',
opera: '3do',
puae: 'amiga',
bluemsx: 'msx',
cap32: 'cpc',
fuse: 'zxspectrum',
dosbox_pure: 'dos',
fbneo: 'arcade'
};
const SYSTEM_RATIO_BY_LABEL = {
NES: 'ratio-nes',
FDS: 'ratio-nes',
SNES: 'ratio-snes',
N64: 'ratio-n64',
N64DD: 'ratio-n64',
GB: 'ratio-gb',
GBC: 'ratio-gb',
GBA: 'ratio-gb',
NDS: 'ratio-nds',
'Virtual Boy': 'ratio-vb',
'Master System': 'ratio-sms',
'SG-1000': 'ratio-sms',
'Game Gear': 'ratio-gg',
Genesis: 'ratio-genesis',
'Sega 32X': 'ratio-genesis',
'Sega CD': 'ratio-cd',
Saturn: 'ratio-saturn',
PlayStation: 'ratio-cd',
PSP: 'ratio-psp',
'TurboGrafx-16': 'ratio-cd',
SuperGrafx: 'ratio-cd',
'Atari 2600': 'ratio-atari',
'Atari 5200': 'ratio-atari',
'Atari 7800': 'ratio-atari',
'Atari Lynx': 'ratio-lynx',
'Atari Jaguar': 'ratio-jaguar',
'Neo Geo Pocket': 'ratio-ngp',
'Neo Geo Pocket Color': 'ratio-ngp',
WonderSwan: 'ratio-ws',
'WonderSwan Color': 'ratio-ws',
ColecoVision: 'ratio-atari',
Intellivision: 'ratio-atari',
Vectrex: 'ratio-atari',
'3DO': 'ratio-saturn',
'Commodore 64': 'ratio-cd',
Amiga: 'ratio-cd',
MSX: 'ratio-cd',
MSX2: 'ratio-cd',
'Amstrad CPC': 'ratio-cd',
'ZX Spectrum': 'ratio-cd',
DOS: 'ratio-cd',
Arcade: 'ratio-arcade'
};
const SYSTEM_DEFAULT_YEAR = {
'Atari 2600': 1980,
'Atari 5200': 1982,
ColecoVision: 1982,
Intellivision: 1981,
Vectrex: 1982,
'Commodore 64': 1985,
'ZX Spectrum': 1985,
'Amstrad CPC': 1986,
MSX: 1985,
MSX2: 1988,
'SG-1000': 1984,
FDS: 1987,
NES: 1988,
'Atari 7800': 1987,
'Master System': 1988,
Amiga: 1990,
'Atari Lynx': 1990,
'TurboGrafx-16': 1990,
SuperGrafx: 1990,
GB: 1992,
'Game Gear': 1992,
Genesis: 1992,
'Sega CD': 1993,
SNES: 1993,
'Atari Jaguar': 1994,
'3DO': 1994,
'Sega 32X': 1995,
'Virtual Boy': 1995,
Saturn: 1996,
N64: 1998,
N64DD: 1999,
PlayStation: 1998,
GBC: 1999,
'Neo Geo Pocket': 1998,
'Neo Geo Pocket Color': 1999,
WonderSwan: 1999,
'WonderSwan Color': 2001,
GBA: 2003,
NDS: 2006,
PSP: 2006,
DOS: 1993,
Arcade: 1992
};
const TGDB_PLATFORM_SLUGS = {
NES: { id: 7, slug: 'nintendo-entertainment-system-nes' },
FDS: { id: 4936, slug: 'famicom-disk-system' },
SNES: { id: 6, slug: 'super-nintendo-snes' },
N64: { id: 3, slug: 'nintendo-64' },
GB: { id: 4, slug: 'nintendo-game-boy' },
GBC: { id: 41, slug: 'nintendo-game-boy-color' },
GBA: { id: 5, slug: 'nintendo-game-boy-advance' },
NDS: { id: 8, slug: 'nintendo-ds' },
'Virtual Boy': { id: 4918, slug: 'nintendo-virtual-boy' },
'Master System': { id: 35, slug: 'sega-master-system' },
'Game Gear': { id: 20, slug: 'sega-game-gear' },
Genesis: { id: 36, slug: 'sega-genesis' },
'Sega 32X': { id: 33, slug: 'sega-32x' },
'Sega CD': { id: 21, slug: 'sega-cd' },
Saturn: { id: 17, slug: 'sega-saturn' },
PlayStation: { id: 10, slug: 'sony-playstation' },
PSP: { id: 13, slug: 'sony-psp' },
'TurboGrafx-16': { id: 34, slug: 'turbografx-16' },
'Atari 2600': { id: 22, slug: 'atari-2600' },
'Atari 5200': { id: 26, slug: 'atari-5200' },
'Atari 7800': { id: 27, slug: 'atari-7800' },
'Atari Lynx': { id: 4924, slug: 'atari-lynx' },
'Atari Jaguar': { id: 28, slug: 'atari-jaguar' },
'Neo Geo Pocket': { id: 4922, slug: 'neo-geo-pocket' },
'Neo Geo Pocket Color': { id: 4923, slug: 'neo-geo-pocket-color' },
WonderSwan: { id: 4925, slug: 'wonderswan' },
'WonderSwan Color': { id: 4926, slug: 'wonderswan-color' },
ColecoVision: { id: 31, slug: 'colecovision' },
Intellivision: { id: 32, slug: 'intellivision' },
Vectrex: { id: 4939, slug: 'vectrex' },
'3DO': { id: 25, slug: '3do' },
'Commodore 64': { id: 40, slug: 'commodore-64' },
Amiga: { id: 4911, slug: 'amiga' },
MSX: { id: 4929, slug: 'msx' },
'Amstrad CPC': { id: 4914, slug: 'amstrad-cpc' },
'ZX Spectrum': { id: 4913, slug: 'sinclair-zx-spectrum' },
DOS: { id: 1, slug: 'pc' },
Arcade: { id: 23, slug: 'arcade' }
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
// Multi-system extension overrides based on filename hints (e.g., .bin/.iso/.cue/.chd/.zip/.7z)
function detectSystemFromFilename(filename) {
const raw = String(filename || '');
const ext = raw.split('.').pop().toLowerCase();
const lower = raw.toLowerCase();
if (ext === 'bin' || ext === 'cue' || ext === 'iso' || ext === 'chd') {
if (/\b(?:psx|ps1|playstation)\b/i.test(lower)) {
return { label: 'PlayStation', core: 'psx', prefix: 'pcsx_rearmed', ratioClass: 'ratio-cd', repo: 'Sony_-PlayStation' };
}
if (/\b(?:psp)\b/i.test(lower)) {
return { label: 'PSP', core: 'psp', prefix: 'ppsspp', ratioClass: 'ratio-psp', repo: 'Sony-PlayStation_Portable' };
}
if (/\b(?:saturn)\b/i.test(lower)) {
return { label: 'Saturn', core: 'segaSaturn', prefix: 'yabause', ratioClass: 'ratio-saturn', repo: 'Sega-Saturn' };
}
if (/\b(?:sega\scd|mega\scd)\b/i.test(lower)) {
return { label: 'Sega CD', core: 'segaCD', prefix: 'genesis_plus_gx', ratioClass: 'ratio-cd', repo: 'Sega-Mega-CD-Sega_CD' };
}
if (/\b(?:3do)\b/i.test(lower)) {
return { label: '3DO', core: '3do', prefix: 'opera', ratioClass: 'ratio-saturn', repo: 'The_3DO_Company-3DO' };
}
if (/\b(?:tg16|turbografx|pc\s*engine|pce)\b/i.test(lower)) {
return { label: 'TurboGrafx-16', core: 'pce', prefix: 'mednafen_pce', ratioClass: 'ratio-cd', repo: 'NEC-PC_Engine-_TurboGrafx_16' };
}
}
if (ext === 'zip' || ext === '7z') {
if (/\b(?:mame)\b/i.test(lower)) return SYSTEMS_BY_EXT.mame;
if (/\b(?:fba|fbneo|neogeo|arcade|cps1|cps2|cps3)\b/i.test(lower)) return SYSTEMS_BY_EXT.fba;
if (/\b(?:dos|dosbox)\b/i.test(lower)) return SYSTEMS_BY_EXT.dos;
if (/\b(?:nes)\b/i.test(lower)) return SYSTEMS_BY_EXT.nes;
if (/\b(?:snes|sfc)\b/i.test(lower)) return SYSTEMS_BY_EXT.sfc;
if (/\b(?:n64)\b/i.test(lower)) return SYSTEMS_BY_EXT.z64;
if (/\b(?:gba)\b/i.test(lower)) return SYSTEMS_BY_EXT.gba;
if (/\b(?:gbc)\b/i.test(lower)) return SYSTEMS_BY_EXT.gbc;
if (/\b(?:gb)\b/i.test(lower)) return SYSTEMS_BY_EXT.gb;
if (/\b(?:nds)\b/i.test(lower)) return SYSTEMS_BY_EXT.nds;
if (/\b(?:genesis|megadrive|md)\b/i.test(lower)) return SYSTEMS_BY_EXT.md;
return SYSTEMS_BY_EXT.fba;
}
return SYSTEMS_BY_EXT[ext] || null;
}
function getSupportedAcceptAttribute() {
const exts = [...new Set([...Object.keys(SYSTEMS_BY_EXT), 'zip', '7z'])];
return exts.map((e) => .${e}).join(',');
}
function getRomExtensionRegex() {
const exts = [...new Set([...Object.keys(SYSTEMS_BY_EXT), 'zip', '7z'])];
return new RegExp(\\.(${exts.join('|')})$, 'i');
}
// Inject console-accurate box-art aspect-ratio CSS rules dynamically
function injectSystemAspectRatioStyles() {
if (typeof document === 'undefined' || document.getElementById('rv-system-ratios-css')) return;
const style = document.createElement('style');
style.id = 'rv-system-ratios-css';
style.textContent = .cover-art.ratio-n64 { aspect-ratio: 10 / 7; } .cover-art.ratio-nds { aspect-ratio: 10 / 9; } .cover-art.ratio-vb { aspect-ratio: 5 / 7; } .cover-art.ratio-sms { aspect-ratio: 5 / 7; } .cover-art.ratio-gg { aspect-ratio: 5 / 7; } .cover-art.ratio-cd { aspect-ratio: 1 / 1; } .cover-art.ratio-saturn { aspect-ratio: 5 / 8; } .cover-art.ratio-psp { aspect-ratio: 4 / 7; } .cover-art.ratio-atari { aspect-ratio: 5 / 7; } .cover-art.ratio-lynx { aspect-ratio: 4 / 5; } .cover-art.ratio-jaguar { aspect-ratio: 5 / 7; } .cover-art.ratio-ngp { aspect-ratio: 4 / 5; } .cover-art.ratio-ws { aspect-ratio: 3 / 4; } .cover-art.ratio-arcade { aspect-ratio: 3 / 4; };
document.head.appendChild(style);
}
if (typeof document !== 'undefined') {
if (document.readyState === 'loading') {
document.addEventListener('DOMContentLoaded', injectSystemAspectRatioStyles);
} else {
injectSystemAspectRatioStyles();
}
}
window.RETROVAULT_SYSTEMS = {
SYSTEMS_BY_EXT,
CORE_PREFIX_MAP,
LEGACY_CORE_MAP,
SYSTEM_RATIO_BY_LABEL,
SYSTEM_DEFAULT_YEAR,
TGDB_PLATFORM_SLUGS,
LAUNCHBOX_PLATFORMS,
detectSystemFromFilename,
getSupportedAcceptAttribute,
getRomExtensionRegex,
injectSystemAspectRatioStyles
};
})();
