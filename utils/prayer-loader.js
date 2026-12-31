// Pure synchronous ES6 asset loader for multi-nusach prayers in assets/<target>/p/

import {
  readFileSync,
  statAssetsSync,
  openAssetsSync,
  statSync,
  openSync,
  readSync,
  closeSync,
  O_RDONLY
} from '@zos/fs'
import { decodeUtf8 } from './text-format.js'
import { readTextFromFs } from './fs-reader.js'
import {
  isShacharitPrayerId,
  normalizePrayerId,
  getUnifiedPartIds,
  assembleUnifiedPrayer,
  assembleUnifiedManifest
} from './prayer-assembler.js'

export const NUSACH_LIST = ['ashkenaz', 'sfard', 'edot_hamizrach']

export const NUSACH_PREFIX = {
  ashkenaz: 'a',
  sfard: 's',
  edot_hamizrach: 'e'
}

export const NUSACH_LABELS = {
  ashkenaz: 'אשכנז',
  sfard: 'ספרד',
  edot_hamizrach: 'עדות המזרח'
}

export const SHACHARIT_CHAPTERS = [
  { id: 'shacharit_1', shortTitle: 'ברכות השחר', title: 'שחרית א׳ • ברכות השחר' },
  { id: 'shacharit_2', shortTitle: 'פסוקי דזמרה', title: 'שחרית ב׳ • פסוקי דזמרה' },
  { id: 'shacharit_3', shortTitle: 'ק״ש וברכותיה', title: 'שחרית ג׳ • ק״ש וברכותיה' },
  { id: 'shacharit_4', shortTitle: 'עמידה', title: 'שחרית ד׳ • עמידה' },
  { id: 'shacharit_5', shortTitle: 'תחנון וסיום', title: 'שחרית ה׳ • תחנון וסיום' }
]

export const EXTRA_PRAYERS = [
  { id: 'birkat_hamazon', section: 1, title: 'ברכת המזון' },
  { id: 'birkat_hamazon', section: 0, title: 'זימון + ברכת המזון' },
  { id: 'berachot', section: 0, title: 'מעין שלוש (על המחיה)' },
  { id: 'berachot', section: 1, title: 'בורא נפשות' },
  { id: 'berachot', section: 2, title: 'אשר יצר' },
  { id: 'berachot', section: 3, title: 'תפילת הדרך' },
  { id: 'shema_bedtime', section: 0, title: 'ק״ש על המיטה' },
  { id: 'hallel', section: 0, title: 'הלל', highlightCond: 'hallel_any' },
  { id: 'musaf_rc', section: 0, title: 'מוסף לראש חודש', highlightCond: 'musaf_rc' }
]

export { decodeUtf8, isShacharitPrayerId, normalizePrayerId }

let lastLoadError = ''
let cachedManifestNusach = ''
let cachedManifest = null

function getFsApi() {
  return {
    readFileSync,
    statAssetsSync,
    openAssetsSync,
    statSync,
    openSync,
    readSync,
    closeSync,
    O_RDONLY
  }
}

export function getLastLoadError() {
  return lastLoadError
}

export function getManifestAssetPath(nusach) {
  const safeNusach = NUSACH_LIST.indexOf(nusach) !== -1 ? nusach : 'ashkenaz'
  const prefix = NUSACH_PREFIX[safeNusach] || 'a'
  return 'p/m_' + prefix + '.json'
}

export function getPrayerAssetPath(nusach, prayerId) {
  const safeId = prayerId || 'birkat_hamazon'
  const safeNusach = NUSACH_LIST.indexOf(nusach) !== -1 ? nusach : 'ashkenaz'
  const prefix = NUSACH_PREFIX[safeNusach] || 'a'
  return 'p/' + prefix + '_' + safeId + '.json'
}

