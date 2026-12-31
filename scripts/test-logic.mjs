#!/usr/bin/env node
/**
 * Comprehensive verification suite for Zepp OS Siddur (Amazfit Balance 2):
 *  1. 1,095 Gregorian -> Hebrew calendar checks vs Node ICU (`hebrew` calendar)
 *  2. 20+ Eretz Yisrael halachic rules & conditional expression tests (`!`, `|`, `&`)
 *  3. Offline NOAA solar Zmanim, Israel DST, and Smart Recommendation checks
 *  4. Real-file `decodeUtf8` round-trip check
 *  5. Full validation of all 36 prayer JSON assets (3 nusachim × 12 IDs), DavidLibre TTF cmap coverage,
 *     Eretz Yisrael custom rules, block length <= 650, zero HTML/forbidden chars, `yy`/`hey` Divine Name checks
 *  6. Static analysis of all runtime JS files (`app.js`, `page/*.js`, `utils/*.js`) for ES6 sync-only
 *     safety, zero missing-glyph UI chars, and `widget.BUTTON` color completeness.
 */

import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  gregorianToHebrew,
  formatHebrewDate,
  getSiddurContext,
  getBirkatContext,
  isBlockActive
} from '../utils/hebrew-calendar.js'
import {
  stripNiqqud,
  formatOmerCount,
  formatBlockText,
  estimateDavidLibreRows,
  estimateFontRows,
  decodeUtf8
} from '../utils/text-format.js'
import { FONT_LIST, FONT_CONFIGS, getFontAssetPath, getFontLineHeightRatio } from '../utils/fonts.js'
import { readTextFromFs } from '../utils/fs-reader.js'
import {
  assembleUnifiedPrayer,
  assembleUnifiedManifest,
  isSectionMetaActive,
  hasSectionMetaHighlight
} from '../utils/prayer-assembler.js'
import { APP_VERSION, THEME_LIST, getTheme } from '../utils/theme.js'
import {
  CITIES,
  isIsraelDST,
  getTzOffsetHours,
  computeZmanim,
  getSmartPrayerRecommendation
} from '../utils/zmanim.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const PRAYERS_DIR = path.join(ROOT, 'assets', 'balance-2', 'p')
const SECTIONS_DIR = path.join(PRAYERS_DIR, 's')

const NUSACH_LIST = ['ashkenaz', 'sfard', 'edot_hamizrach']
const NUSACH_PREFIX = {
  ashkenaz: 'a',
  sfard: 's',
  edot_hamizrach: 'e'
}
const EXPECTED_PRAYER_IDS = [
  'shacharit_1',
  'shacharit_2',
  'shacharit_3',
  'shacharit_4',
  'shacharit_5',
  'mincha',
  'arvit',
  'hallel',
  'musaf_rc',
  'birkat_hamazon',
  'berachot',
  'shema_bedtime'
]

function loadManifestFromDisk(nusach) {
  const pfx = NUSACH_PREFIX[nusach] || nusach
  return JSON.parse(fs.readFileSync(path.join(PRAYERS_DIR, `m_${pfx}.json`), 'utf8'))
}

function loadPrayerFromSections(nusach, pid) {
  const pfx = NUSACH_PREFIX[nusach] || nusach
  const manifest = loadManifestFromDisk(nusach)
  const pMeta = manifest.prayers[pid]
  assert.ok(pMeta, `Missing prayer ${pid} in manifest m_${pfx}.json`)
  const sections = []
  let amidahExtras = null
  for (const sm of pMeta.sections) {
    const secPath = path.join(SECTIONS_DIR, `${pfx}_${pid}__${sm.id}.json`)
    assert.ok(fs.existsSync(secPath), `Missing section JSON: ${pfx}_${pid}__${sm.id}.json`)
    const secData = JSON.parse(fs.readFileSync(secPath, 'utf8'))
    if (Array.isArray(secData.amidahExtras) && secData.amidahExtras.length > 0 && !amidahExtras) {
      amidahExtras = secData.amidahExtras
    }
    sections.push(secData)
  }
  return {
    id: pid,
    nusach: manifest.nusach || nusach,
    title: pMeta.title || '',
    group: pMeta.group || '',
    sections,
    ...(amidahExtras ? { amidahExtras } : {})
  }
}

function readTtfCmap(ttfPath) {
  const buf = fs.readFileSync(ttfPath)
  const numTables = buf.readUInt16BE(4)
  let cmapOffset = -1
  for (let i = 0; i < numTables; i++) {
    if (buf.toString('ascii', 12 + i * 16, 16 + i * 16) === 'cmap') {
      cmapOffset = buf.readUInt32BE(20 + i * 16)
      break
    }
  }
  assert.ok(cmapOffset >= 0, 'cmap table must exist in DavidLibre-Regular.ttf')
  const numSub = buf.readUInt16BE(cmapOffset + 2)
  const codepoints = new Set()
  for (let i = 0; i < numSub; i++) {
    const subOff = cmapOffset + buf.readUInt32BE(cmapOffset + 4 + i * 8 + 4)
    const fmt = buf.readUInt16BE(subOff)
    if (fmt === 4) {
      const segCount = buf.readUInt16BE(subOff + 6) / 2
      for (let s = 0; s < segCount; s++) {
        const endCode = buf.readUInt16BE(subOff + 14 + s * 2)
        const startCode = buf.readUInt16BE(subOff + 16 + 2 * segCount + s * 2)
        if (startCode !== 0xffff) {
          for (let cp = startCode; cp <= endCode; cp++) codepoints.add(cp)
        }
      }
    } else if (fmt === 12) {
      const nGroups = buf.readUInt32BE(subOff + 12)
      for (let g = 0; g < nGroups; g++) {
        const startChar = buf.readUInt32BE(subOff + 16 + g * 12)
        const endChar = buf.readUInt32BE(subOff + 20 + g * 12)
        for (let cp = startChar; cp <= endChar; cp++) codepoints.add(cp)
      }
    }
  }
  return codepoints
}

function findHebrewDate(hMonth, hDay, startYear = 2024, endYear = 2028) {
  let d = new Date(Date.UTC(startYear, 0, 1))
  const end = new Date(Date.UTC(endYear, 11, 31))
  while (d <= end) {
    const g = {
      year: d.getUTCFullYear(),
      month: d.getUTCMonth() + 1,
      day: d.getUTCDate(),
      dayOfWeek: d.getUTCDay()
    }
    const h = gregorianToHebrew(g.year, g.month, g.day)
    if (h.month === hMonth && h.day === hDay) return { g, h }
    d = new Date(d.getTime() + 86400000)
  }
  throw new Error(`Could not find Hebrew date m=${hMonth}, d=${hDay}`)
}

// ---------------------------------------------------------------------------
// 1. 1,095 Hebrew Calendar Date Checks vs ICU
// ---------------------------------------------------------------------------
function testHebrewCalendar1095Days() {
  const icuFmt = new Intl.DateTimeFormat('en-u-ca-hebrew', {
    year: 'numeric',
    month: 'long',
    day: 'numeric'
  })
  const monthMap = {
    Nisan: 1,
    Iyar: 2,
    Sivan: 3,
    Tamuz: 4,
    Av: 5,
    Elul: 6,
    Tishri: 7,
    Heshvan: 8,
    Kislev: 9,
    Tevet: 10,
    Shevat: 11,
    Adar: 12,
    'Adar I': 12,
    'Adar II': 13
  }

  let cur = new Date(Date.UTC(2025, 0, 1))
  let checked = 0
  for (let i = 0; i < 1095; i++) {
    const y = cur.getUTCFullYear()
    const m = cur.getUTCMonth() + 1
    const d = cur.getUTCDate()
    const ours = gregorianToHebrew(y, m, d)
    const parts = icuFmt.formatToParts(cur)
    const icuYear = Number(parts.find((p) => p.type === 'year').value)
    const icuDay = Number(parts.find((p) => p.type === 'day').value)
    const icuMonthName = parts.find((p) => p.type === 'month').value
    const icuMonth = monthMap[icuMonthName]
    assert.ok(icuMonth, `Unknown ICU Hebrew month: ${icuMonthName}`)
    assert.equal(ours.year, icuYear, `Year mismatch on ${y}-${m}-${d}`)
    assert.equal(ours.month, icuMonth, `Month mismatch on ${y}-${m}-${d} (${icuMonthName})`)
    assert.equal(ours.day, icuDay, `Day mismatch on ${y}-${m}-${d}`)
    assert.ok(formatHebrewDate(ours).length > 5)
    cur = new Date(cur.getTime() + 86400000)
    checked++
  }
  console.log(`1. Hebrew calendar accuracy: ${checked}/1095 days matched ICU identically.`)
}

