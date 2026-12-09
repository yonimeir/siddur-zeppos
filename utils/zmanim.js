// Pure synchronous ES6 NOAA Solar Zmanim engine for Zepp OS
// Zero Promise, async/await, eval, new Function, or Intl.

import { gregorianToRD } from './hebrew-calendar.js'

const DEG = Math.PI / 180
const RAD = 180 / Math.PI

export const CITIES = [
  { id: 'jerusalem', name: 'ירושלים', lat: 31.7683, lon: 35.2137 },
  { id: 'tel_aviv', name: 'תל אביב', lat: 32.0853, lon: 34.7818 },
  { id: 'haifa', name: 'חיפה', lat: 32.7940, lon: 34.9896 },
  { id: 'beer_sheva', name: 'באר שבע', lat: 31.2530, lon: 34.7915 },
  { id: 'modiin', name: 'מודיעין', lat: 31.8969, lon: 35.0104 },
  { id: 'petah_tikva', name: 'פתח תקווה', lat: 32.0840, lon: 34.8878 },
  { id: 'rishon', name: 'ראשון לציון', lat: 31.9730, lon: 34.7925 },
  { id: 'tzfat', name: 'צפת', lat: 32.9646, lon: 35.4960 },
  { id: 'eilat', name: 'אילת', lat: 29.5577, lon: 34.9519 },
  { id: 'gps', name: 'מיקום GPS', lat: 31.7683, lon: 35.2137 }
]

function mod(a, b) {
  return ((a % b) + b) % b
}

function dow(year, month, day) {
  return mod(gregorianToRD(year, month, day), 7) // 0=Sun..6=Sat
}

export function getCityCoords(settings) {
  if (
    settings &&
    settings.city === 'gps' &&
    typeof settings.gpsLat === 'number' &&
    typeof settings.gpsLon === 'number' &&
    isFinite(settings.gpsLat) &&
    isFinite(settings.gpsLon) &&
    Math.abs(settings.gpsLat) <= 85 &&
    Math.abs(settings.gpsLon) <= 180
  ) {
    return {
      id: 'gps',
      name: 'מיקום GPS',
      lat: settings.gpsLat,
      lon: settings.gpsLon
    }
  }

  const targetId = settings && settings.city ? settings.city : 'jerusalem'
  for (let i = 0; i < CITIES.length; i++) {
    if (CITIES[i].id === targetId && CITIES[i].id !== 'gps') {
      return CITIES[i]
    }
  }
  return CITIES[0]
}

export function isIsraelDST(year, month, day) {
  // Israeli Daylight Saving Time: Friday before last Sunday of March -> last Sunday of October
  if (month < 3 || month > 10) return false
  if (month > 3 && month < 10) return true

  if (month === 3) {
    const lastSunMar = 31 - dow(year, 3, 31)
    const dstStartDay = lastSunMar - 2
    return day >= dstStartDay
  }

  // month === 10
  const lastSunOct = 31 - dow(year, 10, 31)
  return day < lastSunOct
}

export function getTzOffsetHours(watchTimeObj, gDate) {
  try {
    if (watchTimeObj && gDate) {
      let utcMs = watchTimeObj.utcMs
      if (typeof watchTimeObj.getTime === 'function') {
        utcMs = watchTimeObj.getTime()
      }
      if (typeof utcMs === 'number' && utcMs > 0) {
        if (utcMs < 1e11) utcMs *= 1000 // safety if firmware returns seconds
        const hours =
          typeof watchTimeObj.hours === 'number'
            ? watchTimeObj.hours
            : typeof watchTimeObj.getHours === 'function'
              ? watchTimeObj.getHours()
              : 12
        const minutes =
          typeof watchTimeObj.minutes === 'number'
            ? watchTimeObj.minutes
            : typeof watchTimeObj.getMinutes === 'function'
              ? watchTimeObj.getMinutes()
              : 0
        const seconds =
          typeof watchTimeObj.seconds === 'number'
            ? watchTimeObj.seconds
            : typeof watchTimeObj.getSeconds === 'function'
              ? watchTimeObj.getSeconds()
              : 0
        const localMs = Date.UTC(
          gDate.year,
          gDate.month - 1,
          gDate.day,
          hours,
          minutes,
          seconds
        )
        const diffHours = (localMs - utcMs) / 3600000
        if (diffHours >= -12 && diffHours <= 14) {
          return Math.round(diffHours * 4) / 4
        }
      }
    }
  } catch (e) {}

  return isIsraelDST(gDate.year, gDate.month, gDate.day) ? 3 : 2
}

