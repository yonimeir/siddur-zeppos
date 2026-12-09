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
  isBlockActive
} from '../utils/hebrew-calendar.js'
import {
  stripNiqqud,
  formatBlockText,
  estimateDavidLibreRows,
  estimateFontRows,
  decodeUtf8
} from '../utils/text-format.js'
import { FONT_LIST, FONT_CONFIGS, getFontAssetPath } from '../utils/fonts.js'
import { readTextFromFs } from '../utils/fs-reader.js'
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

  // 2e. Ordinary Rosh Chodesh (1 Iyar): Half Hallel + Musaf RC + no Tachanun
  const iyar1 = findHebrewDate(2, 1, 2026, 2026)
  const ctxRcOrd = getSiddurContext(iyar1.g, 'auto')
  assert.equal(ctxRcOrd.rosh_chodesh, true)
  assert.equal(ctxRcOrd.hallel_half, true)
  assert.equal(ctxRcOrd.hallel_full, false)
  assert.equal(ctxRcOrd.musaf_rc, true)
  assert.equal(ctxRcOrd.tachanun, false)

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

  // 2h. Shemini Atzeret (22 Tishrei) starts Mashiv HaRuach in Israel
  const tish22 = findHebrewDate(7, 22, 2026, 2026)
  const ctxSA = getSiddurContext(tish22.g, 'auto')
  assert.equal(ctxSA.shemini_atzeret, true)
  assert.equal(ctxSA.mashiv_haruach, true)
  assert.equal(ctxSA.hallel_full, true)

  // 2i. Fast Days (10 Tevet 2025-12-30 & Ta'anit Esther 11 Adar when 13 Adar is Shabbat)
  const tev10 = findHebrewDate(10, 10, 2025, 2026)
  assert.equal(getSiddurContext(tev10.g, 'auto').fast_day, true)
  // 2024 had leap year Adar II where 13 Adar II was Shabbat -> 11 Adar II (2024-03-21, Thu) was Ta'anit Esther
  const taanitEst2024 = getSiddurContext({ year: 2024, month: 3, day: 21, dayOfWeek: 4 }, 'auto')
  assert.equal(taanitEst2024.fast_day, true)
  assert.equal(taanitEst2024.tachanun_long, true)

  // 2j. Aseret Yemei Teshuva (5 Tishrei)
  const tish5 = findHebrewDate(7, 5, 2026, 2026)
  const ctxAyt = getSiddurContext(tish5.g, 'auto')
  assert.equal(ctxAyt.aseret_yemei_teshuva, true)
  assert.equal(ctxAyt.tachanun, true)
  assert.equal(ctxAyt.ledavid_elul, true)

  // 2k. Regular Monday (long Tachanun) vs Friday Mincha (no Tachanun) vs Elul LeDavid vs Cheshvan
  const marhesh = findHebrewDate(8, 15, 2026, 2026) // Cheshvan 15, no holidays
  assert.equal(getSiddurContext(marhesh.g, 'auto').ledavid_elul, false)
  const ctxFriMincha = getSiddurContext(
    { year: 2026, month: 11, day: 13, dayOfWeek: 5 },
    'auto',
    { prayerId: 'mincha' }
  )
  assert.equal(ctxFriMincha.tachanun, false)
  assert.equal(ctxFriMincha.no_tachanun, true)

  // 2l. Evening rollover after Shkiah + Motzaei Shabbat
  const satEve = getSiddurContext(
    { year: 2026, month: 11, day: 14, dayOfWeek: 6 },
    'auto',
    { afterShkiah: true, prayerId: 'arvit' }
  )
  assert.equal(satEve.motzaei_shabbat, true)
  assert.equal(satEve.effectiveDow, 0)
  assert.ok(satEve.displayDateStr.startsWith('אור ל־'))

  // 2m. isBlockActive compound logic (`!`, `|`, `&`)
  assert.equal(isBlockActive({ cond: 'chanukah|purim' }, ctxHan), true)
  assert.equal(isBlockActive({ cond: 'chanukah|purim' }, ctxRcOrd), false)
  assert.equal(isBlockActive({ cond: 'rosh_chodesh&musaf_rc' }, ctxRcOrd), true)
  assert.equal(isBlockActive({ cond: '!shabbat' }, { shabbat: false }), true)
  assert.equal(isBlockActive({ cond: 'dow_3' }, getSiddurContext({ year: 2026, month: 12, day: 9, dayOfWeek: 3 }, 'auto')), true)

  console.log('2. Eretz Yisrael halachic rules: 20+ scenarios PASSED.')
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
  assert.equal(getSmartPrayerRecommendation(480, zw).heroPrayerId, 'shacharit_1')
  assert.equal(getSmartPrayerRecommendation(840, zw).heroPrayerId, 'mincha')
  assert.equal(getSmartPrayerRecommendation(1100, zw).heroPrayerId, 'arvit')
  assert.equal(getSmartPrayerRecommendation(1100, zw).isAfterShkiah, true)
  assert.equal(getSmartPrayerRecommendation(200, zw).isAfterShkiah, false)

  console.log('3. Solar Zmanim, Israel DST & smart recommendations PASSED.')
}