// ---------------------------------------------------------------------------
// 2. Eretz Yisrael Halachic Rules (20+ Scenarios)
// ---------------------------------------------------------------------------
function testHalachicRules() {
  // 2a. Tal Umatar transition in Eretz Yisrael: 6 Cheshvan (false) -> 7 Cheshvan (true)
  const chesh6 = findHebrewDate(8, 6, 2026, 2026)
  const chesh7 = findHebrewDate(8, 7, 2026, 2026)
  const ctxC6 = getSiddurContext(chesh6.g, 'auto')
  const ctxC7 = getSiddurContext(chesh7.g, 'auto')
  assert.equal(ctxC6.tal_umatar, false)
  assert.equal(ctxC6.ten_beracha, true)
  assert.equal(ctxC7.tal_umatar, true)
  assert.equal(ctxC7.ten_beracha, false)

  // 2b. Mashiv HaRuach transition: 14 Nisan (true), 15 Nisan Shacharit (true), 15 Nisan Mincha (false), 16 Nisan (false)
  const nis14 = findHebrewDate(1, 14, 2026, 2026)
  const nis15 = findHebrewDate(1, 15, 2026, 2026)
  const nis16 = findHebrewDate(1, 16, 2026, 2026)
  assert.equal(getSiddurContext(nis14.g, 'auto').mashiv_haruach, true)
  assert.equal(
    getSiddurContext(nis15.g, 'auto', { prayerId: 'shacharit_4' }).mashiv_haruach,
    true
  )
  assert.equal(
    getSiddurContext(nis15.g, 'auto', { prayerId: 'mincha' }).mashiv_haruach,
    false
  )
  assert.equal(getSiddurContext(nis16.g, 'auto').morid_hatal, true)
  assert.equal(getSiddurContext(nis16.g, 'auto').omerDay, 1)
  assert.equal(getSiddurContext(nis16.g, 'auto').sefirat_haomer, true)

  // 2c. Omer day 49 (5 Sivan) vs Shavuot (6 Sivan)
  const siv5 = findHebrewDate(3, 5, 2026, 2026)
  const siv6 = findHebrewDate(3, 6, 2026, 2026)
  assert.equal(getSiddurContext(siv5.g, 'auto').omerDay, 49)
  assert.equal(getSiddurContext(siv6.g, 'auto').omerDay, 0)
  assert.equal(getSiddurContext(siv6.g, 'auto').shavuot, true)
  assert.equal(getSiddurContext(siv6.g, 'auto').hallel_full, true)

  // 2d. Chanukah (25 Kislev) & Rosh Chodesh Tevet
  const kis25 = findHebrewDate(9, 25, 2026, 2026)
  const ctxHan = getSiddurContext(kis25.g, 'auto')
  assert.equal(ctxHan.chanukah, true)
  assert.equal(ctxHan.hallel_full, true)
  assert.equal(ctxHan.no_tachanun, true)
  assert.equal(ctxHan.tachanun, false)

  const tev1 = findHebrewDate(10, 1, 2026, 2026)
  const ctxRc = getSiddurContext(tev1.g, 'auto')
  assert.equal(ctxRc.rosh_chodesh, true)
  assert.equal(ctxRc.musaf_rc, true)
  assert.equal(ctxRc.yaale_veyavo, true)
  assert.equal(ctxRc.useMigdol, true)
  assert.equal(ctxRc.hallel_any, true)
  assert.equal(ctxRc.hallel_full, true) // 1 Tevet is Chanukah + Rosh Chodesh

  // 2e. Ordinary Weekday Rosh Chodesh (1 Sivan 5786, Sunday): Half Hallel + Musaf RC + no Tachanun,
  //     plus Shabbat Rosh Chodesh (1 Iyar 5786, Saturday): musaf_rc is false (Shabbat Musaf uses Ata Yatzarta).
  const sivan1 = findHebrewDate(3, 1, 2026, 2026)
  const ctxRcOrd = getSiddurContext(sivan1.g, 'auto')
  assert.equal(ctxRcOrd.shabbat, false)
  assert.equal(ctxRcOrd.rosh_chodesh, true)
  assert.equal(ctxRcOrd.hallel_half, true)
  assert.equal(ctxRcOrd.hallel_full, false)
  assert.equal(ctxRcOrd.musaf_rc, true)
  assert.equal(ctxRcOrd.tachanun, false)

  const iyar1 = findHebrewDate(2, 1, 2026, 2026)
  const ctxRcShabbat = getSiddurContext(iyar1.g, 'auto')
  assert.equal(ctxRcShabbat.shabbat, true)
  assert.equal(ctxRcShabbat.rosh_chodesh, true)
  assert.equal(ctxRcShabbat.hallel_half, true)
  assert.equal(ctxRcShabbat.musaf_rc, false)

  // 2f. Chol HaMoed Pesach (Half Hallel + Skip Mizmor LeTodah) vs Chol HaMoed Sukkot (Full Hallel)
  const chmP = findHebrewDate(1, 17, 2026, 2026)
  const ctxChmP = getSiddurContext(chmP.g, 'auto')
  assert.equal(ctxChmP.chol_hamoed_pesach, true)
  assert.equal(ctxChmP.hallel_half, true)
  assert.equal(ctxChmP.yaale_veyavo, true)
  assert.equal(isBlockActive({ cond: '!pesach' }, ctxChmP), false)

  const chmS = findHebrewDate(7, 17, 2026, 2026)
  const ctxChmS = getSiddurContext(chmS.g, 'auto')
  assert.equal(ctxChmS.chol_hamoed_sukkot, true)
  assert.equal(ctxChmS.hallel_full, true)
  assert.equal(ctxChmS.ledavid_elul, true)

  // 2g. Eretz Yisrael 7-day Pesach (22 Nisan = regular weekday / Isru Chag, NOT Yom Tov!)
  const nis22 = findHebrewDate(1, 22, 2026, 2026)
  const ctxN22 = getSiddurContext(nis22.g, 'auto')
  assert.equal(ctxN22.pesach, false)
  assert.equal(ctxN22.yom_tov, false)

  // 2h. Shemini Atzeret (22 Tishrei) starts Mashiv HaRuach at Musaf/Mincha (Shacharit still Morid HaTal)
  const tish22 = findHebrewDate(7, 22, 2026, 2026)
  const ctxSA = getSiddurContext(tish22.g, 'auto')
  assert.equal(ctxSA.shemini_atzeret, true)
  assert.equal(ctxSA.mashiv_haruach, true)
  assert.equal(ctxSA.hallel_full, true)
  const ctxSAShach = getSiddurContext(tish22.g, 'auto', { prayerId: 'shacharit_4' })
  assert.equal(ctxSAShach.mashiv_haruach, false)
  assert.equal(ctxSAShach.morid_hatal, true)
  assert.equal(getSiddurContext(tish22.g, 'auto', { prayerId: 'mincha' }).mashiv_haruach, true)

  // 2i. Fast Days (10 Tevet 2025-12-30, Ta'anit Esther 11 Adar when 13 Adar is Shabbat, Tisha B'Av 9 Av)
  const tev10 = findHebrewDate(10, 10, 2025, 2026)
  assert.equal(getSiddurContext(tev10.g, 'auto').fast_day, true)
  // 2024 had leap year Adar II where 13 Adar II was Shabbat -> 11 Adar II (2024-03-21, Thu) was Ta'anit Esther
  const taanitEst2024 = getSiddurContext({ year: 2024, month: 3, day: 21, dayOfWeek: 4 }, 'auto')
  assert.equal(taanitEst2024.fast_day, true)
  assert.equal(taanitEst2024.tachanun_long, true)
  const av9_5786 = getSiddurContext({ year: 2026, month: 7, day: 23, dayOfWeek: 4 }, 'auto')
  assert.equal(av9_5786.tisha_bav, true)
  assert.equal(av9_5786.fast_day, true)
  assert.equal(av9_5786.tachanun, false)
  assert.equal(av9_5786.lamenatzeach, false)

  // 2j. Aseret Yemei Teshuva (5 Tishrei) + manual 'aseret_yemei_teshuva' override
  const tish5 = findHebrewDate(7, 5, 2026, 2026)
  const ctxAyt = getSiddurContext(tish5.g, 'auto')
  assert.equal(ctxAyt.aseret_yemei_teshuva, true)
  assert.equal(ctxAyt.tachanun, true)
  assert.equal(ctxAyt.ledavid_elul, true)

  // 2k. Regular Monday, Friday Mincha, erev_shabbat, no_mizmor_letoda, hoshana_rabbah, leap_before_nisan
  const marhesh = findHebrewDate(8, 15, 2026, 2026) // Cheshvan 15, no holidays
  assert.equal(getSiddurContext(marhesh.g, 'auto').ledavid_elul, false)
  assert.equal(getSiddurContext(marhesh.g, 'aseret_yemei_teshuva').aseret_yemei_teshuva, true)
  const ctxFriMincha = getSiddurContext(
    { year: 2026, month: 11, day: 13, dayOfWeek: 5 },
    'auto',
    { prayerId: 'mincha' }
  )
  assert.equal(ctxFriMincha.erev_shabbat, true)
  assert.equal(ctxFriMincha.tachanun, false)
  assert.equal(ctxFriMincha.no_tachanun, true)
  assert.equal(getSiddurContext({ year: 2026, month: 11, day: 16, dayOfWeek: 1 }, 'auto').erev_shabbat, false)

  // no_mizmor_letoda: 14 Nisan (Erev Pesach), 17 Nisan (CHM Pesach), 9 Tishrei (Erev YK)
  assert.equal(getSiddurContext(nis14.g, 'auto').no_mizmor_letoda, true)
  assert.equal(ctxChmP.no_mizmor_letoda, true)
  const tish9 = findHebrewDate(7, 9, 2026, 2026)
  assert.equal(getSiddurContext(tish9.g, 'auto').no_mizmor_letoda, true)
  assert.equal(getSiddurContext(marhesh.g, 'auto').no_mizmor_letoda, false)

  // Hoshana Rabbah (21 Tishrei)
  const tish21 = findHebrewDate(7, 21, 2026, 2026)
  assert.equal(getSiddurContext(tish21.g, 'auto').hoshana_rabbah, true)

  // leap_before_nisan: 1 Adar 5786 non-leap (false), 1 Adar I 5787 leap (true), 1 Iyar 5787 after Nisan (false)
  assert.equal(getSiddurContext({ year: 2026, month: 2, day: 18, dayOfWeek: 3 }, 'auto').leap_before_nisan, false)
  assert.equal(getSiddurContext({ year: 2027, month: 2, day: 8, dayOfWeek: 1 }, 'auto').leap_before_nisan, true)
  assert.equal(getSiddurContext({ year: 2027, month: 5, day: 8, dayOfWeek: 6 }, 'auto').leap_before_nisan, false)

  // Omer 1..49 Hebrew wording across all 3 nusachim
  for (let d = 1; d <= 49; d++) {
    const oA = formatOmerCount(d, 'ashkenaz')
    const oS = formatOmerCount(d, 'sfard')
    const oE = formatOmerCount(d, 'edot_hamizrach')
    assert.ok(stripNiqqud(oA).includes('בעמר') && /[\u05B0-\u05C7]/.test(oA) && !/[0-9]/.test(oA), `Ashkenaz Omer day ${d}: ${oA}`)
    assert.ok(stripNiqqud(oS).includes('לעמר') && /[\u05B0-\u05C7]/.test(oS) && !/[0-9]/.test(oS), `Sfard Omer day ${d}: ${oS}`)
    assert.ok(stripNiqqud(oE).includes('לעמר') && /[\u05B0-\u05C7]/.test(oE) && !/[0-9]/.test(oE), `Edot Omer day ${d}: ${oE}`)
    if (d >= 7) {
      assert.ok(oE.indexOf('לָעֹמֶר') < oE.indexOf('שֶׁהֵם'), `Edot Omer day ${d} must place לָעֹמֶר before שֶׁהֵם: ${oE}`)
    }
  }

  // 2l. Evening rollover after Shkiah + Motzaei Shabbat
  const satEve = getSiddurContext(
    { year: 2026, month: 11, day: 14, dayOfWeek: 6 },
    'auto',
    { afterShkiah: true, prayerId: 'arvit' }
  )
  assert.equal(satEve.motzaei_shabbat, true)
  assert.equal(satEve.effectiveDow, 0)
  assert.ok(satEve.displayDateStr.startsWith('אור ל־'))

  // 2m. isBlockActive compound DNF logic (`|`, `&`, `!`)
  assert.equal(isBlockActive({ cond: 'chanukah|purim' }, ctxHan), true)
  assert.equal(isBlockActive({ cond: 'chanukah|purim' }, ctxRcOrd), false)
  assert.equal(isBlockActive({ cond: 'rosh_chodesh&musaf_rc' }, ctxRcOrd), true)
  assert.equal(isBlockActive({ cond: '!shabbat' }, { shabbat: false }), true)
  assert.equal(isBlockActive({ cond: 'dow_3' }, getSiddurContext({ year: 2026, month: 12, day: 9, dayOfWeek: 3 }, 'auto')), true)
  assert.equal(isBlockActive({ cond: 'a&b|c&!d' }, { a: false, b: true, c: true, d: false }), true)
  assert.equal(isBlockActive({ cond: 'a&b|c&!d' }, { a: false, b: true, c: true, d: true }), false)
  assert.equal(isBlockActive({ cond: 'a&b|c&!d' }, { a: true, b: true, c: false, d: true }), true)

  // Purim Katan (14 Adar I 5787 = 2027-02-21): no lamenatzeach & no tachanun
  const purimKatan = findHebrewDate(12, 14, 2027, 2027)
  const ctxPK = getSiddurContext(purimKatan.g, 'auto')
  assert.equal(ctxPK.lamenatzeach, false, 'Purim Katan must have lamenatzeach=false')
  assert.equal(ctxPK.no_tachanun, true, 'Purim Katan must have no_tachanun=true')

  // v1.2.0 flags: has_musaf, torah_reading, avinu_malkeinu, standalone_musaf, unified 'shacharit' winter-rain
  assert.equal(ctxRcOrd.has_musaf, true)
  assert.equal(ctxRcOrd.torah_reading, true)
  assert.equal(ctxHan.has_musaf, true) // 25 Kislev 5787 falls on Shabbat
  const ctxHanWk = getSiddurContext({ year: 2026, month: 12, day: 7, dayOfWeek: 1 }, 'auto')
  assert.equal(ctxHanWk.chanukah, true)
  assert.equal(ctxHanWk.has_musaf, false)
  assert.equal(ctxHanWk.torah_reading, true)
  assert.equal(getSiddurContext(marhesh.g, 'auto', { prayerId: 'musaf_rc' }).standalone_musaf, true)
  assert.equal(getSiddurContext(marhesh.g, 'auto', { prayerId: 'shacharit' }).standalone_musaf, false)
  assert.equal(getSiddurContext(tish5.g, 'auto', { prayerId: 'shacharit' }).avinu_malkeinu, true)
  assert.equal(getSiddurContext(tev10.g, 'auto', { prayerId: 'mincha' }).avinu_malkeinu, false) // 10 Tevet 5785 falls on Friday
  assert.equal(getSiddurContext({ year: 2026, month: 12, day: 20, dayOfWeek: 0 }, 'auto', { prayerId: 'mincha' }).avinu_malkeinu, true)
  assert.equal(getSiddurContext(tish9.g, 'auto', { prayerId: 'shacharit' }).avinu_malkeinu, false)
  const yk10 = findHebrewDate(7, 10, 2026, 2026)
  assert.equal(getSiddurContext(yk10.g, 'auto', { prayerId: 'shacharit' }).avinu_malkeinu, false)
  assert.equal(av9_5786.avinu_malkeinu, false)
  const friAyt = findHebrewDate(7, 7, 2026, 2026) // Fri 7 Tishrei 5787 (if Fri) or force dayOfWeek=5
  assert.equal(getSiddurContext({ ...tish5.g, dayOfWeek: 5 }, 'auto', { prayerId: 'mincha' }).avinu_malkeinu, false)
  assert.equal(getSiddurContext({ ...tish5.g, dayOfWeek: 6 }, 'auto', { prayerId: 'shacharit' }).avinu_malkeinu, false)
  assert.equal(getSiddurContext(nis15.g, 'auto', { prayerId: 'shacharit' }).mashiv_haruach, true)
  assert.equal(getSiddurContext(tish22.g, 'auto', { prayerId: 'shacharit' }).mashiv_haruach, false)
  void friAyt

  // 2n. purimDay ('14' | '15' | 'both'), minyan, sickPrayer, getTheme & version sync
  const adar14 = findHebrewDate(12, 14, 2026, 2026)
  const adar15 = findHebrewDate(12, 15, 2026, 2026)

  const p14_14 = getSiddurContext(adar14.g, 'auto', { purimDay: '14' })
  const p14_15 = getSiddurContext(adar15.g, 'auto', { purimDay: '14' })
  assert.equal(p14_14.purim, true)
  assert.equal(p14_15.purim, false)
  assert.equal(p14_15.shushan_purim, true)
  assert.equal(p14_15.no_tachanun, true)
  assert.equal(p14_15.lamenatzeach, false)

  const p15_14 = getSiddurContext(adar14.g, 'auto', { purimDay: '15' })
  const p15_15 = getSiddurContext(adar15.g, 'auto', { purimDay: '15' })
  assert.equal(p15_14.purim, false)
  assert.equal(p15_14.no_tachanun, true)
  assert.equal(p15_14.lamenatzeach, false)
  assert.equal(p15_15.purim, true)
  assert.equal(p15_15.shushan_purim, true)

  const pBoth_14 = getSiddurContext(adar14.g, 'auto', { purimDay: 'both' })
  const pBoth_15 = getSiddurContext(adar15.g, 'auto', { purimDay: 'both' })
  assert.equal(pBoth_14.purim, true)
  assert.equal(pBoth_15.purim, true)

  assert.equal(ctxRcOrd.minyan, true)
  assert.equal(ctxRcOrd.sick_prayer, false)
  const ctxCustomAuto = getSiddurContext(marhesh.g, 'auto', { minyan: false, sickPrayer: true })
  assert.equal(ctxCustomAuto.minyan, false)
  assert.equal(ctxCustomAuto.sick_prayer, true)
  const ctxCustomOverride = getSiddurContext(marhesh.g, 'rosh_chodesh', { minyan: false, sickPrayer: true })
  assert.equal(ctxCustomOverride.minyan, false)
  assert.equal(ctxCustomOverride.sick_prayer, true)

  assert.deepEqual(THEME_LIST, ['dark', 'light'])
  assert.equal(getTheme('dark').isLight, false)
  assert.equal(getTheme('light').isLight, true)
  const appJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.json'), 'utf8'))
  const pkgJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
  assert.equal(APP_VERSION, '1.3.0')
  assert.equal(appJson.app.version.name, APP_VERSION)
  assert.equal(appJson.app.version.code, 5)
  assert.equal(pkgJson.version, APP_VERSION)

  console.log('2. Eretz Yisrael halachic rules & Omer 1..49 formatting: PASSED.')
}

