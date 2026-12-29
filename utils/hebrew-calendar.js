// Pure synchronous ES6 Hebrew Calendar & Eretz Yisrael Siddur halachic rules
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

export function daysInGregorianMonth(year, month) {
  if (month === 2) return isGregorianLeapYear(year) ? 29 : 28
  if (month === 4 || month === 6 || month === 9 || month === 11) return 30
  return 31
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

export function addGregorianDays(gDate, deltaDays) {
  let y = gDate.year
  let m = gDate.month
  let d = gDate.day + (deltaDays || 0)

  while (d > daysInGregorianMonth(y, m)) {
    d -= daysInGregorianMonth(y, m)
    m += 1
    if (m > 12) {
      m = 1
      y += 1
    }
  }
  while (d < 1) {
    m -= 1
    if (m < 1) {
      m = 12
      y -= 1
    }
    d += daysInGregorianMonth(y, m)
  }

  return {
    year: y,
    month: m,
    day: d,
    dayOfWeek: mod(gregorianToRD(y, m, d), 7)
  }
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

export function hebrewMonthLength(hYear, hMonth) {
  return lastDayOfHebrewMonth(hYear, hMonth)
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

export function getSiddurContext(gDate, overrideMode, options) {
  const mode = overrideMode || 'auto'
  const opts = options || {}
  const prayerId = opts.prayerId || ''
  const isEveningRollover = Boolean(opts.afterShkiah)
  const purimDay = opts.purimDay === '15' || opts.purimDay === 'both' ? opts.purimDay : '14'
  const inMinyan = typeof opts.minyan === 'boolean' ? opts.minyan : true
  const sickPrayer = Boolean(opts.sickPrayer)

  const rawDow =
    typeof gDate.dayOfWeek === 'number'
      ? gDate.dayOfWeek
      : mod(gregorianToRD(gDate.year, gDate.month, gDate.day), 7)

  const effectiveGDate = isEveningRollover ? addGregorianDays(gDate, 1) : gDate
  const effectiveDow =
    typeof effectiveGDate.dayOfWeek === 'number'
      ? effectiveGDate.dayOfWeek
      : mod(
          gregorianToRD(effectiveGDate.year, effectiveGDate.month, effectiveGDate.day),
          7
        )

  const hDate = gregorianToHebrew(
    effectiveGDate.year,
    effectiveGDate.month,
    effectiveGDate.day
  )
  const hebrewDateStr = formatHebrewDate(hDate)
  const displayDateStr = (isEveningRollover ? 'אור ל־' : '') + hebrewDateStr
  const m = hDate.month
  const d = hDate.day

  // Seasonal rain/wind based on Eretz Yisrael calendar
  const isShacharitPrayer = prayerId === 'shacharit' || prayerId === 'shacharit_4'
  const isDateWinterRain =
    (m === 7 && (d > 22 || (d === 22 && !isShacharitPrayer))) ||
    m >= 8 ||
    (m === 1 && d <= 14) ||
    (m === 1 && d === 15 && isShacharitPrayer)
  const isDateTalUmatar = (m === 8 && d >= 7) || m >= 9 || (m === 1 && d <= 14)

  // Compute Omer count (1..49 from 16 Nisan to 5 Sivan)
  let omerDay = 0
  if (m === 1 && d >= 16) omerDay = d - 15
  else if (m === 2) omerDay = 15 + d
  else if (m === 3 && d <= 5) omerDay = 44 + d

  const ctx = {
    hDate,
    effectiveGDate,
    effectiveDow,
    hebrewDateStr,
    displayDateStr,
    isEveningRollover,
    motzaei_shabbat: rawDow === 6 && isEveningRollover,
    overrideMode: mode,
    purimDay,
    minyan: inMinyan,
    sick_prayer: sickPrayer,
    weekday: false,
    festive: false,
    shabbat: false,
    rosh_chodesh: false,
    chanukah: false,
    purim: false,
    shushan_purim: false,
    pesach: false,
    chol_hamoed_pesach: false,
    shavuot: false,
    yom_tov: false,
    rosh_hashanah: false,
    yom_kippur: false,
    sukkot: false,
    chol_hamoed_sukkot: false,
    shemini_atzeret: false,
    aseret_yemei_teshuva: false,
    fast_day: false,
    tisha_bav: false,
    hoshana_rabbah: false,
    leap_before_nisan: false,
    erev_shabbat: effectiveDow === 5,
    no_mizmor_letoda: false,
    lamenatzeach: false,
    mashiv_haruach: isDateWinterRain,
    morid_hatal: !isDateWinterRain,
    tal_umatar: isDateTalUmatar,
    ten_beracha: !isDateTalUmatar,
    yaale_veyavo: false,
    yaaleVeyavoPhrase: '',
    hallel_full: false,
    hallel_half: false,
    hallel_any: false,
    musaf_rc: false,
    has_musaf: false,
    standalone_musaf: prayerId === 'musaf_rc',
    torah_reading: false,
    avinu_malkeinu: false,
    ledavid_elul: false,
    monday_thursday: false,
    mon_thu: false,
    tachanun: false,
    no_tachanun: false,
    tachanun_long: false,
    omerDay,
    sefirat_haomer: omerDay > 0,
    useMigdol: false,
    dow_0: effectiveDow === 0,
    dow_1: effectiveDow === 1,
    dow_2: effectiveDow === 2,
    dow_3: effectiveDow === 3,
    dow_4: effectiveDow === 4,
    dow_5: effectiveDow === 5,
    dow_6: effectiveDow === 6,
    badges: []
  }

  if (mode === 'weekday') {
    ctx.weekday = true
    ctx.motzaei_shabbat = false
    ctx.tachanun = true
    ctx.no_tachanun = false
    ctx.tachanun_long = effectiveDow === 1 || effectiveDow === 4
    ctx.monday_thursday = effectiveDow === 1 || effectiveDow === 4
    ctx.mon_thu = ctx.monday_thursday
    ctx.torah_reading = ctx.mon_thu
    ctx.no_mizmor_letoda = false
    ctx.lamenatzeach = true
    return ctx
  }

  if (mode === 'shabbat') {
    ctx.shabbat = true
    ctx.festive = true
    ctx.useMigdol = true
    ctx.no_tachanun = true
    ctx.tachanun = false
    ctx.musaf_rc = false
    ctx.has_musaf = true
    ctx.torah_reading = true
    ctx.no_mizmor_letoda = true
    ctx.lamenatzeach = false
    ctx.dow_0 = false
    ctx.dow_1 = false
    ctx.dow_2 = false
    ctx.dow_3 = false
    ctx.dow_4 = false
    ctx.dow_5 = false
    ctx.dow_6 = true
    ctx.erev_shabbat = false
    ctx.badges.push('שבת • רצה')
    return ctx
  }

  if (mode === 'rosh_chodesh') {
    ctx.rosh_chodesh = true
    ctx.festive = true
    ctx.yaale_veyavo = true
    ctx.yaaleVeyavoPhrase = 'רֹאשׁ הַחֹדֶשׁ הַזֶּה'
    ctx.useMigdol = true
    ctx.hallel_half = true
    ctx.hallel_any = true
    ctx.musaf_rc = true
    ctx.has_musaf = true
    ctx.torah_reading = true
    ctx.no_tachanun = true
    ctx.tachanun = false
    ctx.no_mizmor_letoda = false
    ctx.lamenatzeach = false
    ctx.badges.push('ראש חודש • יעלה ויבוא • הלל • מוסף')
    return ctx
  }

  if (mode === 'chanukah') {
    ctx.chanukah = true
    ctx.festive = true
    ctx.mashiv_haruach = true
    ctx.morid_hatal = false
    ctx.tal_umatar = true
    ctx.ten_beracha = false
    ctx.hallel_full = true
    ctx.hallel_any = true
    ctx.torah_reading = true
    ctx.no_tachanun = true
    ctx.tachanun = false
    ctx.lamenatzeach = false
    ctx.badges.push('חנוכה • על הנסים • הלל שלם')
    return ctx
  }

  if (mode === 'purim') {
    ctx.purim = true
    ctx.festive = true
    ctx.mashiv_haruach = true
    ctx.morid_hatal = false
    ctx.tal_umatar = true
    ctx.ten_beracha = false
    ctx.torah_reading = true
    ctx.no_tachanun = true
    ctx.tachanun = false
    ctx.lamenatzeach = false
    ctx.badges.push('פורים • על הנסים')
    return ctx
  }

  if (mode === 'fast_day') {
    ctx.fast_day = true
    ctx.weekday = true
    ctx.tachanun = true
    ctx.no_tachanun = false
    ctx.tachanun_long = effectiveDow === 1 || effectiveDow === 4
    ctx.monday_thursday = effectiveDow === 1 || effectiveDow === 4
    ctx.mon_thu = ctx.monday_thursday
    ctx.torah_reading = true
    ctx.avinu_malkeinu = !(prayerId === 'mincha' && effectiveDow === 5)
    ctx.lamenatzeach = true
    ctx.badges.push('יום תענית • עננו')
    return ctx
  }

  if (mode === 'aseret_yemei_teshuva') {
    ctx.aseret_yemei_teshuva = true
    ctx.weekday = true
    ctx.tachanun = true
    ctx.no_tachanun = false
    ctx.tachanun_long = effectiveDow === 1 || effectiveDow === 4
    ctx.monday_thursday = effectiveDow === 1 || effectiveDow === 4
    ctx.mon_thu = ctx.monday_thursday
    ctx.torah_reading = ctx.mon_thu
    ctx.avinu_malkeinu = !(prayerId === 'mincha' && effectiveDow === 5)
    ctx.ledavid_elul = true
    ctx.lamenatzeach = true
    ctx.no_mizmor_letoda = false
    ctx.badges.push('עשרת ימי תשובה')
    return ctx
  }

  // Automatic calculation based on Eretz Yisrael calendar
  const isShabbat = effectiveDow === 6
  const isRoshHashanah = m === 7 && (d === 1 || d === 2)
  const isYomKippur = m === 7 && d === 10
  const isSukkot = m === 7 && d >= 15 && d <= 21
  const isCholHaMoedSukkot = m === 7 && d >= 16 && d <= 21
  const isSheminiAtzeret = m === 7 && d === 22
  const isPesach = m === 1 && d >= 15 && d <= 21
  const isCholHaMoedPesach = m === 1 && d >= 16 && d <= 20
  const isShavuot = m === 3 && d === 6

  const isRoshChodesh = (d === 30 || d === 1) && !isRoshHashanah

  const kislevLen = lastDayOfHebrewMonth(hDate.year, 9)
  const tevetEndDay = kislevLen === 29 ? 3 : 2
  const isChanukah = (m === 9 && d >= 25) || (m === 10 && d <= tevetEndDay)

  const purimMonth = hDate.isLeap ? 13 : 12
  const isAdar14 = m === purimMonth && d === 14
  const isAdar15 = m === purimMonth && d === 15
  const isPurim = purimDay === '15' ? isAdar15 : purimDay === 'both' ? (isAdar14 || isAdar15) : isAdar14
  const isShushanPurim = isAdar15

  const isAseret = m === 7 && d >= 1 && d <= 10

  // Fast days (deferred to Sunday if falling on Shabbat; Ta'anit Esther advances to Thursday 11 Adar)
  const isTzomGedaliah =
    m === 7 && ((d === 3 && effectiveDow !== 6) || (d === 4 && effectiveDow === 0))
  const isTenTevet = m === 10 && d === 10
  const isTaanitEsther =
    m === purimMonth &&
    ((d === 13 && effectiveDow !== 6) || (d === 11 && effectiveDow === 4))
  const isSeventeenTammuz =
    m === 4 && ((d === 17 && effectiveDow !== 6) || (d === 18 && effectiveDow === 0))
  const isTishaBav =
    m === 5 && ((d === 9 && effectiveDow !== 6) || (d === 10 && effectiveDow === 0))
  const isFastDay =
    isTzomGedaliah ||
    isTenTevet ||
    isTaanitEsther ||
    isSeventeenTammuz ||
    isTishaBav

  const isYomTov =
    isRoshHashanah ||
    isYomKippur ||
    (m === 7 && d === 15) ||
    isSheminiAtzeret ||
    (m === 1 && (d === 15 || d === 21)) ||
    isShavuot

  const isHallelFull =
    isChanukah ||
    isCholHaMoedSukkot ||
    (m === 7 && (d === 15 || d === 22)) ||
    (m === 1 && d === 15) ||
    isShavuot
  const isHallelHalf =
    !isHallelFull &&
    (isRoshChodesh || isCholHaMoedPesach || (m === 1 && d === 21))

  const isErevMinchaSkip =
    prayerId === 'mincha' &&
    (effectiveDow === 5 ||
      (d === 29 && m !== 6) ||
      (m === 9 && d === 24) ||
      (m === purimMonth && d === 13) ||
      (hDate.isLeap && m === 12 && d === 13) ||
      (m === 5 && d === 8) ||
      (m === 11 && d === 14) ||
      (m === 2 && (d === 13 || d === 17)) ||
      (m === 5 && d === 14))

  const isNoTachanun =
    isShabbat ||
    isYomTov ||
    isRoshChodesh ||
    isChanukah ||
    isAdar14 ||
    isAdar15 ||
    m === 1 ||
    (m === 2 && (d === 14 || d === 18)) ||
    (m === 3 && d <= 12) ||
    isTishaBav ||
    (m === 5 && d === 15) ||
    (m === 6 && d === 29) ||
    (m === 7 && d >= 9) ||
    (m === 11 && d === 15) ||
    (hDate.isLeap && m === 12 && (d === 14 || d === 15)) ||
    isErevMinchaSkip

  const isTachanun = !isNoTachanun
  const isNoMizmorLetoda =
    isShabbat ||
    isYomTov ||
    isPesach ||
    (m === 1 && d === 14) ||
    (m === 7 && d === 9)
  const isLamenatzeach =
    !isShabbat &&
    !isYomTov &&
    !isRoshChodesh &&
    !isChanukah &&
    !isAdar14 &&
    !isAdar15 &&
    !(hDate.isLeap && m === 12 && (d === 14 || d === 15)) &&
    !isCholHaMoedPesach &&
    !isCholHaMoedSukkot &&
    !isTishaBav &&
    !(m === 1 && d === 14) &&
    !(m === 7 && d === 9)

  const isMonThu = !isShabbat && !isYomTov && (effectiveDow === 1 || effectiveDow === 4)
  const isHasMusaf =
    isRoshChodesh || isCholHaMoedPesach || isCholHaMoedSukkot || isYomTov || isShabbat
  const isTorahReading =
    isMonThu ||
    isRoshChodesh ||
    isChanukah ||
    isAdar14 ||
    isAdar15 ||
    isFastDay ||
    isCholHaMoedPesach ||
    isCholHaMoedSukkot ||
    isYomTov ||
    isShabbat
  const isErevYk = m === 7 && d === 9
  const isFastNotTb = isFastDay && !isTishaBav
  const isAmBase =
    (isAseret && !isShabbat && !isErevYk && !isYomKippur) || isFastNotTb

  ctx.shabbat = isShabbat
  ctx.rosh_chodesh = isRoshChodesh
  ctx.chanukah = isChanukah
  ctx.purim = isPurim
  ctx.shushan_purim = isShushanPurim
  ctx.pesach = isPesach
  ctx.chol_hamoed_pesach = isCholHaMoedPesach
  ctx.shavuot = isShavuot
  ctx.yom_tov = isYomTov
  ctx.rosh_hashanah = isRoshHashanah
  ctx.yom_kippur = isYomKippur
  ctx.sukkot = isSukkot
  ctx.chol_hamoed_sukkot = isCholHaMoedSukkot
  ctx.shemini_atzeret = isSheminiAtzeret
  ctx.aseret_yemei_teshuva = isAseret
  ctx.fast_day = isFastDay
  ctx.tisha_bav = isTishaBav
  ctx.hoshana_rabbah = m === 7 && d === 21
  ctx.leap_before_nisan = Boolean(
    hDate.isLeap && ((m === 7 && d === 30) || (m >= 8 && m <= 12) || (m === 13 && d === 1))
  )
  ctx.no_mizmor_letoda = isNoMizmorLetoda
  ctx.lamenatzeach = isLamenatzeach
  ctx.hallel_full = isHallelFull
  ctx.hallel_half = isHallelHalf
  ctx.hallel_any = isHallelFull || isHallelHalf
  ctx.musaf_rc = isRoshChodesh && !isShabbat
  ctx.has_musaf = isHasMusaf
  ctx.torah_reading = isTorahReading
  ctx.avinu_malkeinu = isAmBase && !(prayerId === 'mincha' && effectiveDow === 5)
  ctx.ledavid_elul = m === 6 || (m === 7 && d <= 21)
  ctx.monday_thursday = isMonThu
  ctx.mon_thu = isMonThu
  ctx.no_tachanun = isNoTachanun
  ctx.tachanun = isTachanun
  ctx.tachanun_long = isTachanun && (effectiveDow === 1 || effectiveDow === 4)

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
    ctx.yaaleVeyavoPhrase = 'חַג הַשָּׁבֻעוֹת הַזֶּה'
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
  if (isChanukah && isRoshChodesh) {
    ctx.badges.push('חנוכה ור״ח • על הנסים • הלל שלם • מוסף')
  } else if (isChanukah) {
    ctx.badges.push('חנוכה • על הנסים • הלל שלם')
  } else if (isRoshChodesh) {
    ctx.badges.push('ראש חודש • יעלה ויבוא • חצי הלל • מוסף')
  }
  if (isRoshHashanah) ctx.badges.push('ראש השנה • יעלה ויבוא')
  else if (isYomKippur) ctx.badges.push('יום הכיפורים • יעלה ויבוא')
  else if (isSukkot) ctx.badges.push('סוכות • הלל שלם • יעלה ויבוא')
  else if (isSheminiAtzeret) ctx.badges.push('שמיני עצרת • הלל שלם • יעלה ויבוא')
  else if (isPesach) ctx.badges.push('פסח • הלל • יעלה ויבוא')
  else if (isShavuot) ctx.badges.push('שבועות • הלל שלם • יעלה ויבוא')
  if (isPurim && isAdar15) ctx.badges.push('שושן פורים • על הנסים')
  else if (isPurim) ctx.badges.push('פורים • על הנסים')
  else if (isAdar15) ctx.badges.push('שושן פורים • א״א תחנון')
  else if (isAdar14) ctx.badges.push('פורים דפרזים • א״א תחנון')
  if (isAseret && !isRoshHashanah && !isYomKippur) {
    ctx.badges.push('עשרת ימי תשובה')
  }
  if (isFastDay) ctx.badges.push('יום תענית • עננו')
  if (ctx.motzaei_shabbat) ctx.badges.push('מוצאי שבת • אתה חוננתנו')

  return ctx
}

export function getBirkatContext(gDate, overrideMode, options) {
  return getSiddurContext(gDate, overrideMode, options)
}

export function isBlockActive(block, ctx) {
  if (!block || !block.cond) return true
  const cond = String(block.cond)
  const orBranches = cond.split('|')
  for (let o = 0; o < orBranches.length; o++) {
    const branch = orBranches[o].trim()
    if (!branch) continue
    const andTerms = branch.split('&')
    let branchOk = true
    for (let a = 0; a < andTerms.length; a++) {
      const term = andTerms[a].trim()
      if (!term) continue
      const ok =
        term.charAt(0) === '!'
          ? !ctx || !ctx[term.slice(1)]
          : Boolean(ctx && ctx[term])
      if (!ok) {
        branchOk = false
        break
      }
    }
    if (branchOk) return true
  }
  return false
}
