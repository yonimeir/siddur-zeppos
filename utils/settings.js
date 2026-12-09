import { LocalStorage } from '@zos/storage'

const STORAGE_KEY = 'siddur_settings_v1'

export const DEFAULT_SETTINGS = {
  niqqud: true,
  font: 'david', // 'david' | 'system'
  textSize: 34, // 28 | 34 | 40
  nameMode: 'full', // 'full' | 'yy' | 'hey'
  override: 'auto', // 'auto' | 'weekday' | 'rosh_chodesh' | 'chanukah' | 'purim' | 'shabbat'
  rtlMode: 'native', // 'native' | 'visual'
  keepAwake: true,
  lastSection: 1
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
