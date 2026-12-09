// Pure synchronous ES6 Hebrew Calendar & Birkat HaMazon halachic rules
// No Promise, async/await, eval, new Function, or Intl — safe for Zepp OS JS runtime.
// Standard Hebrew month numbering used throughout:
//   1=Nisan, 2=Iyar, 3=Sivan, 4=Tammuz, 5=Av, 6=Elul,
//   7=Tishrei, 8=Cheshvan, 9=Kislev, 10=Tevet, 11=Shevat,
//   12=Adar (or Adar I in leap year), 13=Adar II (leap year only)

const HEBREW_EPOCH = -1373427 // Rata Die of 1 Tishrei 1 AM

function mod(a, b) {
  return ((a % b) + b) % b
}

export function isGregorianLeapYear(year) {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
}

export function gregorianToRD(year, month, day) {
  const y = year - 1
  return (
    365 * y +
    Math.floor(y / 4) -
    Math.floor(y / 100) +
    Math.floor(y / 400) +
    Math.floor((367 * month - 362) / 12) +
    (month <= 2 ? 0 : isGregorianLeapYear(year) ? -1 : -2) +
    day
  )
}

export function isHebrewLeapYear(hYear) {
  return mod(7 * hYear + 1, 19) < 7
}

export function lastMonthOfHebrewYear(hYear) {
  return isHebrewLeapYear(hYear) ? 13 : 12
}

export function hebrewCalendarElapsedDays(hYear) {
  const monthsElapsed = Math.floor((235 * hYear - 234) / 19)
  const partsElapsed = 12084 + 13753 * monthsElapsed
  let days = 29 * monthsElapsed + Math.floor(partsElapsed / 25920)
  if (mod(3 * (days + 1), 7) < 3) {
    days += 1
  }
  return days
}

function hebrewNewYearDelay(hYear) {
  const ny0 = hebrewCalendarElapsedDays(hYear - 1)
  const ny1 = hebrewCalendarElapsedDays(hYear)
  const ny2 = hebrewCalendarElapsedDays(hYear + 1)
  if (ny2 - ny1 === 356) return 2
  if (ny1 - ny0 === 382) return 1
  return 0
}

export function hebrewYearStartRD(hYear) {
  return HEBREW_EPOCH + hebrewCalendarElapsedDays(hYear) + hebrewNewYearDelay(hYear)
}

export function daysInHebrewYear(hYear) {
  return hebrewYearStartRD(hYear + 1) - hebrewYearStartRD(hYear)
}

export function isLongCheshvan(hYear) {
  return mod(daysInHebrewYear(hYear), 10) === 5
}

export function isShortKislev(hYear) {
  return mod(daysInHebrewYear(hYear), 10) === 3
}

export function lastDayOfHebrewMonth(hYear, hMonth) {
  if (
    hMonth === 2 ||
    hMonth === 4 ||
    hMonth === 6 ||
    hMonth === 10 ||
    hMonth === 13
  ) {
    return 29
  }
  if (hMonth === 12 && !isHebrewLeapYear(hYear)) {
    return 29
  }
  if (hMonth === 8 && !isLongCheshvan(hYear)) {
    return 29
  }
  if (hMonth === 9 && isShortKislev(hYear)) {
    return 29
  }
  return 30
}

export function hebrewToRD(hYear, hMonth, hDay) {
  let rd = hebrewYearStartRD(hYear) + hDay - 1
  if (hMonth < 7) {
    const lastM = lastMonthOfHebrewYear(hYear)
    for (let m = 7; m <= lastM; m++) {
      rd += lastDayOfHebrewMonth(hYear, m)
    }
    for (let m = 1; m < hMonth; m++) {
      rd += lastDayOfHebrewMonth(hYear, m)
    }
  } else {
    for (let m = 7; m < hMonth; m++) {
      rd += lastDayOfHebrewMonth(hYear, m)
    }
  }
  return rd
}

export function getHebrewMonthName(hYear, hMonth) {
  const names = {
    1: 'ניסן',
    2: 'אייר',
    3: 'סיון',
    4: 'תמוז',
    5: 'אב',
    6: 'אלול',
    7: 'תשרי',
    8: 'חשון',
    9: 'כסלו',
    10: 'טבת',
    11: 'שבט',
    12: isHebrewLeapYear(hYear) ? 'אדר א׳' : 'אדר',
    13: 'אדר ב׳'
  }
  return names[hMonth] || ''
}

