import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { BIRKAT_HAMAZON } from '../data/birkat-hamazon.js'
import {
  gregorianToHebrew,
  formatHebrewDate,
  getBirkatContext,
  isBlockActive
} from '../utils/hebrew-calendar.js'
import { formatBlockText, stripNiqqud, estimateDavidLibreRows } from '../utils/text-format.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(__dirname, '..')

console.log('1. Verifying Hebrew calendar against ICU oracle across 2025-2027...')
const icuFmt = new Intl.DateTimeFormat('en-u-ca-hebrew', {
  year: 'numeric',
  month: 'long',
  day: 'numeric'
})

const ICU_MONTH_MAP = {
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

let checkedDays = 0
for (let year = 2025; year <= 2027; year++) {
  for (let month = 1; month <= 12; month++) {
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate()
    for (let day = 1; day <= daysInMonth; day++) {
      const dt = new Date(Date.UTC(year, month - 1, day, 12, 0, 0))
      const parts = icuFmt.formatToParts(dt)
      const icuDay = Number(parts.find((p) => p.type === 'day').value)
      const icuMonthName = parts.find((p) => p.type === 'month').value
      const icuYear = Number(parts.find((p) => p.type === 'year').value)
      const expectedMonth = ICU_MONTH_MAP[icuMonthName]
      assert.ok(expectedMonth, `Unknown ICU month name: ${icuMonthName}`)

      const got = gregorianToHebrew(year, month, day)
      assert.equal(
        got.year,
        icuYear,
        `Year mismatch on ${year}-${month}-${day}: got ${got.year}, expected ${icuYear}`
      )
      assert.equal(
        got.month,
        expectedMonth,
        `Month mismatch on ${year}-${month}-${day}: got ${got.month}, expected ${expectedMonth} (${icuMonthName})`
      )
      assert.equal(
        got.day,
        icuDay,
        `Day mismatch on ${year}-${month}-${day}: got ${got.day}, expected ${icuDay}`
      )
      checkedDays++
    }
  }
}
console.log(`   PASS: ${checkedDays} consecutive dates (2025-2027) matched ICU 100%!`)

console.log('2. Verifying >= 8 halachic Birkat HaMazon context cases...')
const contextCases = [
  {
    name: '2026-12-09 (29 Kislev 5787 - Chanukah weekday)',
    date: { year: 2026, month: 12, day: 9, dayOfWeek: 3 },
    check: (c) => {
      assert.equal(c.hDate.year, 5787)
      assert.equal(c.hDate.month, 9)
      assert.equal(c.hDate.day, 29)
      assert.equal(c.hebrewDateStr, 'כ״ט בכסלו תשפ״ז')
      assert.equal(c.chanukah, true)
      assert.equal(c.festive, true)
      assert.equal(c.weekday, false)
      assert.equal(c.rosh_chodesh, false)
      assert.equal(c.useMigdol, false)
    }
  },
  {
    name: '2026-12-10 (30 Kislev 5787 - Rosh Chodesh + Chanukah)',
    date: { year: 2026, month: 12, day: 10, dayOfWeek: 4 },
    check: (c) => {
      assert.equal(c.chanukah, true)
      assert.equal(c.rosh_chodesh, true)
      assert.equal(c.yaale_veyavo, true)
      assert.equal(c.yaaleVeyavoPhrase, 'רֹאשׁ הַחֹדֶשׁ הַזֶּה')
      assert.equal(c.useMigdol, true)
    }
  },
  {
    name: '2026-12-05 (25 Kislev 5787 - Shabbat + Chanukah)',
    date: { year: 2026, month: 12, day: 5, dayOfWeek: 6 },
    check: (c) => {
      assert.equal(c.shabbat, true)
      assert.equal(c.chanukah, true)
      assert.equal(c.useMigdol, true)
      assert.equal(c.festive, true)
    }
  },
  {
    name: '2026-12-15 (5 Tevet 5787 - Ordinary Tuesday)',
    date: { year: 2026, month: 12, day: 15, dayOfWeek: 2 },
    check: (c) => {
      assert.equal(c.weekday, true)
      assert.equal(c.festive, false)
      assert.equal(c.chanukah, false)
      assert.equal(c.rosh_chodesh, false)
      assert.equal(c.yaale_veyavo, false)
      assert.equal(c.useMigdol, false)
    }
  },
  {
    name: '2027-02-08 (1 Adar I 5787 - Leap year Rosh Chodesh)',
    date: { year: 2027, month: 2, day: 8, dayOfWeek: 1 },
    check: (c) => {
      assert.equal(c.hDate.isLeap, true)
      assert.equal(c.hDate.month, 12)
      assert.equal(c.hDate.monthName, 'אדר א׳')
      assert.equal(c.rosh_chodesh, true)
      assert.equal(c.yaale_veyavo, true)
      assert.equal(c.purim, false)
    }
  },
  {
    name: '2027-03-23 (14 Adar II 5787 - Purim in Leap year)',
    date: { year: 2027, month: 3, day: 23, dayOfWeek: 2 },
    check: (c) => {
      assert.equal(c.hDate.month, 13)
      assert.equal(c.hDate.monthName, 'אדר ב׳')
      assert.equal(c.purim, true)
      assert.equal(c.festive, true)
      assert.equal(c.useMigdol, false)
    }
  },
  {
    name: '2027-04-22 (15 Nisan 5787 - Pesach)',
    date: { year: 2027, month: 4, day: 22, dayOfWeek: 4 },
    check: (c) => {
      assert.equal(c.yaale_veyavo, true)
      assert.equal(c.yaaleVeyavoPhrase, 'חַג הַמַּצּוֹת הַזֶּה')
      assert.equal(c.yom_tov, true)
      assert.equal(c.useMigdol, true)
    }
  },
  {
    name: '2027-06-11 (6 Sivan 5787 - Shavuot)',
    date: { year: 2027, month: 6, day: 11, dayOfWeek: 5 },
    check: (c) => {
      assert.equal(c.yaale_veyavo, true)
      assert.equal(c.yaaleVeyavoPhrase, 'חַג הַשָּׁבֻעוֹת')
      assert.equal(c.yom_tov, true)
    }
  },
  {
    name: '2027-10-16 (15 Tishrei 5788 - Shabbat + Sukkot)',
    date: { year: 2027, month: 10, day: 16, dayOfWeek: 6 },
    check: (c) => {
      assert.equal(c.shabbat, true)
      assert.equal(c.sukkot, true)
      assert.equal(c.yom_tov, true)
      assert.equal(c.yaale_veyavo, true)
      assert.equal(c.yaaleVeyavoPhrase, 'חַג הַסֻּכּוֹת הַזֶּה')
      assert.equal(c.useMigdol, true)
    }
  },
  {
    name: '2025-10-02 (10 Tishrei 5786 - Yom Kippur)',
    date: { year: 2025, month: 10, day: 2, dayOfWeek: 4 },
    check: (c) => {
      assert.equal(c.yaale_veyavo, true)
      assert.equal(c.yaaleVeyavoPhrase, 'הַכִּפּוּרִים הַזֶּה')
    }
  },
  {
    name: 'Override modes check',
    date: { year: 2026, month: 12, day: 9, dayOfWeek: 3 },
    check: () => {
      const wd = getBirkatContext({ year: 2026, month: 12, day: 9, dayOfWeek: 3 }, 'weekday')
      assert.equal(wd.weekday, true)
      assert.equal(wd.chanukah, false)

      const sh = getBirkatContext({ year: 2026, month: 12, day: 15, dayOfWeek: 2 }, 'shabbat')
      assert.equal(sh.shabbat, true)
      assert.equal(sh.useMigdol, true)

      const pu = getBirkatContext({ year: 2026, month: 12, day: 15, dayOfWeek: 2 }, 'purim')
      assert.equal(pu.purim, true)
    }
  }
]

for (const tc of contextCases) {
  const c = getBirkatContext(tc.date, 'auto')
  tc.check(c)
}
console.log(`   PASS: All ${contextCases.length} halachic context test cases passed!`)

console.log('3. Verifying text formatting, niqqud, Divine Name modes, tokens, and visual RTL...')
const testStr = 'הוֹדוּ לַיהוָֹה כִּי טוֹב וּבָרוּךְ יְהֹוָה אֲשֶׁר יִבְטַח בַּיהוָֹה {MIGDOL} בְּיוֹם {DAY_PHRASE}'
const ctxShabbat = getBirkatContext({ year: 2026, month: 12, day: 5, dayOfWeek: 6 }, 'auto')
const ctxRoshChodesh = getBirkatContext({ year: 2026, month: 12, day: 10, dayOfWeek: 4 }, 'auto')

const fmtFull = formatBlockText(
  testStr,
  { niqqud: true, nameMode: 'full', rtlMode: 'native' },
  ctxRoshChodesh
)
assert.ok(fmtFull.includes('יְהֹוָה'))
assert.ok(fmtFull.includes('מִגְדּוֹל'))
assert.ok(fmtFull.includes('רֹאשׁ הַחֹדֶשׁ הַזֶּה'))

const fmtYy = formatBlockText(
  testStr,
  { niqqud: true, nameMode: 'yy', rtlMode: 'native' },
  ctxShabbat
)
assert.ok(fmtYy.includes('לַיְיָ'))
assert.ok(fmtYy.includes('בַּיְיָ'))
assert.ok(fmtYy.includes('יְיָ'))
assert.ok(!fmtYy.includes('יהו'))

const fmtHey = formatBlockText(
  testStr,
  { niqqud: false, nameMode: 'hey', rtlMode: 'native' },
  { useMigdol: false, yaaleVeyavoPhrase: '' }
)
assert.ok(fmtHey.includes('לה׳'))
assert.ok(fmtHey.includes('בה׳'))
assert.ok(fmtHey.includes('ה׳'))
assert.ok(fmtHey.includes('מגדיל'))
assert.equal(/[\u0591-\u05C7]/.test(fmtHey), false, 'Niqqud should be stripped when niqqud=false')

// Also test real BIRKAT_HAMAZON dataset blocks under yy and hey modes
for (const sec of BIRKAT_HAMAZON.sections) {
  for (const blk of sec.blocks) {
    const asYy = formatBlockText(blk.text, { niqqud: true, nameMode: 'yy', rtlMode: 'native' }, ctxShabbat)
    assert.equal(/י[\u0591-\u05C7]*ה[\u0591-\u05C7]*ו[\u0591-\u05C7]*ה/.test(asYy), false)
    const asHey = formatBlockText(blk.text, { niqqud: false, nameMode: 'hey', rtlMode: 'native' }, ctxShabbat)
    assert.equal(/[\u0591-\u05C7]/.test(asHey), false)
  }
}

const fmtVisual = formatBlockText(
  'ברכה (ראשונה): 123',
  { niqqud: false, nameMode: 'full', rtlMode: 'visual', textSize: 34 },
  ctxShabbat
)
assert.equal(fmtVisual, '123 :(הנושאר) הכרב')

// Verify dataset integrity & runtime conditional filtering
assert.equal(BIRKAT_HAMAZON.sections.length, 6)
const bonehBlocksChanukah = BIRKAT_HAMAZON.sections[3].blocks.filter((b) =>
  isBlockActive(b, getBirkatContext({ year: 2026, month: 12, day: 9, dayOfWeek: 3 }, 'auto'))
)
assert.equal(bonehBlocksChanukah.length, 2) // rachem, uvneh
const bonehBlocksRC = BIRKAT_HAMAZON.sections[3].blocks.filter((b) =>
  isBlockActive(b, ctxRoshChodesh)
)
assert.equal(bonehBlocksRC.length, 3) // rachem, yaale_veyavo, uvneh

// Verify block length ceiling (<= 650 UTF-16 chars per TEXT widget)
for (const sec of BIRKAT_HAMAZON.sections) {
  for (const blk of sec.blocks) {
    assert.ok(
      blk.text.length <= 650,
      `Block too long in ${sec.id}: ${blk.text.length} chars > 650`
    )
  }
}

// Verify David Libre row estimator
const hazanText = BIRKAT_HAMAZON.sections[1].blocks[0].text
assert.equal(
  estimateDavidLibreRows(hazanText, 34, 384),
  estimateDavidLibreRows(stripNiqqud(hazanText), 34, 384),
  'estimateDavidLibreRows should be invariant to niqqud combining marks'
)
assert.equal(estimateDavidLibreRows('רַבּוֹתַי נְבָרֵךְ:', 34, 384), 1)
assert.equal(estimateDavidLibreRows('שלום\nעולם\nטוב', 34, 384), 3)
const hazanRows = estimateDavidLibreRows(hazanText, 34, 384)
assert.ok(
  hazanRows >= 10 && hazanRows <= 15,
  `Expected Hazan rows in [10, 15], got ${hazanRows}`
)
console.log('   PASS: All text formatting, Divine Name, row estimation, and section filtering checks passed!')

console.log('4. Verifying Zepp OS JS compatibility (no Promise, async, await, eval, new Function, Intl)...')
const codeDirs = ['page', 'utils', 'data']
const filesToScan = [resolve(ROOT, 'app.js')]
for (const d of codeDirs) {
  const dirPath = resolve(ROOT, d)
  for (const fname of readdirSync(dirPath)) {
    if (fname.endsWith('.js')) filesToScan.push(resolve(dirPath, fname))
  }
}

const forbiddenPatterns = [
  { name: 'Promise', regex: /\bPromise\b/ },
  { name: 'async', regex: /\basync\s+/ },
  { name: 'await', regex: /\bawait\s+/ },
  { name: 'eval(', regex: /\beval\s*\(/ },
  { name: 'new Function', regex: /\bnew\s+Function\b/ },
  { name: 'Intl.', regex: /\bIntl\./ }
]

for (const filePath of filesToScan) {
  const raw = readFileSync(filePath, 'utf8')
  const src = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
  for (const pat of forbiddenPatterns) {
    assert.equal(
      pat.regex.test(src),
      false,
      `Forbidden Zepp OS construct "${pat.name}" found in ${filePath}`
    )
  }
}
console.log(`   PASS: Scanned ${filesToScan.length} runtime JS files — zero forbidden Zepp OS constructs!`)
