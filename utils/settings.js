import { LocalStorage } from '@zos/storage'

const STORAGE_KEY = 'siddur_settings_v2'

export const DEFAULT_SETTINGS = {
  nusach: 'ashkenaz', // 'ashkenaz' | 'sfard' | 'edot_hamizrach'
  city: 'jerusalem', // city id from utils/zmanim.js | 'gps'
  gpsLat: null,
  gpsLon: null,
  niqqud: true,
  font: 'david', // 'david' | 'frank' | 'heebo' | 'assistant' | 'rubik' | 'system'
  textSize: 34, // 28 | 34 | 40
  override: 'auto', // 'auto' | 'weekday' | 'rosh_chodesh' | 'chanukah' | 'purim' | 'fast_day' | 'aseret_yemei_teshuva' | 'shabbat'
  theme: 'dark', // 'dark' | 'light'
  purimDay: '14', // '14' | '15' | 'both'
  minyan: true, // true | false
  sickPrayer: false, // true | false
  rtlMode: 'native', // 'native' | 'visual'
  keepAwake: true,
  bookmark: null // { prayerId, nusach, scrollY, title, sectionTitle, dateKey }
}

let storageInstance = null
let memoryFallback = { ...DEFAULT_SETTINGS }

function getStorage() {
  if (storageInstance) return storageInstance
  try {
    storageInstance = new LocalStorage()
    return storageInstance
  } catch (e) {
    return null
  }
}

export function loadSettings() {
  const st = getStorage()
  if (!st) return { ...memoryFallback }
  try {
    const raw = st.getItem(STORAGE_KEY)
    if (!raw) return { ...DEFAULT_SETTINGS }
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw
    return { ...DEFAULT_SETTINGS, ...parsed }
  } catch (e) {
    return { ...memoryFallback }
  }
}

export function saveSettings(next) {
  const merged = { ...DEFAULT_SETTINGS, ...next }
  memoryFallback = { ...merged }
  const st = getStorage()
  if (!st) return merged
  try {
    st.setItem(STORAGE_KEY, JSON.stringify(merged))
  } catch (e) {
    // Graceful fallback already stored in memoryFallback
  }
  return merged
}

export function updateSetting(key, value) {
  const current = loadSettings()
  current[key] = value
  return saveSettings(current)
}

export function saveBookmark(bookmark) {
  return updateSetting('bookmark', bookmark || null)
}

export function clearBookmark() {
  return updateSetting('bookmark', null)
}
