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
  assembleUnifiedPrayer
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

export function getLastLoadError() {
  return lastLoadError
}

export function getPrayerAssetPath(nusach, prayerId) {
  const safeId = prayerId || 'birkat_hamazon'
  const safeNusach = NUSACH_LIST.indexOf(nusach) !== -1 ? nusach : 'ashkenaz'
  const prefix = NUSACH_PREFIX[safeNusach] || 'a'
  return 'p/' + prefix + '_' + safeId + '.json'
}

export function loadPrayer(nusach, prayerId) {
  lastLoadError = ''
  const safeId = prayerId || 'birkat_hamazon'
  const safeNusach = NUSACH_LIST.indexOf(nusach) !== -1 ? nusach : 'ashkenaz'
  const fsApi = {
    readFileSync,
    statAssetsSync,
    openAssetsSync,
    statSync,
    openSync,
    readSync,
    closeSync,
    O_RDONLY
  }

  let res = readTextFromFs(getPrayerAssetPath(safeNusach, safeId), fsApi)
  if (!res.text && safeNusach !== 'ashkenaz') {
    res = readTextFromFs(getPrayerAssetPath('ashkenaz', safeId), fsApi)
  }
  if (!res.text) {
    lastLoadError = res.error || 'empty'
    console.log('[Siddur] loadPrayer failed:', safeNusach, safeId, lastLoadError)
    return null
  }

  try {
    return JSON.parse(res.text)
  } catch (e) {
    lastLoadError = 'json:' + String(e).slice(0, 32)
    console.log('[Siddur] loadPrayer parse error:', safeNusach, safeId, lastLoadError)
    return null
  }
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