export function formatMinutes(totalMinutes) {
  if (typeof totalMinutes !== 'number' || !isFinite(totalMinutes)) return '--:--'
  let m = Math.round(totalMinutes)
  m = ((m % 1440) + 1440) % 1440
  const hh = Math.floor(m / 60)
  const mm = m % 60
  return (hh < 10 ? '0' : '') + hh + ':' + (mm < 10 ? '0' : '') + mm
}

function solarParamsAtJD(jd) {
  const T = (jd - 2451545.0) / 36525.0
  const L0 = mod(280.46646 + T * (36000.76983 + 0.0003032 * T), 360)
  const M = 357.52911 + T * (35999.05029 - 0.0001537 * T)
  const Mrad = M * DEG
  const e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T)
  const C =
    Math.sin(Mrad) * (1.914602 - T * (0.004817 + 0.000014 * T)) +
    Math.sin(2 * Mrad) * (0.019993 - 0.000101 * T) +
    Math.sin(3 * Mrad) * 0.000289
  const sunTrueLong = L0 + C
  const omega = 125.04 - 1934.136 * T
  const lambda = sunTrueLong - 0.00569 - 0.00478 * Math.sin(omega * DEG)
  const eps0 =
    23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60
  const eps = eps0 + 0.00256 * Math.cos(omega * DEG)

  const sinDecl = Math.sin(eps * DEG) * Math.sin(lambda * DEG)
  const decl = Math.asin(Math.max(-1, Math.min(1, sinDecl)))

  const y = Math.tan((eps * DEG) / 2)
  const y2 = y * y
  const L0rad = L0 * DEG
  const eqTime =
    4 *
    RAD *
    (y2 * Math.sin(2 * L0rad) -
      2 * e * Math.sin(Mrad) +
      4 * e * y2 * Math.sin(Mrad) * Math.cos(2 * L0rad) -
      0.5 * y2 * y2 * Math.sin(4 * L0rad) -
      1.25 * e * e * Math.sin(2 * Mrad))

  return { decl, eqTime }
}

function calcSolarTimeUTC(jd0, lat, lon, zenithDeg, isMorning) {
  const latRad = lat * DEG
  const approxNoonJd = jd0 + 0.5 - lon / 360.0
  const p1 = solarParamsAtJD(approxNoonJd)
  const cosZ = Math.cos(zenithDeg * DEG)

  const cosHA1 = cosZ / (Math.cos(latRad) * Math.cos(p1.decl)) - Math.tan(latRad) * Math.tan(p1.decl)
  if (cosHA1 > 1 || cosHA1 < -1) return null
  const ha1 = Math.acos(cosHA1) * RAD
  const utc1 = isMorning
    ? 720 - 4 * (lon + ha1) - p1.eqTime
    : 720 - 4 * (lon - ha1) - p1.eqTime

  // Second pass at the refined solar time for high accuracy
  const p2 = solarParamsAtJD(jd0 + utc1 / 1440.0)
  const cosHA2 = cosZ / (Math.cos(latRad) * Math.cos(p2.decl)) - Math.tan(latRad) * Math.tan(p2.decl)
  if (cosHA2 > 1 || cosHA2 < -1) return null
  const ha2 = Math.acos(cosHA2) * RAD
  return isMorning
    ? 720 - 4 * (lon + ha2) - p2.eqTime
    : 720 - 4 * (lon - ha2) - p2.eqTime
}

