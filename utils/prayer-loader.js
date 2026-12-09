// Pure synchronous ES6 asset loader for multi-nusach prayers in /assets/raw/prayers/

import { statAssetsSync, openAssetsSync, readSync, closeSync, O_RDONLY } from '@zos/fs'
import { decodeUtf8 } from './text-format'

export const NUSACH_LIST = ['ashkenaz', 'sfard', 'edot_hamizrach']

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

export { decodeUtf8 }

function readAssetText(assetPath) {
  let fd = -1
  try {
    const stat = statAssetsSync({ path: assetPath })
    if (!stat || !stat.size || stat.size <= 0) return null
    const size = stat.size
    fd = openAssetsSync({ path: assetPath, flag: O_RDONLY })
    if (typeof fd !== 'number' || fd < 0) return null

    const buffer = new ArrayBuffer(size)
    let bytesRead = 0
    while (bytesRead < size) {
      const n = readSync({
        fd,
        buffer,
        options: {
          offset: bytesRead,
          length: size - bytesRead,
          position: bytesRead
        }
      })
      if (!n || n <= 0) break
      bytesRead += n
    }
    return decodeUtf8(buffer, bytesRead)
  } catch (e) {
    return null
  } finally {
    if (typeof fd === 'number' && fd >= 0) {
      try {
        closeSync({ fd })
      } catch (e) {}
    }
  }
}

export function loadPrayer(nusach, prayerId) {
  const safeId = prayerId || 'birkat_hamazon'
  const safeNusach = NUSACH_LIST.indexOf(nusach) !== -1 ? nusach : 'ashkenaz'
  const primaryPath = 'raw/prayers/' + safeNusach + '/' + safeId + '.json'

  let raw = readAssetText(primaryPath)
  if (!raw && safeNusach !== 'ashkenaz') {
    raw = readAssetText('raw/prayers/ashkenaz/' + safeId + '.json')
  }
  if (!raw) return null

  try {
    return JSON.parse(raw)
  } catch (e) {
    return null
  }
}