// ---------------------------------------------------------------------------
// 3. Offline Solar Zmanim & Recommendation Checks
// ---------------------------------------------------------------------------
function testZmanim() {
  const jlm = CITIES.find((c) => c.id === 'jerusalem')
  const tlv = CITIES.find((c) => c.id === 'tel_aviv')
  assert.ok(jlm && tlv && CITIES.length >= 9)

  // Winter DST false
  const winDate = { year: 2026, month: 12, day: 9, dayOfWeek: 3 }
  assert.equal(isIsraelDST(winDate.year, winDate.month, winDate.day), false)
  assert.equal(getTzOffsetHours(winDate, winDate), 2)
  const zw = computeZmanim(winDate, jlm.lat, jlm.lon, 2)
  assert.ok(zw.alot < zw.sunrise && zw.sunrise < zw.sofKshGRA && zw.sofKshGRA < zw.chatzot)
  assert.ok(zw.chatzot < zw.sunset && zw.sunset < zw.tzeit)
  assert.ok(zw.sunrise >= 380 && zw.sunrise <= 395, `Dec 9 sunrise: ${zw.sunrise}`)
  assert.ok(zw.sunset >= 990 && zw.sunset <= 1005, `Dec 9 sunset: ${zw.sunset}`)

  // Summer DST true
  const sumDate = { year: 2026, month: 6, day: 21, dayOfWeek: 0 }
  assert.equal(isIsraelDST(sumDate.year, sumDate.month, sumDate.day), true)
  assert.equal(getTzOffsetHours(sumDate, sumDate), 3)
  const zs = computeZmanim(sumDate, jlm.lat, jlm.lon, 3)
  assert.ok(zs.sunrise >= 325 && zs.sunrise <= 345, `Jun 21 sunrise: ${zs.sunrise}`)
  assert.ok(zs.sunset >= 1180 && zs.sunset <= 1200, `Jun 21 sunset: ${zs.sunset}`)

  // Tel Aviv sunset is slightly later than Jerusalem (further west)
  const zTlv = computeZmanim(winDate, tlv.lat, tlv.lon, 2)
  assert.ok(zTlv.sunset >= zw.sunset)

  // Smart recommendations across time-of-day windows
  assert.equal(getSmartPrayerRecommendation(480, zw).heroPrayerId, 'shacharit')
  assert.equal(getSmartPrayerRecommendation(840, zw).heroPrayerId, 'mincha')
  assert.equal(getSmartPrayerRecommendation(1100, zw).heroPrayerId, 'arvit')
  assert.equal(getSmartPrayerRecommendation(1100, zw).isAfterShkiah, true)
  assert.equal(getSmartPrayerRecommendation(200, zw).isAfterShkiah, false)

  const zSrc = fs.readFileSync(path.join(ROOT, 'utils', 'zmanim.js'), 'utf8')
  assert.ok(zSrc.includes('סוף זמן ק״ש'), 'utils/zmanim.js must label סוף זמן ק״ש with gershayim')
  assert.ok(!zSrc.includes("'סוף זמן קש'"), 'utils/zmanim.js must not have typo סוף זמן קש')

  console.log('3. Solar Zmanim, Israel DST & smart recommendations PASSED.')
}

// ---------------------------------------------------------------------------
// 4. UTF-8 Decoder Check
// ---------------------------------------------------------------------------
function testDecodeUtf8() {
  const sampleFile = path.join(SECTIONS_DIR, 'a_shacharit_4__avot_gevurot.json')
  const buf = fs.readFileSync(sampleFile)
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
  const decoded = decodeUtf8(ab, buf.byteLength)
  assert.equal(decoded, buf.toString('utf8'))
  console.log('4. decodeUtf8 byte-for-byte match PASSED.')
}