// ---------------------------------------------------------------------------
// 4. UTF-8 Decoder Check
// ---------------------------------------------------------------------------
function testDecodeUtf8() {
  const sampleFile = path.join(PRAYERS_DIR, 'a_shacharit_4.json')
  const buf = fs.readFileSync(sampleFile)
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
  const decoded = decodeUtf8(ab, buf.byteLength)
  assert.equal(decoded, buf.toString('utf8'))
  console.log('4. decodeUtf8 byte-for-byte match PASSED.')
}

// ---------------------------------------------------------------------------
// 5. All 36 Prayer JSON Assets + All 5 Font Cmaps + Fixed יְיָ Check
// ---------------------------------------------------------------------------
function testPrayerAssets() {
  assert.ok(
    !fs.existsSync(path.join(ROOT, 'assets', 'raw', 'prayers')),
    'Old assets/raw/prayers directory must not exist'
  )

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

  const uiChars = '•—־׳״°0123456789()[]{}:;,.!?-" '
  let fileCount = 0
  let totalBlocks = 0
  let maxLen = 0
  const heyWordRe = /(?:^|[\s.,:;([{"'״׳־]|[בלהומכש])ה׳(?=$|[\s.,:;!?)\]}"'״׳־])/

  for (const nusach of NUSACH_LIST) {
    const prefix = NUSACH_PREFIX[nusach]
    for (const pid of EXPECTED_PRAYER_IDS) {
      const fpath = path.join(PRAYERS_DIR, `${prefix}_${pid}.json`)
      assert.ok(fs.existsSync(fpath), `Missing prayer JSON: ${prefix}_${pid}.json`)
      const p = JSON.parse(fs.readFileSync(fpath, 'utf8'))
      fileCount++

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
      for (const sec of p.sections) {
        assert.ok(Array.isArray(sec.blocks) && sec.blocks.length > 0, `${nusach}/${pid}/${sec.id} empty`)
        if (sec.cond) blockConds.add(sec.cond)
        for (const blk of sec.blocks) {
          totalBlocks++
          assert.ok(typeof blk.text === 'string' && blk.text.length > 0)
          assert.ok(
            blk.text.length <= 650,
            `Block > 650 chars (${blk.text.length}) in ${nusach}/${pid}/${sec.id}`
          )
          if (blk.text.length > maxLen) maxLen = blk.text.length
          assert.ok(!/<[^>]+>/.test(blk.text), `Stray HTML in ${nusach}/${pid}/${sec.id}`)
          assert.ok(
            !/[\u0591-\u05AF\u05BD\u200B-\u200F\u2011]/.test(blk.text),
            `Forbidden cantillation/meteg/control char in ${nusach}/${pid}/${sec.id}`
          )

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

  // Verify fixed יְיָ / יי normalization preserves ordinary words like חיים and יהי
  const sampleRaw = 'חַיִּים בְּשָׁלוֹם יְהֹוָה ה׳ לְה׳ בְּיְיָ וְיְיָ יְהִי'
  assert.equal(
    formatBlockText(sampleRaw, { nameMode: 'full', niqqud: true }, {}),
    'חַיִּים בְּשָׁלוֹם יְיָ יְיָ לְיְיָ בְּיְיָ וְיְיָ יְהִי'
  )
  assert.equal(
    formatBlockText(sampleRaw, { nameMode: 'hey', niqqud: false }, {}),
    'חיים בשלום יי יי ליי ביי ויי יהי'
  )

  for (const fontId of FONT_LIST) {
    assert.ok(FONT_CONFIGS[fontId] && typeof FONT_CONFIGS[fontId].label === 'string')
    const rows = estimateFontRows('שמע ישראל יהוה אלהינו יהוה אחד ברוך שם כבוד מלכותו לעולם ועד', 34, 384, fontId)
    assert.ok(rows >= 1 && rows <= 6, `Unexpected row estimate for font=${fontId}: ${rows}`)
  }

  console.log(
    `5. Verified all ${fileCount}/36 prayer JSONs (${totalBlocks} blocks, max ${maxLen} chars, 0 missing glyphs across all 5 TTF fonts).`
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

  const settingsSrc = fs.readFileSync(path.join(ROOT, 'page', 'settings.js'), 'utf8')
  assert.ok(!settingsSrc.includes('שם ה׳'), 'page/settings.js must not contain שם ה׳ toggle')
  assert.ok(!settingsSrc.includes('nameMode'), 'page/settings.js must not reference nameMode')

  console.log(`6. Runtime JS ES6/Zepp-OS safety check: ${runtimeFiles.length} files PASSED.`)
}

// ---------------------------------------------------------------------------
// 7. FS Reader Multi-Strategy Tests
// ---------------------------------------------------------------------------
function testFsReaderStrategies() {
  const sampleRel = 'p/a_birkat_hamazon.json'
  const sampleBuf = fs.readFileSync(path.join(PRAYERS_DIR, 'a_birkat_hamazon.json'))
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

testHebrewCalendar1095Days()
testHalachicRules()
testZmanim()
testDecodeUtf8()
testPrayerAssets()
testRuntimeJsSafety()
testFsReaderStrategies()
console.log('\nALL TESTS PASSED!')