export function gregorianToHebrew(year, month, day) {
  const rd = gregorianToRD(year, month, day)
  const approx = Math.floor((rd - HEBREW_EPOCH) / 365.2468) + 1
  let hYear = approx - 1
  while (hebrewYearStartRD(hYear + 1) <= rd) {
    hYear += 1
  }
  while (hebrewYearStartRD(hYear) > rd) {
    hYear -= 1
  }

  let hMonth = rd < hebrewToRD(hYear, 1, 1) ? 7 : 1
  while (rd > hebrewToRD(hYear, hMonth, lastDayOfHebrewMonth(hYear, hMonth))) {
    hMonth += 1
  }
  const hDay = rd - hebrewToRD(hYear, hMonth, 1) + 1

  return {
    year: hYear,
    month: hMonth,
    day: hDay,
    monthName: getHebrewMonthName(hYear, hMonth),
    isLeap: isHebrewLeapYear(hYear)
  }
}

export function toHebrewNumeral(num) {
  if (num <= 0) return String(num)
  const ones = ['', 'א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ז', 'ח', 'ט']
  const tens = ['', 'י', 'כ', 'ל', 'מ', 'נ', 'ס', 'ע', 'פ', 'צ']
  const hundreds = ['', 'ק', 'ר', 'ש', 'ת']

  let n = num
  let out = ''

  if (n >= 1000) {
    n = n % 1000
  }

  while (n >= 400) {
    out += 'ת'
    n -= 400
  }
  if (n >= 100) {
    out += hundreds[Math.floor(n / 100)]
    n %= 100
  }

  if (n === 15) {
    out += 'טו'
    n = 0
  } else if (n === 16) {
    out += 'טז'
    n = 0
  } else {
    if (n >= 10) {
      out += tens[Math.floor(n / 10)]
      n %= 10
    }
    if (n > 0) {
      out += ones[n]
    }
  }

  if (out.length === 1) {
    return out + '׳'
  }
  if (out.length >= 2) {
    return out.slice(0, -1) + '״' + out.slice(-1)
  }
  return out
}

export function formatHebrewDate(hDate) {
  const dayStr = toHebrewNumeral(hDate.day)
  const yearStr = toHebrewNumeral(hDate.year)
  return dayStr + ' ב' + hDate.monthName + ' ' + yearStr
}