export function loadManifest(nusach) {
  lastLoadError = ''
  const safeNusach = NUSACH_LIST.indexOf(nusach) !== -1 ? nusach : 'ashkenaz'
  if (cachedManifest && cachedManifestNusach === safeNusach) {
    return cachedManifest
  }

  const fsApi = getFsApi()
  let res = readTextFromFs(getManifestAssetPath(safeNusach), fsApi)
  if (!res.text && safeNusach !== 'ashkenaz') {
    res = readTextFromFs(getManifestAssetPath('ashkenaz'), fsApi)
  }
  if (!res.text) {
    lastLoadError = res.error || 'empty'
    console.log('[Siddur] loadManifest failed:', safeNusach, lastLoadError)
    return null
  }

  try {
    const parsed = JSON.parse(res.text)
    cachedManifestNusach = safeNusach
    cachedManifest = parsed
    return parsed
  } catch (e) {
    lastLoadError = 'json:' + String(e).slice(0, 32)
    console.log('[Siddur] loadManifest parse error:', safeNusach, lastLoadError)
    return null
  }
}

export function loadUnifiedManifest(nusach, prayerId, ctx) {
  const safeNusach = NUSACH_LIST.indexOf(nusach) !== -1 ? nusach : 'ashkenaz'
  const manifest = loadManifest(safeNusach)
  if (!manifest) return null
  return assembleUnifiedManifest(prayerId, manifest, ctx, safeNusach)
}

export function loadSectionAsset(fileRelPath) {
  lastLoadError = ''
  if (!fileRelPath || typeof fileRelPath !== 'string') {
    lastLoadError = 'bad_path'
    return null
  }
  const fsApi = getFsApi()
  let res = readTextFromFs(fileRelPath, fsApi)
  if (
    !res.text &&
    (fileRelPath.indexOf('p/s/s_') === 0 || fileRelPath.indexOf('p/s/e_') === 0)
  ) {
    const fallbackPath = 'p/s/a_' + fileRelPath.slice(6)
    res = readTextFromFs(fallbackPath, fsApi)
  }
  if (!res.text) {
    lastLoadError = res.error || 'empty'
    console.log('[Siddur] loadSectionAsset failed:', fileRelPath, lastLoadError)
    return null
  }
  try {
    return JSON.parse(res.text)
  } catch (e) {
    lastLoadError = 'json:' + String(e).slice(0, 32)
    console.log('[Siddur] loadSectionAsset parse error:', fileRelPath, lastLoadError)
    return null
  }
}

export function loadPrayer(nusach, prayerId) {
  lastLoadError = ''
  const safeId = prayerId || 'birkat_hamazon'
  const safeNusach = NUSACH_LIST.indexOf(nusach) !== -1 ? nusach : 'ashkenaz'
  const manifest = loadManifest(safeNusach)
  if (!manifest || !manifest.prayers || !manifest.prayers[safeId]) {
    if (!lastLoadError) lastLoadError = 'not_found'
    return null
  }
  const pMeta = manifest.prayers[safeId]
  const prefix = NUSACH_PREFIX[(manifest && manifest.nusach) || safeNusach] || 'a'
  const sections = []
  let amidahExtras = null
  for (let i = 0; i < pMeta.sections.length; i++) {
    const sm = pMeta.sections[i]
    const rel = sm.file || 'p/s/' + prefix + '_' + safeId + '__' + sm.id + '.json'
    const secData = loadSectionAsset(rel)
    if (!secData) return null
    if (Array.isArray(secData.amidahExtras) && secData.amidahExtras.length > 0 && !amidahExtras) {
      amidahExtras = secData.amidahExtras
    }
    sections.push(secData)
  }
  const out = {
    id: safeId,
    nusach: manifest.nusach || safeNusach,
    title: pMeta.title || '',
    group: pMeta.group || '',
    sections: sections
  }
  if (amidahExtras) out.amidahExtras = amidahExtras
  return out
}

export function loadUnifiedPrayer(nusach, prayerId, ctx) {
  lastLoadError = ''
  const safeNusach = NUSACH_LIST.indexOf(nusach) !== -1 ? nusach : 'ashkenaz'
  const normId = normalizePrayerId(prayerId)
  const partIds = getUnifiedPartIds(normId, ctx)
  const partsById = {}

  for (let i = 0; i < partIds.length; i++) {
    const pid = partIds[i]
    const data = loadPrayer(safeNusach, pid)
    if (data) {
      partsById[pid] = data
    } else if (pid !== 'hallel' && pid !== 'musaf_rc') {
      return null
    }
  }

  return assembleUnifiedPrayer(normId, partsById, ctx, safeNusach)
}