export function computeZmanim(gDate, lat, lon, tzOffsetHours) {
  const tz = typeof tzOffsetHours === 'number' ? tzOffsetHours : isIsraelDST(gDate.year, gDate.month, gDate.day) ? 3 : 2
  const jd0 = gregorianToRD(gDate.year, gDate.month, gDate.day) + 1721424.5

  const toLocal = (utcMin) => (typeof utcMin === 'number' ? utcMin + tz * 60 : null)

  const alot = toLocal(calcSolarTimeUTC(jd0, lat, lon, 106.1, true))
  const misheyakir = toLocal(calcSolarTimeUTC(jd0, lat, lon, 101.5, true))
  const sunrise = toLocal(calcSolarTimeUTC(jd0, lat, lon, 90.833, true))
  const sunset = toLocal(calcSolarTimeUTC(jd0, lat, lon, 90.833, false))
  const tzeit = toLocal(calcSolarTimeUTC(jd0, lat, lon, 98.5, false))

  const hasSun = typeof sunrise === 'number' && typeof sunset === 'number'
  const shaahGRA = hasSun ? (sunset - sunrise) / 12 : 60
  const alot72 = hasSun ? sunrise - 72 : 300
  const tzeit72 = hasSun ? sunset + 72 : 1140
  const shaahMGA = (tzeit72 - alot72) / 12

  const sofKshMGA = hasSun ? alot72 + 3 * shaahMGA : null
  const sofKshGRA = hasSun ? sunrise + 3 * shaahGRA : null
  const sofTefillahGRA = hasSun ? sunrise + 4 * shaahGRA : null
  const chatzot = hasSun ? (sunrise + sunset) / 2 : 720
  const minchaGedola = hasSun ? chatzot + Math.max(0.5 * shaahGRA, 30) : 750
  const minchaKetana = hasSun ? sunrise + 9.5 * shaahGRA : null
  const plagHaMincha = hasSun ? sunrise + 10.75 * shaahGRA : null

  const list = [
    { key: 'alot', label: 'עלות השחר (16.1°)', minutes: alot, timeStr: formatMinutes(alot) },
    { key: 'misheyakir', label: 'משיכיר (טלית ותפילין)', minutes: misheyakir, timeStr: formatMinutes(misheyakir) },
    { key: 'sunrise', label: 'הנץ החמה', minutes: sunrise, timeStr: formatMinutes(sunrise) },
    { key: 'sofKshMGA', label: 'סוף זמ״ש ק״ש (מג״א)', minutes: sofKshMGA, timeStr: formatMinutes(sofKshMGA) },
    { key: 'sofKshGRA', label: 'סוף זמ״ש ק״ש (גר״א)', minutes: sofKshGRA, timeStr: formatMinutes(sofKshGRA) },
    { key: 'sofTefillahGRA', label: 'סוף זמן תפילה (גר״א)', minutes: sofTefillahGRA, timeStr: formatMinutes(sofTefillahGRA) },
    { key: 'chatzot', label: 'חצות היום', minutes: chatzot, timeStr: formatMinutes(chatzot) },
    { key: 'minchaGedola', label: 'מנחה גדולה', minutes: minchaGedola, timeStr: formatMinutes(minchaGedola) },
    { key: 'minchaKetana', label: 'מנחה קטנה', minutes: minchaKetana, timeStr: formatMinutes(minchaKetana) },
    { key: 'plagHaMincha', label: 'פלג המנחה', minutes: plagHaMincha, timeStr: formatMinutes(plagHaMincha) },
    { key: 'sunset', label: 'שקיעת החמה', minutes: sunset, timeStr: formatMinutes(sunset) },
    { key: 'tzeit', label: 'צאת הכוכבים', minutes: tzeit, timeStr: formatMinutes(tzeit) }
  ]

  return {
    alot,
    misheyakir,
    sunrise,
    sofKshMGA,
    sofKshGRA,
    sofTefillahGRA,
    chatzot,
    minchaGedola,
    minchaKetana,
    plagHaMincha,
    sunset,
    tzeit,
    shaahGRA,
    shaahMGA,
    list
  }
}

export function getSmartPrayerRecommendation(nowMinutes, zmanim) {
  const alot = zmanim && typeof zmanim.alot === 'number' ? zmanim.alot : 300
  const minchaGedola =
    zmanim && typeof zmanim.minchaGedola === 'number' ? zmanim.minchaGedola : 750
  const sunset = zmanim && typeof zmanim.sunset === 'number' ? zmanim.sunset : 1020

  let heroPrayerId = 'arvit'
  let heroTitle = 'ערבית'
  let secondaryPrayers = [
    { id: 'shacharit_1', title: 'שחרית' },
    { id: 'mincha', title: 'מנחה' }
  ]

  if (nowMinutes >= alot && nowMinutes < minchaGedola) {
    heroPrayerId = 'shacharit_1'
    heroTitle = 'שחרית'
    secondaryPrayers = [
      { id: 'mincha', title: 'מנחה' },
      { id: 'arvit', title: 'ערבית' }
    ]
  } else if (nowMinutes >= minchaGedola && nowMinutes < sunset + 15) {
    heroPrayerId = 'mincha'
    heroTitle = 'מנחה'
    secondaryPrayers = [
      { id: 'shacharit_1', title: 'שחרית' },
      { id: 'arvit', title: 'ערבית' }
    ]
  }

  let nextZman = null
  if (zmanim && Array.isArray(zmanim.list)) {
    for (let i = 0; i < zmanim.list.length; i++) {
      const item = zmanim.list[i]
      if (typeof item.minutes === 'number' && item.minutes > nowMinutes) {
        nextZman = item
        break
      }
    }
    if (!nextZman && zmanim.list.length > 0) {
      nextZman = {
        key: zmanim.list[0].key,
        label: zmanim.list[0].label + ' (מחר)',
        minutes: zmanim.list[0].minutes,
        timeStr: zmanim.list[0].timeStr
      }
    }
  }

  return {
    heroPrayerId,
    heroTitle,
    secondaryPrayers,
    nextZman,
    isAfterShkiah: nowMinutes >= sunset
  }
}