export function getBirkatContext(gDate, overrideMode) {
  const mode = overrideMode || 'auto'
  const hDate = gregorianToHebrew(gDate.year, gDate.month, gDate.day)
  const dayOfWeek =
    typeof gDate.dayOfWeek === 'number'
      ? gDate.dayOfWeek
      : mod(gregorianToRD(gDate.year, gDate.month, gDate.day), 7)

  const ctx = {
    hDate,
    hebrewDateStr: formatHebrewDate(hDate),
    overrideMode: mode,
    weekday: false,
    festive: false,
    shabbat: false,
    rosh_chodesh: false,
    chanukah: false,
    purim: false,
    yom_tov: false,
    rosh_hashanah: false,
    sukkot: false,
    yaale_veyavo: false,
    yaaleVeyavoPhrase: '',
    useMigdol: false,
    badges: []
  }

  if (mode === 'weekday') {
    ctx.weekday = true
    return ctx
  }

  if (mode === 'shabbat') {
    ctx.shabbat = true
    ctx.festive = true
    ctx.useMigdol = true
    ctx.badges.push('שבת • רצה')
    return ctx
  }

  if (mode === 'rosh_chodesh') {
    ctx.rosh_chodesh = true
    ctx.festive = true
    ctx.yaale_veyavo = true
    ctx.yaaleVeyavoPhrase = 'רֹאשׁ הַחֹדֶשׁ הַזֶּה'
    ctx.useMigdol = true
    ctx.badges.push('ראש חודש • יעלה ויבוא')
    return ctx
  }

  if (mode === 'chanukah') {
    ctx.chanukah = true
    ctx.festive = true
    ctx.badges.push('חנוכה • על הנסים')
    return ctx
  }

  if (mode === 'purim') {
    ctx.purim = true
    ctx.festive = true
    ctx.badges.push('פורים • על הנסים')
    return ctx
  }

  // Automatic calculation based on date (Israel schedule by default)
  const m = hDate.month
  const d = hDate.day

  const isShabbat = dayOfWeek === 6
  const isRoshHashanah = m === 7 && (d === 1 || d === 2)
  const isYomKippur = m === 7 && d === 10
  const isSukkot = m === 7 && d >= 15 && d <= 21
  const isSheminiAtzeret = m === 7 && d === 22
  const isPesach = m === 1 && d >= 15 && d <= 21
  const isShavuot = m === 3 && d === 6

  const isRoshChodesh = (d === 30 || d === 1) && !isRoshHashanah

  const kislevLen = lastDayOfHebrewMonth(hDate.year, 9)
  const tevetEndDay = kislevLen === 29 ? 3 : 2
  const isChanukah = (m === 9 && d >= 25) || (m === 10 && d <= tevetEndDay)

  const purimMonth = hDate.isLeap ? 13 : 12
  const isPurim = m === purimMonth && d === 14

  const isYomTov =
    isRoshHashanah ||
    (m === 7 && d === 15) ||
    isSheminiAtzeret ||
    (m === 1 && (d === 15 || d === 21)) ||
    isShavuot

  ctx.shabbat = isShabbat
  ctx.rosh_chodesh = isRoshChodesh
  ctx.chanukah = isChanukah
  ctx.purim = isPurim
  ctx.yom_tov = isYomTov
  ctx.rosh_hashanah = isRoshHashanah
  ctx.sukkot = isSukkot

  if (isRoshHashanah) {
    ctx.yaale_veyavo = true
    ctx.yaaleVeyavoPhrase = 'הַזִּכָּרוֹן הַזֶּה'
  } else if (isYomKippur) {
    ctx.yaale_veyavo = true
    ctx.yaaleVeyavoPhrase = 'הַכִּפּוּרִים הַזֶּה'
  } else if (isSukkot) {
    ctx.yaale_veyavo = true
    ctx.yaaleVeyavoPhrase = 'חַג הַסֻּכּוֹת הַזֶּה'
  } else if (isSheminiAtzeret) {
    ctx.yaale_veyavo = true
    ctx.yaaleVeyavoPhrase = 'שְׁמִינִי עֲצֶרֶת הַחַג הַזֶּה'
  } else if (isPesach) {
    ctx.yaale_veyavo = true
    ctx.yaaleVeyavoPhrase = 'חַג הַמַּצּוֹת הַזֶּה'
  } else if (isShavuot) {
    ctx.yaale_veyavo = true
    ctx.yaaleVeyavoPhrase = 'חַג הַשָּׁבֻעוֹת'
  } else if (isRoshChodesh) {
    ctx.yaale_veyavo = true
    ctx.yaaleVeyavoPhrase = 'רֹאשׁ הַחֹדֶשׁ הַזֶּה'
  }

  ctx.festive =
    isShabbat ||
    isRoshChodesh ||
    isYomTov ||
    isChanukah ||
    isPurim ||
    isPesach ||
    isSukkot
  ctx.weekday = !ctx.festive
  ctx.useMigdol = isShabbat || isRoshChodesh || isYomTov || isPesach || isSukkot

  if (isShabbat) ctx.badges.push('שבת • רצה')
  if (isRoshHashanah) ctx.badges.push('ראש השנה • יעלה ויבוא')
  else if (isSukkot) ctx.badges.push('סוכות • יעלה ויבוא')
  else if (isSheminiAtzeret) ctx.badges.push('שמיני עצרת • יעלה ויבוא')
  else if (isPesach) ctx.badges.push('פסח • יעלה ויבוא')
  else if (isShavuot) ctx.badges.push('שבועות • יעלה ויבוא')
  else if (isRoshChodesh) ctx.badges.push('ראש חודש • יעלה ויבוא')
  if (isChanukah) ctx.badges.push('חנוכה • על הנסים')
  if (isPurim) ctx.badges.push('פורים • על הנסים')

  return ctx
}

export function isBlockActive(block, ctx) {
  if (!block.cond) return true
  return Boolean(ctx && ctx[block.cond])
}