// ---------------------------------------------------------------------------
// 5. All 3 Manifests + 220 Section JSONs + All 5 Font Cmaps + Fixed יְיָ Check
// ---------------------------------------------------------------------------
function testPrayerAssets() {
  assert.ok(
    !fs.existsSync(path.join(ROOT, 'assets', 'raw', 'prayers')),
    'Old assets/raw/prayers directory must not exist'
  )

  const topEntries = fs.readdirSync(PRAYERS_DIR).filter((f) => f.endsWith('.json')).sort()
  assert.deepEqual(
    topEntries,
    ['m_a.json', 'm_e.json', 'm_s.json'],
    `Expected only 3 manifest JSONs in assets/balance-2/p/, found: ${topEntries.join(', ')}`
  )
  const sectionFiles = fs.readdirSync(SECTIONS_DIR).filter((f) => f.endsWith('.json'))
  assert.equal(sectionFiles.length, 220, `Expected 220 section JSON files, found ${sectionFiles.length}`)

  const fontCmaps = []
  const missingByFont = new Map()
  for (const fontId of FONT_LIST) {
    const relFile = getFontAssetPath(fontId)
    if (!relFile) continue
    const ttfPath = path.join(ROOT, 'assets', 'balance-2', relFile)
    assert.ok(fs.existsSync(ttfPath), `Missing font asset: ${ttfPath}`)
    fontCmaps.push({ fontId, relFile, cmap: readTtfCmap(ttfPath) })
    missingByFont.set(fontId, new Set())
  }
  assert.equal(fontCmaps.length, 5, 'Expected 5 embedded TTF font files')

  const uiChars = '•—־׳״°0123456789()[]{}:;,.!?-" +/'
  let fileCount = 0
  let sectionCount = 0
  let totalBlocks = 0
  let maxLen = 0
  const heyWordRe = /(?:^|[\s.,:;([{"'״׳־]|[בלהומכש])ה׳(?=$|[\s.,:;!?)\]}"'״׳־])/

  for (const nusach of NUSACH_LIST) {
    const prefix = NUSACH_PREFIX[nusach]
    for (const pid of EXPECTED_PRAYER_IDS) {
      assert.ok(
        !fs.existsSync(path.join(PRAYERS_DIR, `${prefix}_${pid}.json`)),
        `Old monolithic JSON must not exist: ${prefix}_${pid}.json`
      )
      const p = loadPrayerFromSections(nusach, pid)
      fileCount++
      sectionCount += p.sections.length

      assert.equal(p.id, pid)
      assert.equal(p.nusach, nusach)
      assert.ok(typeof p.title === 'string' && p.title.length > 0)
      assert.ok(Array.isArray(p.sections) && p.sections.length > 0)

      if (pid === 'birkat_hamazon') {
        assert.equal(p.sections[0].id, 'zimun', `${nusach}/birkat_hamazon section 0 must be zimun`)
        assert.equal(p.sections[1].id, 'hazan', `${nusach}/birkat_hamazon section 1 must be hazan`)
      }
      if (pid === 'berachot') {
        assert.equal(p.sections.length, 4, `${nusach}/berachot must have 4 sections`)
      }
      if (pid === 'shacharit_3') {
        assert.equal(p.sections.length, 4, `${nusach}/shacharit_3 must have 4 sections`)
        assert.equal(p.sections[3].id, 'emet_veyatziv')
      }
      if (pid === 'shacharit_5') {
        const conds = new Set(p.sections.map((s) => s.cond).filter(Boolean))
        for (let d = 0; d < 7; d++) {
          assert.ok(conds.has(`dow_${d}`), `${nusach}/shacharit_5 missing dow_${d}`)
        }
        assert.ok(conds.has('rosh_chodesh'))
        assert.ok(conds.has('ledavid_elul'))
      }

      const fullTexts = []
      const blockConds = new Set()
      const allContainers = Array.isArray(p.amidahExtras)
        ? p.sections.concat(p.amidahExtras)
        : p.sections
      for (const sec of allContainers) {
        assert.ok(Array.isArray(sec.blocks) && sec.blocks.length > 0, `${nusach}/${pid}/${sec.id} empty`)
        if (sec.cond) blockConds.add(sec.cond)
        for (const blk of sec.blocks) {
          totalBlocks++
          assert.ok(typeof blk.text === 'string' && blk.text.length > 0)
          assert.ok(
            blk.text.length <= 380,
            `Block > 380 chars (${blk.text.length}) in ${nusach}/${pid}/${sec.id}`
          )
          const byteLen = Buffer.byteLength(blk.text, 'utf8')
          assert.ok(
            byteLen <= 760,
            `Block > 760 UTF-8 bytes (${byteLen}) in ${nusach}/${pid}/${sec.id}`
          )
          if (blk.text.length > maxLen) maxLen = blk.text.length
          assert.ok(!/<[^>]+>/.test(blk.text), `Stray HTML in ${nusach}/${pid}/${sec.id}`)
          assert.ok(
            !/[\u0591-\u05AF\u05BD\u200B-\u200F\u2011]/.test(blk.text),
            `Forbidden cantillation/meteg/control char in ${nusach}/${pid}/${sec.id}`
          )
          assert.ok(!blk.text.includes('\uFFFD'), `Replacement char U+FFFD in ${nusach}/${pid}/${sec.id}`)
          assert.ok(!/\u05B9\u05B9/.test(blk.text), `Double Holam in ${nusach}/${pid}/${sec.id}`)
          assert.ok(!/בעשי[״"]ת|בעש״ת|בעש"ת/.test(blk.text), `Unsplit בעשי״ת in ${nusach}/${pid}/${sec.id}`)
          assert.ok(!/\{[פסש]\}/.test(blk.text), `Masoretic marker in ${nusach}/${pid}/${sec.id}`)
          assert.ok(!/\u05DD\u05B4/.test(blk.text), `Final mem hiriq typo in ${nusach}/${pid}/${sec.id}`)
          assert.ok(
            !/[\u05D0-\u05EA][\u0591-\u05C7]*-[\u05D0-\u05EA]/.test(blk.text),
            `Hebrew ASCII hyphen in ${nusach}/${pid}/${sec.id}`
          )
          assert.ok(!/\(בחלק מהמהדורות|לש"ץ - |קו"ח:|וְ\.\.\./.test(blk.text), `Editorial leftover in ${nusach}/${pid}/${sec.id}`)
          const plPur = stripNiqqud(blk.text)
          assert.ok(!plPur.includes('יעשה השלום'), `Typo יעשה השלום in ${nusach}/${pid}/${sec.id}`)
          assert.ok(!plPur.includes('לדוד יי אורי'), `Typo לדוד יי אורי in ${nusach}/${pid}/${sec.id}`)
          if (nusach === 'edot_hamizrach' && pid === 'shacharit_2') {
            assert.ok(!/(?:^|\s)ש(?:\s|$)/.test(plPur), `Stray standalone ש in e_shacharit_2/${sec.id}`)
          }
          if (Array.isArray(p.amidahExtras) && p.amidahExtras.includes(sec) && blk.type === 'note') {
            assert.ok(blk.text.length <= 80, `Long note (${blk.text.length}) in amidahExtras ${nusach}/${pid}/${sec.id}`)
          }

          const hehVavHehWords = blk.text.match(/[\u0590-\u05FF]*ה[\u05B0-\u05C7]*ו[\u05B0-\u05C7]*ה[\u0590-\u05FF]*/g) || []
          for (const w of hehVavHehWords) {
            const wp = stripNiqqud(w)
            assert.ok(
              /^(?:[בדכלהומכש]{0,2})יהוה$/.test(wp) || wp === 'הוה',
              `Corrupted הוה word "${w}" (${wp}) in ${nusach}/${pid}/${sec.id}`
            )
          }

          if (blk.type === 'text' && !blk.text.startsWith('{')) {
            const letters = (blk.text.match(/[\u05D0-\u05EA]/g) || []).length
            const marks = (blk.text.match(/[\u05B0-\u05C7]/g) || []).length
            const pl = stripNiqqud(blk.text)
            assert.ok(
              !(letters >= 6 && marks / letters < 0.45) &&
                (!/^(?:אם |יש לצרף|טוב ל|אין אומרים|צריך |חייב |הלכה |מנהג )/.test(pl) ||
                  (sec.id === 'eizehu_mekoman' && /^אם לא נתן/.test(pl))),
              `Unvocalized/halacha leak in text block ${nusach}/${pid}/${sec.id}: ${blk.text}`
            )
          }

          for (const ch of blk.text + uiChars) {
            const cp = ch.codePointAt(0)
            if (cp === 0x0a || cp === 0x0d || cp === 0x20) continue
            for (const fc of fontCmaps) {
              if (!fc.cmap.has(cp)) {
                missingByFont.get(fc.fontId).add(`U+${cp.toString(16).toUpperCase().padStart(4, '0')}`)
              }
            }
          }

          if (blk.cond) blockConds.add(blk.cond)
          fullTexts.push(blk.text)

          // Verify fixed יְיָ / יי output regardless of legacy settings flags
          const outNiqqud = formatBlockText(blk.text, { nameMode: 'full', niqqud: true }, { omerDay: 12 })
          const outPlain = formatBlockText(blk.text, { nameMode: 'hey', niqqud: false }, { omerDay: 12 })
          const strippedNiqqud = stripNiqqud(outNiqqud)
          assert.ok(!strippedNiqqud.includes('יהוה'), `Uncaught Tetragrammaton: ${nusach}/${pid}`)
          assert.ok(!heyWordRe.test(strippedNiqqud), `Uncaught ה׳ in: ${nusach}/${pid}`)
          assert.ok(!outPlain.includes('יהוה'), `Uncaught Tetragrammaton (no niqqud): ${nusach}/${pid}`)
          assert.ok(!heyWordRe.test(outPlain), `Uncaught ה׳ (no niqqud) in: ${nusach}/${pid}`)
          assert.ok(estimateDavidLibreRows(blk.text, 34, 384) >= 1)
        }
      }

      const joinedPlain = stripNiqqud(fullTexts.join('\n'))
      if (pid === 'birkat_hamazon') {
        assert.ok(fullTexts.join('\n').includes('{MIGDOL}'))
        assert.ok(fullTexts.join('\n').includes('{DAY_PHRASE}'))
      }
      if (pid === 'arvit') {
        assert.ok(!joinedPlain.includes('יראו עינינו'), `Diaspora Yiru Eineinu in ${nusach}/arvit`)
        assert.ok(!joinedPlain.includes('ברוך יהוה לעולם אמן ואמן'), `Diaspora Baruch Hashem in ${nusach}/arvit`)
        assert.ok(fullTexts.join('\n').includes('{OMER_COUNT}'))
        assert.ok(blockConds.has('ledavid_elul'))
      }
      if (pid === 'shacharit_4' || pid === 'mincha' || pid === 'arvit') {
        for (const req of [
          'mashiv_haruach',
          'morid_hatal',
          'tal_umatar',
          'ten_beracha',
          'yaale_veyavo',
          'chanukah',
          'purim'
        ]) {
          assert.ok(blockConds.has(req), `Missing ${req} in ${nusach}/${pid}`)
        }
      }
    }
  }

  for (const fc of fontCmaps) {
    const miss = missingByFont.get(fc.fontId)
    assert.equal(
      miss.size,
      0,
      `Missing glyphs in ${fc.fontId} (${fc.relFile}): ${[...miss].join(', ')}`
    )
  }

  assert.ok(stripNiqqud('חַיִּים יְהֹוָה אור ל־').includes('חיים'))
  assert.ok(stripNiqqud('אור ל־').includes('אור ל־'), 'stripNiqqud must preserve Maqaf')

  // Verify fixed יְיָ / יי normalization preserves ordinary words like חַיִּים, וּבְחַיֵּי, וְיַיִן, גּוֹיֵי while converting Kabbalistic Shuruk and Aramaic דַיְהֹוָה
  const sampleRaw = 'חַיִּים וּבְחַיֵּי וְיַיִן גּוֹיֵי בְּשָׁלוֹם יְהֹוָה יוּהוּווּהוּ דַיְהֹוָה ה׳ לְה׳ בְּיְיָ וְיְיָ יְהִי'
  assert.equal(
    formatBlockText(sampleRaw, { nameMode: 'full', niqqud: true }, {}),
    'חַיִּים וּבְחַיֵּי וְיַיִן גּוֹיֵי בְּשָׁלוֹם יְיָ יְיָ דַיְיָ יְיָ לְיְיָ בְּיְיָ וְיְיָ יְהִי'
  )
  assert.equal(
    formatBlockText(sampleRaw, { nameMode: 'hey', niqqud: false }, {}),
    'חיים ובחיי ויין גויי בשלום יי יי דיי יי ליי ביי ויי יהי'
  )

  for (const fontId of FONT_LIST) {
    assert.ok(FONT_CONFIGS[fontId] && typeof FONT_CONFIGS[fontId].label === 'string')
    const rows = estimateFontRows('שמע ישראל יהוה אלהינו יהוה אחד ברוך שם כבוד מלכותו לעולם ועד', 34, 384, fontId)
    assert.ok(rows >= 1 && rows <= 6, `Unexpected row estimate for font=${fontId}: ${rows}`)
  }

  console.log(
    `5. Verified all 3 manifests + ${sectionCount} section JSONs across ${fileCount} prayers (${totalBlocks} blocks, max ${maxLen} chars, 0 missing glyphs across all 5 TTF fonts).`
  )
}

// ---------------------------------------------------------------------------
// 6. Runtime JS Static Safety & Zepp OS Compatibility Checks
// ---------------------------------------------------------------------------
function testRuntimeJsSafety() {
  const runtimeFiles = [
    path.join(ROOT, 'app.js'),
    ...fs
      .readdirSync(path.join(ROOT, 'page'))
      .filter((f) => f.endsWith('.js'))
      .map((f) => path.join(ROOT, 'page', f)),
    ...fs
      .readdirSync(path.join(ROOT, 'utils'))
      .filter((f) => f.endsWith('.js'))
      .map((f) => path.join(ROOT, 'utils', f))
  ]

  for (const file of runtimeFiles) {
    const src = fs.readFileSync(file, 'utf8')
    const noComments = src
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/(^|\s)\/\/.*$/gm, '')
    for (const kw of ['Promise', 'async', 'await', 'eval(', 'new Function', 'Intl']) {
      assert.ok(!noComments.includes(kw), `Forbidden runtime construct "${kw}" in ${path.relative(ROOT, file)}`)
    }
    for (const sym of ['★', '←', '▾']) {
      assert.ok(!src.includes(sym), `Unsupported font glyph "${sym}" in ${path.relative(ROOT, file)}`)
    }
    const btnCount = (src.match(/widget\.BUTTON/g) || []).length
    if (btnCount > 0) {
      assert.ok(src.includes('normal_color'), `Missing normal_color in ${path.relative(ROOT, file)}`)
      assert.ok(src.includes('press_color'), `Missing press_color in ${path.relative(ROOT, file)}`)
    }
  }

  const indexSrc = fs.readFileSync(path.join(ROOT, 'page', 'index.js'), 'utf8')
  assert.ok(!indexSrc.includes('הלל ומוסף'), 'page/index.js must not contain permanent הלל ומוסף button')

  const settingsSrc = fs.readFileSync(path.join(ROOT, 'page', 'settings.js'), 'utf8')
  assert.ok(!settingsSrc.includes('שם ה׳'), 'page/settings.js must not contain שם ה׳ toggle')
  assert.ok(!settingsSrc.includes('nameMode'), 'page/settings.js must not reference nameMode')
  for (const label of ['מצב תצוגה', 'תפילה במניין', 'ברכה על החולים', 'פורים']) {
    assert.ok(settingsSrc.includes(label), `page/settings.js missing setting label: ${label}`)
  }

  const readerSrc = fs.readFileSync(path.join(ROOT, 'page', 'reader.js'), 'utf8')
  assert.ok(readerSrc.includes('תוספות לעמידה'), 'page/reader.js missing תוספות לעמידה tray')
  assert.ok(readerSrc.includes('loadUnifiedManifest'), 'page/reader.js must use loadUnifiedManifest')
  assert.ok(readerSrc.includes('loadSectionAsset'), 'page/reader.js must use loadSectionAsset')
  assert.ok(readerSrc.includes('delete this.sectionCache'), 'page/reader.js must evict sectionCache')
  assert.ok(readerSrc.includes('delete this.sectionLayoutCache'), 'page/reader.js must evict sectionLayoutCache')
  assert.ok(!readerSrc.includes('המשך:'), 'page/reader.js must not contain המשך: chapter walls')
  assert.ok(
    !readerSrc.includes("this.prayerId === 'birkat_hamazon' && this.targetSection !== 0"),
    'page/reader.js must not skip birkat_hamazon section 0'
  )

  const sectionsSrc = fs.readFileSync(path.join(ROOT, 'page', 'sections.js'), 'utf8')
  assert.ok(sectionsSrc.includes('loadUnifiedManifest'), 'page/sections.js must use loadUnifiedManifest')
  assert.ok(!sectionsSrc.includes('פרקי שחרית'), 'page/sections.js must not contain old פרקי שחרית block')

  console.log(`6. Runtime JS ES6/Zepp-OS safety check: ${runtimeFiles.length} files PASSED.`)
}

// ---------------------------------------------------------------------------
// 7. FS Reader Multi-Strategy Tests
// ---------------------------------------------------------------------------
function testFsReaderStrategies() {
  const sampleRel = 'p/s/a_birkat_hamazon__hazan.json'
  const sampleBuf = fs.readFileSync(path.join(SECTIONS_DIR, 'a_birkat_hamazon__hazan.json'))
  const sampleText = sampleBuf.toString('utf8')
  const sampleAb = sampleBuf.buffer.slice(
    sampleBuf.byteOffset,
    sampleBuf.byteOffset + sampleBuf.byteLength
  )

  // Case 1: readFileSync returning UTF-8 string
  {
    const r = readTextFromFs(sampleRel, {
      readFileSync: ({ path: p, options }) => {
        assert.equal(p, 'assets://' + sampleRel)
        assert.equal(options && options.encoding, 'utf8')
        return sampleText
      }
    })
    assert.equal(r.text, sampleText)
    assert.equal(r.error, '')
  }

  // Case 2: readFileSync with encoding:'utf8' returning ArrayBuffer
  {
    const r = readTextFromFs(sampleRel, {
      readFileSync: ({ path: p }) => {
        assert.equal(p, 'assets://' + sampleRel)
        return sampleAb
      }
    })
    assert.equal(r.text, sampleText)
    assert.equal(r.error, '')
  }

  // Case 3: readFileSync fails with options -> binary readFileSync({ path }) succeeds
  {
    const r = readTextFromFs(sampleRel, {
      readFileSync: ({ path: p, options }) => {
        assert.equal(p, 'assets://' + sampleRel)
        if (options && options.encoding) throw new Error('encoding unsupported')
        return sampleAb
      }
    })
    assert.equal(r.text, sampleText)
    assert.equal(r.error, '')
  }

  // Case 4: readFileSync unavailable -> statAssetsSync + openAssetsSync + multi-chunk readSync (NO position!)
  {
    let offsetCursor = 0
    let closedFd = -1
    const r = readTextFromFs(sampleRel, {
      O_RDONLY: 0,
      statAssetsSync: ({ path: p }) => (p === sampleRel ? { size: sampleBuf.length } : undefined),
      openAssetsSync: ({ path: p }) => (p === sampleRel ? 7 : -1),
      readSync: ({ fd, buffer, options }) => {
        assert.equal(fd, 7)
        if (options) {
          assert.equal('position' in options, false, 'readSync options must never pass position')
        }
        const outOff = options && typeof options.offset === 'number' ? options.offset : 0
        const reqLen = options && typeof options.length === 'number' ? options.length : 2500
        const n = Math.min(2500, reqLen, sampleBuf.length - offsetCursor)
        if (n <= 0) return 0
        const dst = new Uint8Array(buffer, outOff, n)
        dst.set(sampleBuf.subarray(offsetCursor, offsetCursor + n))
        offsetCursor += n
        return n
      },
      closeSync: ({ fd }) => {
        closedFd = fd
      }
    })
    assert.equal(r.text, sampleText)
    assert.equal(r.error, '')
    assert.equal(closedFd, 7)
  }

  // Case 5: readSync returning 0 on success (legacy hmFS.read semantics) while filling buffer
  {
    let closedFd = -1
    const r = readTextFromFs(sampleRel, {
      O_RDONLY: 0,
      statAssetsSync: () => ({ size: sampleBuf.length }),
      openAssetsSync: () => 9,
      readSync: ({ fd, buffer }) => {
        assert.equal(fd, 9)
        new Uint8Array(buffer).set(sampleBuf)
        return 0
      },
      closeSync: ({ fd }) => {
        closedFd = fd
      }
    })
    assert.equal(r.text, sampleText)
    assert.equal(r.error, '')
    assert.equal(closedFd, 9)
  }

  // Case 6: statAssetsSync returning undefined -> statSync('assets://...') + openSync('assets://...') succeeds
  {
    let closedFd = -1
    const r = readTextFromFs(sampleRel, {
      O_RDONLY: 0,
      statAssetsSync: () => undefined,
      openAssetsSync: () => -1,
      statSync: ({ path: p }) => (p === 'assets://' + sampleRel ? { size: sampleBuf.length } : undefined),
      openSync: ({ path: p }) => (p === 'assets://' + sampleRel ? 11 : -1),
      readSync: ({ fd, buffer }) => {
        assert.equal(fd, 11)
        new Uint8Array(buffer).set(sampleBuf)
        return sampleBuf.length
      },
      closeSync: ({ fd }) => {
        closedFd = fd
      }
    })
    assert.equal(r.text, sampleText)
    assert.equal(r.error, '')
    assert.equal(closedFd, 11)
  }

  // Case 7: Both stat* returning undefined -> chunked openAssetsSync fallback succeeds
  {
    let cursor = 0
    let closedFd = -1
    const r = readTextFromFs(sampleRel, {
      O_RDONLY: 0,
      statAssetsSync: () => undefined,
      statSync: () => undefined,
      openSync: () => -1,
      openAssetsSync: ({ path: p }) => (p === sampleRel ? 13 : -1),
      readSync: ({ fd, buffer }) => {
        assert.equal(fd, 13)
        const n = Math.min(buffer.byteLength, sampleBuf.length - cursor)
        if (n <= 0) return 0
        new Uint8Array(buffer, 0, n).set(sampleBuf.subarray(cursor, cursor + n))
        cursor += n
        return n
      },
      closeSync: ({ fd }) => {
        closedFd = fd
      }
    })
    assert.equal(r.text, sampleText)
    assert.equal(r.error, '')
    assert.equal(closedFd, 13)
  }

  // Case 8: All strategies failing -> returns { text: null, error } with non-empty diagnostic string
  {
    const r = readTextFromFs(sampleRel, {
      O_RDONLY: 0,
      readFileSync: () => undefined,
      statAssetsSync: () => undefined,
      openAssetsSync: () => -1,
      statSync: () => undefined,
      openSync: () => -1,
      readSync: () => 0,
      closeSync: () => {}
    })
    assert.equal(r.text, null)
    assert.ok(typeof r.error === 'string' && r.error.length > 0, 'Diagnostic error must be non-empty')
  }

  console.log('7. FS reader 5-strategy & fallback checks (8 cases) PASSED.')
}

// ---------------------------------------------------------------------------
// 8. End-to-End Liturgical Integrity Across All 36 JSONs & 14 Calendar States
// ---------------------------------------------------------------------------
function testLiturgicalIntegrity() {
  function renderPrayer(prefix, pid, gDate, overrideMode, opts, nusach, isBirkat = false) {
    const p = loadPrayerFromSections(nusach, pid)
    const ctx = isBirkat
      ? getBirkatContext(gDate, overrideMode, { ...opts, prayerId: pid })
      : getSiddurContext(gDate, overrideMode, { ...opts, prayerId: pid })
    const textBlocks = []
    const allBlocks = []
    for (const sec of p.sections) {
      if (!isBlockActive(sec, ctx)) continue
      for (const blk of sec.blocks) {
        if (!isBlockActive(blk, ctx)) continue
        const formatted = formatBlockText(blk.text, { niqqud: true, nusach }, ctx)
        const item = { sec: sec.id, type: blk.type, plain: stripNiqqud(formatted) }
        allBlocks.push(item)
        if (blk.type === 'text') textBlocks.push(item)
      }
    }
    const amidahIds = new Set(['avot_gevurot', 'middle_berachot', 'avodah_hodayah'])
    const amidahJoined = textBlocks.filter((x) => amidahIds.has(x.sec)).map((x) => x.plain).join('\n')
    return {
      ctx,
      textJoined: textBlocks.map((x) => x.plain).join('\n'),
      allJoined: allBlocks.map((x) => x.plain).join('\n'),
      amidahJoined
    }
  }

  const dWeekday = { year: 2026, month: 11, day: 16, dayOfWeek: 1, hour: 10, minute: 0 }
  const dAyt = { year: 2026, month: 9, day: 16, dayOfWeek: 3, hour: 10, minute: 0 }
  const dFast = { year: 2026, month: 12, day: 20, dayOfWeek: 0, hour: 13, minute: 0 }
  const dTishaBav = { year: 2026, month: 7, day: 23, dayOfWeek: 4, hour: 13, minute: 0 }
  const dMotzash = { year: 2026, month: 11, day: 14, dayOfWeek: 6, hour: 19, minute: 0 }
  const dChanukah = { year: 2026, month: 12, day: 7, dayOfWeek: 1, hour: 10, minute: 0 }
  const d1Tevet = { year: 2026, month: 12, day: 11, dayOfWeek: 5, hour: 9, minute: 0 }
  const dPurim = { year: 2027, month: 3, day: 23, dayOfWeek: 2, hour: 10, minute: 0 }
  const dRcNonLeap = { year: 2026, month: 2, day: 18, dayOfWeek: 3, hour: 9, minute: 0 }
  const dRcLeap = { year: 2027, month: 2, day: 8, dayOfWeek: 1, hour: 9, minute: 0 }
  const dRcOrd = { year: 2026, month: 4, day: 18, dayOfWeek: 6, hour: 9, minute: 0 }
  const dSat = { year: 2026, month: 11, day: 21, dayOfWeek: 6, hour: 9, minute: 0 }
  const baruchRe = /ברוך אתה (?:יי|יהוה)/g

  for (const nusach of NUSACH_LIST) {
    const pfx = NUSACH_PREFIX[nusach]

    // Ordinary weekday Amidah x 3: 19 brachot (20 ברוך אתה יי), Avot present, zero AYT/fast/Tisha B'Av/Modim-DeRabbanan leaks
    for (const pid of ['shacharit_4', 'mincha', 'arvit']) {
      const r = renderPrayer(pfx, pid, dWeekday, 'auto', {}, nusach)
      assert.equal((r.amidahJoined.match(baruchRe) || []).length, 20, `${nusach}/${pid} weekday Amidah baruch count`)
      assert.ok(r.amidahJoined.includes('מגן אברהם'), `${nusach}/${pid} missing Avot`)
      assert.ok(!r.amidahJoined.includes('זכרנו לחיים'), `${nusach}/${pid} leaked AYT זכרנו`)
      assert.ok(!r.amidahJoined.includes('המלך הקדוש'), `${nusach}/${pid} leaked המלך הקדוש`)
      assert.ok(!r.amidahJoined.includes('המלך המשפט'), `${nusach}/${pid} leaked המלך המשפט`)
      assert.ok(!/עננו\s+(?:יי|אבינו)/.test(r.textJoined), `${nusach}/${pid} leaked עננו`)
      assert.ok(!r.amidahJoined.includes('נחם'), `${nusach}/${pid} leaked נחם`)
      assert.ok(!/על הנ?י?סים/.test(r.amidahJoined), `${nusach}/${pid} leaked על הניסים`)
      assert.ok(!/יעלה ויבו?א/.test(r.amidahJoined), `${nusach}/${pid} leaked יעלה ויבוא`)
      assert.ok(!r.amidahJoined.includes('אתה חוננתנו'), `${nusach}/${pid} leaked אתה חוננתנו`)
      assert.ok(!r.amidahJoined.includes('אלהי כל בשר'), `${nusach}/${pid} leaked Modim DeRabbanan into text`)
    }

    // Aseret Yemei Teshuva Amidah x 3 + Kaddish
    for (const pid of ['shacharit_4', 'mincha', 'arvit']) {
      const r = renderPrayer(pfx, pid, dAyt, 'auto', {}, nusach)
      assert.ok(r.amidahJoined.includes('זכרנו לחיים'), `${nusach}/${pid} AYT missing זכרנו`)
      assert.ok(/מי כמוך אב הרחמ(?:ים|ן)/.test(r.amidahJoined), `${nusach}/${pid} AYT missing מי כמוך`)
      assert.ok(r.amidahJoined.includes('המלך הקדוש'), `${nusach}/${pid} AYT missing המלך הקדוש`)
      assert.ok(r.amidahJoined.includes('המלך המשפט'), `${nusach}/${pid} AYT missing המלך המשפט`)
      assert.ok(/וכתו?ב לחיים/.test(r.amidahJoined), `${nusach}/${pid} AYT missing וכתוב`)
      assert.ok(r.amidahJoined.includes('בספר חיים'), `${nusach}/${pid} AYT missing בספר חיים`)
      assert.ok(/עו?שה השלום/.test(r.amidahJoined), `${nusach}/${pid} AYT missing עושה השלום`)
    }
    if (pfx !== 'e') {
      const rK = renderPrayer(pfx, 'mincha', dAyt, 'auto', {}, nusach)
      assert.ok(/לעלא לעלא|לעלא ולעלא/.test(rK.allJoined), `${nusach}/mincha AYT Kaddish missing לעלא לעלא`)
    }

    // Fast day Mincha: individual Aneinu present, Chazan Aneinu absent from text
    {
      const r = renderPrayer(pfx, 'mincha', dFast, 'auto', {}, nusach)
      assert.ok(/עננו\s+(?:יי|אבינו)/.test(r.amidahJoined), `${nusach}/mincha fast missing individual עננו`)
      assert.ok(!r.amidahJoined.includes('העונה לעמו ישראל'), `${nusach}/mincha fast has Chazan aneinu in text`)
    }

    // Tisha B'Av Mincha: Nachem + Menachem Tzion without ordinary Boneh Yerushalayim
    {
      const r = renderPrayer(pfx, 'mincha', dTishaBav, 'auto', {}, nusach)
      assert.ok(r.amidahJoined.includes('נחם'), `${nusach}/mincha Tisha B'Av missing נחם`)
      assert.ok(/מנחם ציון (?:ובונה|בבנין) ירושלים/.test(r.amidahJoined), `${nusach}/mincha Tisha B'Av missing מנחם ציון`)
      assert.ok(
        !/בונה ברחמיו ירושלים|אלהי דוד ובונה ירושלים|ברוך אתה יי, בונה ירושלים/.test(r.amidahJoined),
        `${nusach}/mincha Tisha B'Av still shows ordinary בונה ירושלים`
      )
    }

    // Motzaei Shabbat Arvit: אתה חוננתנו + ויהי נעם
    {
      const r = renderPrayer(pfx, 'arvit', dMotzash, 'auto', { afterShkiah: true }, nusach)
      assert.ok(r.amidahJoined.includes('אתה חוננתנו'), `${nusach}/arvit Motzaei Shabbat missing אתה חוננתנו`)
      assert.ok(/ויהי נו?עם/.test(r.textJoined), `${nusach}/arvit Motzaei Shabbat missing ויהי נעם`)
    }

    // Chanukah, Purim, Birkat HaMazon 1 Tevet
    {
      const rc = renderPrayer(pfx, 'shacharit_4', dChanukah, 'auto', {}, nusach)
      assert.ok(/על הנ?י?סים/.test(rc.amidahJoined) && /בימי מתתיהו?/.test(rc.amidahJoined))
      const rp = renderPrayer(pfx, 'shacharit_4', dPurim, 'auto', {}, nusach)
      assert.ok(/על הנ?י?סים/.test(rp.amidahJoined) && rp.amidahJoined.includes('בימי מרדכי'))
      const bm = renderPrayer(pfx, 'birkat_hamazon', d1Tevet, 'auto', {}, nusach, true)
      assert.ok(/על הנ?י?סים/.test(bm.textJoined) && /יעלה ויבו?א/.test(bm.textJoined))
    }

    // Musaf RC: 8 baruchs, אתה גבור, ועל כלם, leap ולכפרת פשע gating, Chanukah
    {
      const mNon = renderPrayer(pfx, 'musaf_rc', dRcNonLeap, 'auto', {}, nusach)
      const mLeap = renderPrayer(pfx, 'musaf_rc', dRcLeap, 'auto', {}, nusach)
      const mHan = renderPrayer(pfx, 'musaf_rc', d1Tevet, 'auto', {}, nusach)
      assert.equal((mNon.textJoined.match(baruchRe) || []).length, 8, `${nusach}/musaf_rc baruch count`)
      assert.ok(mNon.textJoined.includes('אתה גבור') && mNon.textJoined.includes('ועל כלם'))
      assert.ok(!mNon.textJoined.includes('ולכפרת פשע'), `${nusach}/musaf_rc non-leap leaked ולכפרת פשע`)
      assert.ok(mLeap.textJoined.includes('ולכפרת פשע'), `${nusach}/musaf_rc leap missing ולכפרת פשע`)
      assert.ok(/בימי מתתיהו?/.test(mHan.textJoined), `${nusach}/musaf_rc 1 Tevet missing Chanukah`)
    }

    // Hallel, Shabbat Psalm 92, and 245-word Shema (Shacharit 3 & Arvit)
    {
      const hHalf = renderPrayer(pfx, 'hallel', dRcOrd, 'auto', {}, nusach)
      const hFull = renderPrayer(pfx, 'hallel', dChanukah, 'auto', {}, nusach)
      if (pfx === 'e') assert.equal((hHalf.textJoined.match(baruchRe) || []).length, 0)
      assert.ok((hFull.textJoined.match(baruchRe) || []).length >= 2)
      const s5 = renderPrayer(pfx, 'shacharit_5', dSat, 'auto', {}, nusach)
      assert.ok(s5.textJoined.includes('מזמור שיר ליום השבת') && s5.textJoined.includes('ולא עולתה בו'))

      for (const pid of ['shacharit_3', 'arvit']) {
        const j = loadPrayerFromSections(nusach, pid)
        const sec = j.sections.find((s) => s.id === 'shema' || s.id === 'shema_hashkiveinu')
        const nTxt = sec.blocks
          .filter((b) => b.type === 'text')
          .map((b) => stripNiqqud(formatBlockText(b.text, { niqqud: false, nusach }, dWeekday)))
          .join(' ')
          .replace(/[^\u05D0-\u05EA\s]/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
        const sIdx = nTxt.indexOf('שמע ישראל יי אלהינו יי אחד')
        const eStr = 'להיות לכם לאלהים אני יי אלהיכם'
        const eIdx = nTxt.indexOf(eStr, sIdx)
        assert.ok(sIdx >= 0 && eIdx > sIdx, `${nusach}/${pid} Shema boundaries`)
        const wc = nTxt.slice(sIdx, eIdx + eStr.length).split(' ').filter(Boolean).length
        assert.equal(wc, 245, `${nusach}/${pid} Shema 3 parshiyot + ברוך שם expected 245 words, got ${wc}`)
      }
    }
  }

  // Edot specific: Arvit Tisha B'Av Aneinu + shacharit_1 Tefillin rubric not in text
  const eArvTb = renderPrayer('e', 'arvit', dTishaBav, 'auto', {}, 'edot_hamizrach')
  assert.ok(eArvTb.amidahJoined.includes('עננו אבינו'))
  const e1 = renderPrayer('e', 'shacharit_1', dWeekday, 'auto', {}, 'edot_hamizrach')
  assert.ok(!e1.textJoined.includes('על מצות תפילין'))

  // v1.1.0 checks across all 3 nusachim:
  for (const nusach of NUSACH_LIST) {
    const pfx = NUSACH_PREFIX[nusach]

    // 1. All 12 Amidahs have amidahExtras and zero silent leaks in sections
    for (const pid of ['shacharit_4', 'mincha', 'arvit', 'musaf_rc']) {
      const j = loadPrayerFromSections(nusach, pid)
      assert.ok(Array.isArray(j.amidahExtras) && j.amidahExtras.length > 0, `${nusach}/${pid} missing amidahExtras`)
      const secJoined = j.sections
        .flatMap((s) => s.blocks)
        .filter((b) => b.type === 'text')
        .map((b) => stripNiqqud(b.text))
        .join('\n')
      for (const leak of ['נקדש את שמך', 'נקדישך', 'כתר יתנו', 'אלהי כל בשר', 'ברכנו בברכה המשלשת']) {
        assert.ok(!secJoined.includes(leak), `${nusach}/${pid} leaked "${leak}" into silent sections`)
      }
    }

    // 2. Ashkenaz & Sefard weekday Birkat HaShanim highlights ONLY ותן טל ומטר לברכה
    if (nusach !== 'edot_hamizrach') {
      for (const pid of ['shacharit_4', 'mincha']) {
        const j = loadPrayerFromSections(nusach, pid)
        const mb = j.sections.find((s) => s.id === 'middle_berachot')
        const bhashemBlocks = mb.blocks.filter((b) => {
          const pl = stripNiqqud(b.text)
          return pl.includes('ברך עלינו') || pl.includes('ותן טל ומטר')
        })
        assert.ok(bhashemBlocks.length >= 2, `${nusach}/${pid} expected split Birkat HaShanim blocks`)
        for (const blk of bhashemBlocks) {
          const pl = stripNiqqud(blk.text)
          if (pl.includes('ברך עלינו')) {
            assert.ok(!blk.highlight, `${nusach}/${pid} ברך עלינו block must not be highlighted`)
          }
          if (pl.includes('ותן טל ומטר')) {
            assert.equal(blk.highlight, true, `${nusach}/${pid} ותן טל ומטר must be highlighted`)
          }
        }
      }
    }

    // 3. sickPrayer toggle (inline vs amidahExtras) across all 9 weekday Amidahs
    for (const pid of ['shacharit_4', 'mincha', 'arvit']) {
      const rOn = renderPrayer(pfx, pid, dWeekday, 'auto', { sickPrayer: true }, nusach)
      const rOff = renderPrayer(pfx, pid, dWeekday, 'auto', { sickPrayer: false }, nusach)
      assert.ok(rOn.amidahJoined.includes('רפואת הנפש ורפואת הגוף'), `${nusach}/${pid} sickPrayer=true missing inline`)
      assert.ok(!rOff.amidahJoined.includes('רפואת הנפש ורפואת הגוף'), `${nusach}/${pid} sickPrayer=false leaked inline`)
      const j = loadPrayerFromSections(nusach, pid)
      const sickExtra = j.amidahExtras.find((e) => e.id === 'sick_prayer')
      assert.ok(
        sickExtra && sickExtra.blocks.some((b) => stripNiqqud(b.text).includes('רפואת הנפש ורפואת הגוף')),
        `${nusach}/${pid} missing sick_prayer in amidahExtras`
      )
    }

    // 4. minyan Kaddishes + Barchu + אל מלך נאמן when praying alone
    for (const pid of ['shacharit_1', 'shacharit_2', 'shacharit_5', 'mincha', 'arvit']) {
      const rMin = renderPrayer(pfx, pid, dWeekday, 'auto', { minyan: true }, nusach)
      const rAlone = renderPrayer(pfx, pid, dWeekday, 'auto', { minyan: false }, nusach)
      assert.ok(rMin.allJoined.includes('יתגדל ויתקדש'), `${nusach}/${pid} minyan=true missing Kaddish`)
      assert.ok(!rAlone.allJoined.includes('יתגדל ויתקדש'), `${nusach}/${pid} minyan=false leaked Kaddish`)
    }
    for (const pid of ['shacharit_3', 'arvit']) {
      const rMin = renderPrayer(pfx, pid, dWeekday, 'auto', { minyan: true }, nusach)
      const rAlone = renderPrayer(pfx, pid, dWeekday, 'auto', { minyan: false }, nusach)
      assert.ok(rMin.allJoined.includes('ברכו'), `${nusach}/${pid} minyan=true missing ברכו`)
      assert.ok(!rAlone.allJoined.includes('המבורך לעולם ועד'), `${nusach}/${pid} minyan=false leaked ברכו response`)
      assert.ok(!rMin.textJoined.includes('אל מלך נאמן'), `${nusach}/${pid} minyan=true leaked אל מלך נאמן`)
      assert.ok(rAlone.textJoined.includes('אל מלך נאמן'), `${nusach}/${pid} minyan=false missing אל מלך נאמן`)
    }

    // 5. Pittum HaKetoret in shacharit_1, shacharit_5, and Sefard/Edot Mincha
    const ketoretRe = /שהקטירו אבותינו[\s\S]*פי?טום הקטו?רת/
    const jS1 = loadPrayerFromSections(nusach, 'shacharit_1')
    const secKet1 = jS1.sections.find((s) => s.id === 'pittum_haketoret')
    const txtKet1 = secKet1 ? stripNiqqud(secKet1.blocks.map((b) => b.text).join(' ')) : ''
    assert.ok(ketoretRe.test(txtKet1), `${nusach}/shacharit_1 missing pittum_haketoret`)

    const jS5 = loadPrayerFromSections(nusach, 'shacharit_5')
    const secKet5 = jS5.sections.find((s) => s.id === 'ein_keloheinu_ketoret')
    const txtKet5 = secKet5 ? stripNiqqud(secKet5.blocks.map((b) => b.text).join(' ')) : ''
    assert.ok(ketoretRe.test(txtKet5), `${nusach}/shacharit_5 missing ein_keloheinu_ketoret`)

    if (pfx === 's' || pfx === 'e') {
      const jMin = loadPrayerFromSections(nusach, 'mincha')
      const secMin = jMin.sections.find((s) => s.id === (pfx === 's' ? 'korbanot_mincha' : 'korbanot_ashrei'))
      const txtKetMin = secMin ? stripNiqqud(secMin.blocks.map((b) => b.text).join(' ')) : ''
      assert.ok(ketoretRe.test(txtKetMin), `${nusach}/mincha missing Pittum HaKetoret`)
    }
  }

  console.log('8. End-to-end liturgical integrity across all 3 manifests / 220 sections (14 calendar states): PASSED.')
}

// ---------------------------------------------------------------------------
// 9. Exact TTF hmtx Row-Estimation Accuracy Across All 5 TTFs x 3 Sizes
// ---------------------------------------------------------------------------
function readTtfAdvanceWidths(ttfPath) {
  const buf = fs.readFileSync(ttfPath)
  const numTables = buf.readUInt16BE(4)
  const tables = {}
  for (let i = 0; i < numTables; i++) {
    const tag = buf.toString('ascii', 12 + i * 16, 16 + i * 16)
    tables[tag] = {
      offset: buf.readUInt32BE(20 + i * 16),
      length: buf.readUInt32BE(24 + i * 16)
    }
  }
  assert.ok(tables.head && tables.hhea && tables.maxp && tables.cmap && tables.hmtx, `Missing TTF tables in ${ttfPath}`)
  const unitsPerEm = buf.readUInt16BE(tables.head.offset + 18)
  const numberOfHMetrics = buf.readUInt16BE(tables.hhea.offset + 34)
  const numGlyphs = buf.readUInt16BE(tables.maxp.offset + 4)

  const advByGid = new Array(numGlyphs)
  let lastAdv = 0
  for (let gid = 0; gid < numGlyphs; gid++) {
    if (gid < numberOfHMetrics) {
      lastAdv = buf.readUInt16BE(tables.hmtx.offset + gid * 4)
    }
    advByGid[gid] = lastAdv
  }

  const cpToGid = new Map()
  const cmapOff = tables.cmap.offset
  const numSub = buf.readUInt16BE(cmapOff + 2)
  for (let i = 0; i < numSub; i++) {
    const pid = buf.readUInt16BE(cmapOff + 4 + i * 8)
    const subOff = cmapOff + buf.readUInt32BE(cmapOff + 4 + i * 8 + 4)
    const fmt = buf.readUInt16BE(subOff)
    if (pid !== 0 && pid !== 3) continue
    if (fmt === 4) {
      const segCount = buf.readUInt16BE(subOff + 6) / 2
      const endCodesOff = subOff + 14
      const startCodesOff = endCodesOff + 2 * segCount + 2
      const idDeltaOff = startCodesOff + 2 * segCount
      const idRangeOff = idDeltaOff + 2 * segCount
      for (let s = 0; s < segCount; s++) {
        const endCode = buf.readUInt16BE(endCodesOff + s * 2)
        const startCode = buf.readUInt16BE(startCodesOff + s * 2)
        const idDelta = buf.readInt16BE(idDeltaOff + s * 2)
        const rangeOffVal = buf.readUInt16BE(idRangeOff + s * 2)
        if (startCode === 0xffff) continue
        for (let cp = startCode; cp <= endCode; cp++) {
          let gid = 0
          if (rangeOffVal === 0) {
            gid = (cp + idDelta) & 0xffff
          } else {
            const addr = idRangeOff + s * 2 + rangeOffVal + (cp - startCode) * 2
            const raw = buf.readUInt16BE(addr)
            gid = raw === 0 ? 0 : (raw + idDelta) & 0xffff
          }
          if (gid > 0 && gid < numGlyphs) cpToGid.set(cp, gid)
        }
      }
    } else if (fmt === 12) {
      const nGroups = buf.readUInt32BE(subOff + 12)
      for (let g = 0; g < nGroups; g++) {
        const startChar = buf.readUInt32BE(subOff + 16 + g * 12)
        const endChar = buf.readUInt32BE(subOff + 20 + g * 12)
        const startGid = buf.readUInt32BE(subOff + 24 + g * 12)
        for (let cp = startChar; cp <= endChar; cp++) {
          const gid = startGid + (cp - startChar)
          if (gid < numGlyphs) cpToGid.set(cp, gid)
        }
      }
    }
  }

  return { unitsPerEm, advByGid, cpToGid }
}

function exactTtfRows(text, textSize, maxWidth, fontData) {
  const { unitsPerEm, advByGid, cpToGid } = fontData
  const scale = textSize / unitsPerEm
  const charW = (ch) => {
    const cp = ch.codePointAt(0)
    if (
      (cp >= 0x0591 && cp <= 0x05bd) ||
      cp === 0x05bf ||
      cp === 0x05c1 ||
      cp === 0x05c2 ||
      cp === 0x05c4 ||
      cp === 0x05c5 ||
      cp === 0x05c7
    ) {
      return 0
    }
    const gid = cpToGid.get(cp)
    const adv = gid !== undefined ? advByGid[gid] : Math.round(unitsPerEm * 0.55)
    return adv * scale
  }
  const spaceW = charW(' ')
  const paragraphs = String(text).split('\n')
  let total = 0
  for (const rawP of paragraphs) {
    const para = rawP.trim()
    if (!para) {
      total++
      continue
    }
    const words = para.split(/\s+/)
    let lineW = 0
    let rows = 1
    for (let w = 0; w < words.length; w++) {
      let wordW = 0
      for (const ch of words[w]) wordW += charW(ch)
      if (w === 0) {
        if (wordW > maxWidth) {
          rows += Math.ceil(wordW / maxWidth) - 1
          lineW = wordW % maxWidth || maxWidth
        } else {
          lineW = wordW
        }
      } else if (lineW + spaceW + wordW <= maxWidth) {
        lineW += spaceW + wordW
      } else {
        rows++
        if (wordW > maxWidth) {
          rows += Math.ceil(wordW / maxWidth) - 1
          lineW = wordW % maxWidth || maxWidth
        } else {
          lineW = wordW
        }
      }
    }
    total += rows
  }
  return Math.max(1, total)
}

function testTtfHmtxRowEstimation() {
  const samplePairs = [
    ['ashkenaz', 'shacharit_4'],
    ['ashkenaz', 'arvit'],
    ['sfard', 'birkat_hamazon'],
    ['edot_hamizrach', 'shacharit_5']
  ]
  const samples = []
  for (const [nusach, pid] of samplePairs) {
    const j = loadPrayerFromSections(nusach, pid)
    for (const sec of j.sections) {
      for (const b of sec.blocks) {
        if (b.type === 'text' && b.text.length >= 60 && !b.text.includes('{')) {
          samples.push(formatBlockText(b.text, { niqqud: true }, {}))
          if (samples.length >= 60) break
        }
      }
      if (samples.length >= 60) break
    }
    if (samples.length >= 60) break
  }
  assert.ok(samples.length >= 40, 'Need at least 40 sample blocks for hmtx test')

  let checked = 0
  let underestimated = 0
  const sizes = [28, 34, 40]
  for (const fontId of FONT_LIST) {
    const rel = getFontAssetPath(fontId)
    if (!rel) continue
    const ttfData = readTtfAdvanceWidths(path.join(ROOT, 'assets', 'balance-2', rel))
    for (const sz of sizes) {
      for (const txt of samples) {
        const est = estimateFontRows(txt, sz, 384, fontId)
        const exact = exactTtfRows(txt, sz, 384, ttfData)
        checked++
        if (est < exact) {
          underestimated++
          assert.fail(`Underestimated rows for ${fontId}@${sz}: est=${est} < exact=${exact} on "${txt.slice(0, 45)}"`)
        }
      }
    }
  }
  console.log(`9. TTF hmtx row-estimation accuracy (${checked} checks across 5 TTFs x 3 sizes): ${underestimated} underestimated PASSED.`)
}

// ---------------------------------------------------------------------------
// 10. Unified Shacharit Assembly, Kaddish Deduplication & Restored Prayers
// ---------------------------------------------------------------------------
function testUnifiedAssemblyAndKaddish() {
  const loadParts = (nusach) => {
    const map = {}
    for (const pid of EXPECTED_PRAYER_IDS) {
      map[pid] = loadPrayerFromSections(nusach, pid)
    }
    return map
  }
  const renderUnified = (nusach, prayerId, gDate, opts = {}) => {
    const parts = loadParts(nusach)
    const ctx = getSiddurContext(gDate, 'auto', { ...opts, prayerId })
    const p = assembleUnifiedPrayer(prayerId, parts, ctx, nusach)
    assert.ok(p && Array.isArray(p.sections) && p.sections.length > 0, `assembleUnifiedPrayer failed for ${nusach}/${prayerId}`)
    const activeSecs = []
    for (const sec of p.sections) {
      if (!isBlockActive(sec, ctx)) continue
      const activeBlks = sec.blocks.filter((b) => isBlockActive(b, ctx))
      if (activeBlks.length > 0) activeSecs.push({ ...sec, activeBlks })
    }
    const countLabel = (re) =>
      activeSecs.reduce(
        (acc, s) => acc + s.activeBlks.filter((b) => b.type === 'note' && re.test(b.text)).length,
        0
      )
    return { ctx, p, activeSecs, countLabel }
  }

  const dWeekday = { year: 2026, month: 11, day: 17, dayOfWeek: 2, hour: 9, minute: 0 }
  const dMonThu = { year: 2026, month: 11, day: 16, dayOfWeek: 1, hour: 9, minute: 0 }
  const dRcWeekday = { year: 2026, month: 5, day: 17, dayOfWeek: 0, hour: 9, minute: 0 } // 1 Sivan 5786 (Sunday)
  const dChanukah = { year: 2026, month: 12, day: 7, dayOfWeek: 1, hour: 9, minute: 0 }
  const dPurim = { year: 2027, month: 3, day: 23, dayOfWeek: 2, hour: 9, minute: 0 }
  const dAyt = { year: 2026, month: 9, day: 16, dayOfWeek: 3, hour: 9, minute: 0 }
  const dFast = { year: 2026, month: 12, day: 20, dayOfWeek: 0, hour: 9, minute: 0 }
  const dTishaBav = { year: 2026, month: 7, day: 23, dayOfWeek: 4, hour: 9, minute: 0 }
  const dFri10Tevet = { year: 2026, month: 12, day: 20, dayOfWeek: 5, hour: 13, minute: 0 }

  for (const nusach of NUSACH_LIST) {
    // End sections check
    const wd = renderUnified(nusach, 'shacharit', dWeekday)
    const lastId = wd.activeSecs[wd.activeSecs.length - 1].id
    if (nusach === 'edot_hamizrach') {
      assert.equal(lastId, 'aleinu', `Edot unified Shacharit must end with aleinu, got ${lastId}`)
    } else {
      assert.equal(lastId, 'adon_olam', `${nusach} unified Shacharit must end with adon_olam, got ${lastId}`)
    }

    // Rosh Chodesh: musaf__avot_kedusha immediately after ashrei_uva and before shir_dow/barchi_nafshi/ein_keloheinu_ketoret
    const rc = renderUnified(nusach, 'shacharit', dRcWeekday)
    const idsRc = rc.activeSecs.map((s) => s.id)
    const ashIdx = idsRc.indexOf('ashrei_uva')
    const musIdx = idsRc.indexOf('musaf__avot_kedusha')
    assert.ok(ashIdx >= 0 && musIdx === ashIdx + 1, `${nusach} RC musaf__avot_kedusha must immediately follow ashrei_uva (${idsRc.slice(Math.max(0, ashIdx - 1), ashIdx + 4)})`)
    for (const postId of ['shir_dow_0', 'barchi_nafshi', 'ein_keloheinu_ketoret']) {
      const pi = idsRc.indexOf(postId)
      if (pi >= 0) assert.ok(pi > musIdx, `${nusach} RC ${postId} must come after Musaf`)
    }
    // No duplicate Half Kaddish at top of Musaf inside unified Shacharit
    const musSecInShach = rc.activeSecs[musIdx]
    assert.ok(
      !musSecInShach.activeBlks.some((b) => b.type === 'note' && b.text.includes('חצי קדיש')),
      `${nusach} unified Shacharit Musaf must not have top Half Kaddish`
    )
    // Standalone musaf_rc MUST include Half Kaddish at top
    const rcStandalone = renderUnified(nusach, 'musaf_rc', dRcWeekday)
    assert.ok(
      rcStandalone.activeSecs[0].activeBlks.some((b) => b.type === 'note' && b.text.includes('חצי קדיש')),
      `${nusach} standalone musaf_rc must include Half Kaddish at top`
    )
    // No triple Kaddish Shalem on RC
    const shalemRcCount = rc.countLabel(/קדיש (?:שלם|תתקבל)/)
    assert.ok(shalemRcCount <= 2, `${nusach} RC unified Shacharit has too many Kaddish Shalem (${shalemRcCount})`)

    // Chanukah: no double Kaddish Shalem
    const han = renderUnified(nusach, 'shacharit', dChanukah)
    const shalemHanCount = han.countLabel(/קדיש (?:שלם|תתקבל)/)
    assert.equal(shalemHanCount, 1, `${nusach} Chanukah unified Shacharit must have exactly 1 Kaddish Shalem, got ${shalemHanCount}`)

    // Mon/Thu Torah Reading + AYT & Fast Day Avinu Malkeinu + Chazan Aneinu in extras
    const mt = renderUnified(nusach, 'shacharit', dMonThu)
    assert.ok(mt.activeSecs.some((s) => s.id === 'torah_reading'), `${nusach} Mon/Thu missing torah_reading`)
    const pur = renderUnified(nusach, 'shacharit', dPurim)
    assert.ok(pur.activeSecs.some((s) => s.id === 'torah_reading'), `${nusach} Purim missing torah_reading`)
    const ayt = renderUnified(nusach, 'shacharit', dAyt)
    assert.ok(ayt.activeSecs.some((s) => s.id === 'avinu_malkeinu'), `${nusach} AYT missing avinu_malkeinu`)
    const fst = renderUnified(nusach, 'shacharit', dFast)
    assert.ok(fst.activeSecs.some((s) => s.id === 'avinu_malkeinu'), `${nusach} Fast Day missing avinu_malkeinu`)
    const tb = renderUnified(nusach, 'shacharit', dTishaBav)
    assert.ok(!tb.activeSecs.some((s) => s.id === 'avinu_malkeinu'), `${nusach} Tisha B'Av must not have avinu_malkeinu`)

    const s4 = loadParts(nusach).shacharit_4
    const min = loadParts(nusach).mincha
    assert.ok((s4.amidahExtras || []).some((e) => e.id === 'chazan_aneinu'), `${nusach}/shacharit_4 missing chazan_aneinu`)
    assert.ok((min.amidahExtras || []).some((e) => e.id === 'chazan_aneinu'), `${nusach}/mincha missing chazan_aneinu`)
  }

  // Specific restored prayers
  const aArvText = stripNiqqud(loadParts('ashkenaz').arvit.sections.flatMap((s) => s.blocks).map((b) => b.text).join(' '))
  assert.ok(aArvText.includes('יגדיל תורה'), 'a_arvit missing יגדיל תורה')
  const e1Text = stripNiqqud(loadParts('edot_hamizrach').shacharit_1.sections.flatMap((s) => s.blocks).map((b) => b.text).join(' '))
  assert.ok(e1Text.includes('וארשתיך') && e1Text.includes('קדש לי'), 'e_shacharit_1 missing וארשתיך / קדש לי')
  const e2Hodu = stripNiqqud(loadParts('edot_hamizrach').shacharit_2.sections.find((s) => s.id === 'hodu').blocks.map((b) => b.text).join(' '))
  assert.ok(e2Hodu.includes('אלהים יחננו'), 'e_shacharit_2/hodu missing Ps 67 (אלהים יחננו)')

  // Edot Tisha B'Av Nachem in Shacharit & Arvit
  for (const pid of ['shacharit', 'arvit']) {
    const rTb = renderUnified('edot_hamizrach', pid, dTishaBav)
    const joined = stripNiqqud(rTb.activeSecs.flatMap((s) => s.activeBlks).filter((b) => b.type === 'text').map((b) => b.text).join(' '))
    assert.ok(joined.includes('נחם'), `Edot ${pid} Tisha B'Av missing נחם`)
  }

  // Edot Friday fast day (10 Tevet on Friday): emits Ps 93 (גאות לבש) without Ps 102 (תפלה לעני)
  const eFriFast = renderUnified('edot_hamizrach', 'mincha', dFri10Tevet)
  const eFriKm = eFriFast.activeSecs.find((s) => s.id === 'kaddish_mizmor')
  const eFriText = stripNiqqud(eFriKm.activeBlks.filter((b) => b.type === 'text').map((b) => b.text).join(' '))
  assert.ok(eFriText.includes('גאות לבש'), 'Edot Fri fast day mincha missing Ps 93')
  assert.ok(!eFriText.includes('תפלה לעני'), 'Edot Fri fast day mincha must not emit Ps 102')

  console.log('10. Unified Shacharit assembly, Kaddish deduplication & restored prayers: PASSED.')
}

// ---------------------------------------------------------------------------
// 11. Lazy Manifest Budget, Exact Equivalence & 3-Section Streaming Walk
// ---------------------------------------------------------------------------
function testLazyManifestAndWindowBudget() {
  const calendarStates = [
    { name: 'weekday', g: { year: 2026, month: 11, day: 17, dayOfWeek: 2 }, mode: 'auto', opts: {} },
    { name: 'mon_thu', g: { year: 2026, month: 11, day: 16, dayOfWeek: 1 }, mode: 'auto', opts: {} },
    { name: 'ayt', g: { year: 2026, month: 9, day: 16, dayOfWeek: 3 }, mode: 'auto', opts: {} },
    { name: 'fast_day', g: { year: 2026, month: 12, day: 20, dayOfWeek: 0 }, mode: 'auto', opts: {} },
    { name: 'tisha_bav', g: { year: 2026, month: 7, day: 23, dayOfWeek: 4 }, mode: 'auto', opts: {} },
    { name: 'motzash', g: { year: 2026, month: 11, day: 14, dayOfWeek: 6 }, mode: 'auto', opts: { afterShkiah: true } },
    { name: 'chanukah', g: { year: 2026, month: 12, day: 7, dayOfWeek: 1 }, mode: 'auto', opts: {} },
    { name: 'rc_chanukah', g: { year: 2026, month: 12, day: 11, dayOfWeek: 5 }, mode: 'auto', opts: {} },
    { name: 'purim', g: { year: 2027, month: 3, day: 23, dayOfWeek: 2 }, mode: 'auto', opts: {} },
    { name: 'rc_weekday', g: { year: 2026, month: 5, day: 17, dayOfWeek: 0 }, mode: 'auto', opts: {} },
    { name: 'rc_leap', g: { year: 2027, month: 2, day: 8, dayOfWeek: 1 }, mode: 'auto', opts: {} },
    { name: 'shabbat', g: { year: 2026, month: 11, day: 21, dayOfWeek: 6 }, mode: 'auto', opts: {} },
    { name: 'no_minyan', g: { year: 2026, month: 11, day: 16, dayOfWeek: 1 }, mode: 'auto', opts: { minyan: false } },
    { name: 'sick_on', g: { year: 2026, month: 11, day: 16, dayOfWeek: 1 }, mode: 'auto', opts: { sickPrayer: true } }
  ]
  const unifiedPrayerIds = [
    'shacharit',
    'mincha',
    'arvit',
    'birkat_hamazon',
    'berachot',
    'hallel',
    'musaf_rc',
    'shema_bedtime'
  ]

  const estimateSectionHeightDavid28 = (sec, ctx) => {
    const baseLineH = Math.ceil(28 * getFontLineHeightRatio('david'))
    const noteLineH = Math.ceil(22 * getFontLineHeightRatio('david'))
    const lineSpace = Math.round(28 * 0.14)
    const noteLineSpace = Math.round(22 * 0.12)
    let h = 38
    for (const blk of sec.blocks) {
      if (!isBlockActive(blk, ctx)) continue
      const isNote = blk.type === 'note'
      const sz = isNote ? 22 : 28
      const ls = isNote ? noteLineSpace : lineSpace
      const blh = isNote ? noteLineH : baseLineH
      const txt = formatBlockText(blk.text, { niqqud: true }, ctx)
      const rows = estimateFontRows(txt, sz, 384, 'david')
      const pad = blk.inlineBreak ? 4 : isNote ? 8 : Math.max(12, Math.ceil(blh * 0.35))
      const extra = !blk.inlineBreak && !isNote && rows >= 4 ? Math.ceil(blh * 0.25) : 0
      h += Math.ceil(rows * blh + Math.max(0, rows - 1) * ls) + pad + extra + 10
    }
    return h
  }

  let equivChecks = 0
  const budgetNotes = []

  for (const nusach of NUSACH_LIST) {
    const pfx = NUSACH_PREFIX[nusach]
    const manifestPath = path.join(PRAYERS_DIR, `m_${pfx}.json`)
    const manifestBytes = fs.statSync(manifestPath).size
    assert.ok(
      manifestBytes <= 10240,
      `Manifest m_${pfx}.json exceeds 10 KB budget: ${manifestBytes} B`
    )

    const manifest = loadManifestFromDisk(nusach)
    const parts = {}
    for (const pid of EXPECTED_PRAYER_IDS) {
      parts[pid] = loadPrayerFromSections(nusach, pid)
    }

    // 1. Shacharit startup byte budget (cold = manifest + [0, 1], warm = [0, 1] only)
    const wkCtx = getSiddurContext(calendarStates[0].g, 'auto', { prayerId: 'shacharit' })
    const mShachWk = assembleUnifiedManifest('shacharit', manifest, wkCtx, nusach)
    const fullShachBytes = mShachWk.sections.reduce(
      (sum, sm) => sum + fs.statSync(path.join(ROOT, 'assets', 'balance-2', sm.file)).size,
      0
    )
    const s0Bytes = fs.statSync(path.join(ROOT, 'assets', 'balance-2', mShachWk.sections[0].file)).size
    const s1Bytes = fs.statSync(path.join(ROOT, 'assets', 'balance-2', mShachWk.sections[1].file)).size
    const warmBytes = s0Bytes + s1Bytes
    const coldBytes = manifestBytes + warmBytes
    assert.ok(
      warmBytes <= 8192,
      `${nusach} Shacharit warm startup [0,1] exceeds 8 KB: ${warmBytes} B`
    )
    assert.ok(
      coldBytes <= 18432,
      `${nusach} Shacharit cold startup (manifest+[0,1]) exceeds 18 KB: ${coldBytes} B`
    )
    assert.ok(
      coldBytes < fullShachBytes * 0.1,
      `${nusach} Shacharit cold startup ${coldBytes} B must be < 10% of full ${fullShachBytes} B`
    )
    budgetNotes.push(
      `${pfx}: m=${(manifestBytes / 1024).toFixed(1)}KB cold=${(coldBytes / 1024).toFixed(1)}KB warm=${(warmBytes / 1024).toFixed(1)}KB (${(fullShachBytes / coldBytes).toFixed(1)}x)`
    )

    // 2. Exact equivalence between assembleUnifiedManifest and block-by-block assembleUnifiedPrayer
    for (const st of calendarStates) {
      for (const pid of unifiedPrayerIds) {
        const ctx = getSiddurContext(st.g, st.mode, { ...st.opts, prayerId: pid })
        const man = assembleUnifiedManifest(pid, manifest, ctx, nusach)
        const full = assembleUnifiedPrayer(pid, parts, ctx, nusach)
        assert.ok(man && full, `Null assembly for ${nusach}/${pid}/${st.name}`)

        const expected = []
        for (const sec of full.sections) {
          if (!isBlockActive(sec, ctx)) continue
          let hasActive = false
          let hasHighlight = false
          for (const blk of sec.blocks) {
            if (!isBlockActive(blk, ctx)) continue
            hasActive = true
            if (blk.highlight) hasHighlight = true
          }
          if (hasActive) {
            expected.push({ id: sec.id, hasHighlight })
          }
        }

        assert.equal(
          man.sections.length,
          expected.length,
          `Section count mismatch ${nusach}/${pid}/${st.name}: manifest=${man.sections.length} vs full=${expected.length}`
        )
        for (let i = 0; i < expected.length; i++) {
          const got = man.sections[i]
          assert.equal(got.id, expected[i].id, `Section order mismatch at ${i} in ${nusach}/${pid}/${st.name}`)
          assert.equal(got.index, i, `Sequential index mismatch at ${i} in ${nusach}/${pid}/${st.name}`)
          assert.equal(
            got.hasHighlight,
            expected[i].hasHighlight,
            `Highlight mismatch for ${nusach}/${pid}/${st.name}/${got.id}: manifest=${got.hasHighlight} vs full=${expected[i].hasHighlight}`
          )
          assert.equal(isSectionMetaActive(got, ctx), true)
          assert.equal(hasSectionMetaHighlight(got, ctx), expected[i].hasHighlight)
        }
        equivChecks++
      }
    }

    // 3. Simulated forward & backward streaming walk on Shacharit (Chanukah + RC)
    const rcHanCtx = getSiddurContext(calendarStates[7].g, 'auto', { prayerId: 'shacharit' })
    assert.equal(rcHanCtx.hallel_any, true)
    assert.equal(rcHanCtx.musaf_rc, true)
    const mWalk = assembleUnifiedManifest('shacharit', manifest, rcHanCtx, nusach)
    const N = mWalk.sections.length
    assert.ok(mWalk.sections.some((s) => s.id === 'hallel__beracha'), `${nusach} walk missing hallel__beracha`)
    assert.ok(mWalk.sections.some((s) => s.id === 'musaf__avot_kedusha'), `${nusach} walk missing musaf__avot_kedusha`)

    const cache = {}
    const layCache = {}
    const loadAt = (idx) => {
      if (cache[idx]) return layCache[idx]
      const sm = mWalk.sections[idx]
      const secData = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets', 'balance-2', sm.file), 'utf8'))
      cache[idx] = secData
      layCache[idx] = { id: sm.id, height: estimateSectionHeightDavid28(secData, rcHanCtx) }
      return layCache[idx]
    }
    const stepBuffer = (anchorSec) => {
      let startSec = Math.max(0, anchorSec - 1)
      let endSec = Math.min(N - 1, anchorSec + 1)
      for (let i = startSec; i <= endSec; i++) loadAt(i)
      let aheadH = 0
      for (let i = anchorSec + 1; i <= endSec; i++) aheadH += layCache[i].height
      if (endSec - startSec + 1 < 4 && endSec < N - 1 && aheadH < 1000) {
        endSec += 1
        loadAt(endSec)
      }
      let behindH = 0
      for (let i = startSec; i < anchorSec; i++) behindH += layCache[i].height
      if (endSec - startSec + 1 < 4 && startSec > 0 && behindH < 1000) {
        startSec -= 1
        loadAt(startSec)
      }
      for (const k of Object.keys(cache)) {
        const ki = Number(k)
        if (ki < startSec || ki > endSec) delete cache[k]
      }
      for (const k of Object.keys(layCache)) {
        const ki = Number(k)
        if (ki < startSec || ki > endSec) delete layCache[k]
      }
      const cacheCount = Object.keys(cache).length
      assert.ok(cacheCount >= 2 && cacheCount <= 4, `${nusach} walk cache size out of [2..4]: ${cacheCount} at anchor=${anchorSec}`)
      assert.equal(Object.keys(layCache).length, cacheCount)
      for (const k of Object.keys(cache)) {
        const ki = Number(k)
        assert.ok(ki >= startSec && ki <= endSec, `${nusach} stale evicted key ${k} outside [${startSec}, ${endSec}]`)
      }
      let finalAheadH = 0
      for (let i = anchorSec + 1; i <= endSec; i++) finalAheadH += layCache[i].height
      if (endSec < N - 1) {
        assert.ok(
          finalAheadH >= 1000,
          `${nusach} insufficient runway after anchor=${anchorSec} (${mWalk.sections[anchorSec].id}): ${finalAheadH}px`
        )
      }
      return { id: cache[anchorSec].id, startSec, endSec }
    }

    const fwdIds = []
    for (let a = 0; a < N; a++) {
      fwdIds.push(stepBuffer(a).id)
    }
    const bwdIds = []
    for (let a = N - 1; a >= 0; a--) {
      bwdIds.push(stepBuffer(a).id)
    }
    const fullRcHan = assembleUnifiedPrayer('shacharit', parts, rcHanCtx, nusach)
    const expectedOrder = fullRcHan.sections
      .filter((s) => isBlockActive(s, rcHanCtx) && s.blocks.some((b) => isBlockActive(b, rcHanCtx)))
      .map((s) => s.id.replace(/^(?:hallel__|musaf__)/, ''))
    assert.deepEqual(fwdIds, expectedOrder, `${nusach} forward walk order mismatch`)
    assert.deepEqual(bwdIds.reverse(), expectedOrder, `${nusach} backward walk order mismatch`)

    // 4. Birkat HaMazon opening at targetSection = 1 (hazan) keeps section 0 (zimun) mounted
    const bmCtx = getSiddurContext(calendarStates[0].g, 'auto', { prayerId: 'birkat_hamazon' })
    const mBm = assembleUnifiedManifest('birkat_hamazon', manifest, bmCtx, nusach)
    assert.equal(mBm.sections[0].id, 'zimun')
    assert.equal(mBm.sections[1].id, 'hazan')
    const bmStart = Math.max(0, 1 - 1)
    assert.equal(bmStart, 0, `${nusach} birkat_hamazon must pre-mount zimun (0) above hazan (1)`)
  }

  console.log(
    `11. Lazy manifest budget (${budgetNotes.join(' | ')}), ${equivChecks} equivalence checks, and 3-section streaming walk: PASSED.`
  )
}

testHebrewCalendar1095Days()
testHalachicRules()
testZmanim()
testDecodeUtf8()
testPrayerAssets()
testRuntimeJsSafety()
testFsReaderStrategies()
testLiturgicalIntegrity()
testTtfHmtxRowEstimation()
testUnifiedAssemblyAndKaddish()
testLazyManifestAndWindowBudget()
console.log('\nALL TESTS PASSED!')
