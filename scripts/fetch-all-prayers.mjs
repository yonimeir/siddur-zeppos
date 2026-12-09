#!/usr/bin/env node
/**
 * Build all 36 offline Siddur prayer JSON assets across:
 *   - ashkenaz (אשכנז)
 *   - sfard (ספרד)
 *   - edot_hamizrach (עדות המזרח)
 * Reading from .cache/sefaria/ first (falling back to Sefaria v3 API via curl on cache miss).
 * Enforces:
 *   - Clean UTF-8 text without HTML, cantillation, Meteg, NBH, zero-width control chars, or missing DavidLibre glyphs
 *   - Eretz Yisrael halachic customs (omits diaspora Baruch Hashem L'Olam / Yir'u Eineinu in Arvit, etc.)
 *   - Every block <= 580 UTF-16 chars (strictly <= 640) for Zepp OS rendering stability
 */

import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const CACHE_DIR = path.join(ROOT, '.cache', 'sefaria')
const OUT_DIR = path.join(ROOT, 'assets', 'balance-2', 'p')
const TTF_PATH = path.join(ROOT, 'assets', 'balance-2', 'fonts', 'DavidLibre-Regular.ttf')
const NUSACH_PREFIX = {
  ashkenaz: 'a',
  sfard: 's',
  edot_hamizrach: 'e'
}

const MAX_BLOCK_LEN = 560

// ---------------------------------------------------------------------------
// 1. Sefaria Cache + Fetcher
// ---------------------------------------------------------------------------

function refToCacheFile(ref) {
  const safe = ref
    .replace(/,\s*/g, '__')
    .replace(/\s+/g, '_')
    .replace(/\//g, '_')
  return path.join(CACHE_DIR, safe + '.json')
}

function flattenSegments(node, out = []) {
  if (typeof node === 'string') {
    out.push(node)
  } else if (Array.isArray(node)) {
    for (const item of node) flattenSegments(item, out)
  }
  return out
}

const refCache = new Map()

function loadRef(ref) {
  if (refCache.has(ref)) return refCache.get(ref)
  const filePath = refToCacheFile(ref)
  let rawJson
  if (fs.existsSync(filePath)) {
    rawJson = fs.readFileSync(filePath, 'utf8')
  } else {
    fs.mkdirSync(CACHE_DIR, { recursive: true })
    const url = `https://www.sefaria.org/api/v3/texts/${encodeURIComponent(ref)}?version=hebrew`
    rawJson = execFileSync('curl', ['-sfL', '--max-time', '25', url], {
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024
    })
    fs.writeFileSync(filePath, rawJson, 'utf8')
  }
  const data = JSON.parse(rawJson)
  let he = null
  if (Array.isArray(data.versions)) {
    const hv = data.versions.find((v) => v.language === 'he')
    if (hv) he = hv.text
  }
  if (he == null) he = data.he || data.text || []
  const segs = flattenSegments(he)
  refCache.set(ref, segs)
  return segs
}

function seg(ref, idx) {
  const arr = loadRef(ref)
  if (idx < 0 || idx >= arr.length) {
    throw new Error(`Segment out of bounds: ${ref}[${idx}] (len=${arr.length})`)
  }
  return arr[idx]
}

function segsRange(ref, start = 0, end = null) {
  const arr = loadRef(ref)
  const stop = end == null ? arr.length : Math.min(end, arr.length)
  return arr.slice(start, stop)
}

// ---------------------------------------------------------------------------
// 2. HTML & Unicode Cleaner + Safe Block Splitter
// ---------------------------------------------------------------------------

function stripNiqqudPlain(str) {
  return String(str || '').replace(/[\u0591-\u05BD\u05BF\u05C1\u05C2\u05C4\u05C5\u05C7]/g, '')
}

function decodeEntities(str) {
  return str
    .replace(/&nbsp;/gi, ' ')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#([0-9]+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
}

function cleanText(raw, opts = {}) {
  if (!raw) return ''
  let s = String(raw)

  // Convert line breaks before stripping tags
  s = s.replace(/<br\s*\/?>/gi, '\n')

  // Remove inline biblical/halachic parenthetical citations inside <small>(...)</small>
  s = s.replace(
    /<small>\s*\((?:תהי?לים|בראשית|שמות|ויקרא|במדבר|דברים|ישעיה|מלכים|שמואל|דברי הימים|משלי|איוב|שיר השירים|קהלת|מלאכי|צפניה|מיכה|זכריה|חגי|יואל|הושע|עמוס|בא"ח|או"ח|רמ"א|טור|סנסן|מגן אברהם|מנחות|ירושלמי|סנהדרין|סוטה|בבלי|יומא|יוסף אומץ|ס"ת)[^)]*\)\s*<\/small>/gi,
    ' '
  )
  // Remove bracketed small acrostic markers & [אמן] tags in Edot HaMizrach
  s = s.replace(/<small>\s*[א-ת]\s*<\/small>/g, ' ')
  s = s.replace(/<small>\s*\[אמן\]\s*<\/small>/g, '')

  // Optional removal of editorial headings/notes when caller asks for pure text
  if (opts.stripAllSmall) {
    s = s.replace(/<small>[\s\S]*?<\/small>/gi, ' ')
  }

  // Strip remaining HTML tags
  s = s.replace(/<[^>]+>/g, '')
  s = decodeEntities(s)

  // Decompose Hebrew Presentation Forms (U+FB1D..U+FB4F) into standard Hebrew + niqqud
  s = s.replace(/[\uFB1D-\uFB4F]/g, (ch) => ch.normalize('NFKD'))

  // Strip cantillation (U+0591-U+05AF), Meteg (U+05BD), zero-width joiners/directionals, NBH (U+2011)
  s = s.replace(/[\u0591-\u05AF\u05BD\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF\u2011]/g, '')

  // Normalize Holam Haser -> Holam
  s = s.replace(/\u05BA/g, '\u05B9')

  // Normalize Sof Pasuq (׃) -> :
  s = s.replace(/\u05C3/g, ':')

  // Normalize Maqaf (־), Paseq (׀), thin space, NBSP, en/em dash variants -> clean space / hyphen
  s = s.replace(/[\u05BE\u05C0\u2009\u00A0]/g, ' ')
  s = s.replace(/[‐‑‒–]/g, '-')

  // Normalize Hebrew apostrophes like ה' / ר' / א' / ע"כ etc.
  s = s.replace(/([\u05D0-\u05EA][\u05B0-\u05BC\u05C1-\u05C7]*)'/g, '$1׳')

  // Clean stray bracketed [אמן]
  s = s.replace(/\s*\[אמן\]\s*/g, ' ')

  // Clean whitespace and duplicate punctuation per line
  s = s
    .split('\n')
    .map((line) =>
      line
        .replace(/[ \t]+/g, ' ')
        .replace(/\s+([:.,;!?])/g, '$1')
        .replace(/:{2,}/g, ':')
        .replace(/:\s*\./g, '.')
        .trim()
    )
    .filter((line) => line.length > 0)
    .join('\n')

  return s.trim()
}

function isWholeSmallHalacha(raw) {
  const t = String(raw || '').trim()
  if (!/^<small>/i.test(t) || !/<\/small>$/i.test(t)) return false
  // Check if after removing outer <small>, it's an instruction rather than prayer text
  const plain = stripNiqqudPlain(cleanText(t))
  if (!plain) return true
  const prayerStarters =
    /^(?:ברוך|יהי רצון|מודה|על הנסים|ועל הנסים|אלהינו ואלהי|זכרנו|מי כמוך|בספר|עננו|מודים|בימי |אתה |יברכך|יאר |ישא |שים |רצה |ותחזינה|יתגדל|תתקבל|יהא שלמא|עושה |וידבר|ברכו|אנא |רבונו|הריני|ואתה קדוש|לא לנו|אהבתי|מה אשיב|הללו|יהללוך|אבינו|ושמחנו|וזכרנו|וחננו|ואברכה|הרחמן|כי אל |וכל החיים|ובדבר |וממשיך)/
  if (prayerStarters.test(plain)) return false
  return true
}

function splitAtCleanBoundary(text, maxLen = MAX_BLOCK_LEN) {
  const str = String(text || '').trim()
  if (!str) return []
  if (str.length <= maxLen) return [str]

  const parts = []
  let rest = str
  while (rest.length > maxLen) {
    const slice = rest.slice(0, maxLen + 1)
    let cut = -1

    // Prefer newline split inside second half
    const nlIdx = slice.lastIndexOf('\n')
    if (nlIdx >= Math.floor(maxLen * 0.4)) cut = nlIdx

    // Prefer sentence end (: or .)
    if (cut < 0) {
      const colonIdx = Math.max(slice.lastIndexOf(': '), slice.lastIndexOf('.\n'), slice.lastIndexOf('. '))
      if (colonIdx >= Math.floor(maxLen * 0.45)) cut = colonIdx + 1
    }

    // Fallback: comma
    if (cut < 0) {
      const commaIdx = slice.lastIndexOf(', ')
      if (commaIdx >= Math.floor(maxLen * 0.5)) cut = commaIdx + 1
    }

    // Fallback: space (avoid dangling combining marks automatically since spaces separate words)
    if (cut < 0) {
      const spIdx = slice.lastIndexOf(' ')
      if (spIdx > 0) cut = spIdx
    }

    if (cut <= 0) cut = maxLen
    // Never cut immediately before a combining mark
    while (cut < rest.length && /[\u0591-\u05BD\u05BF\u05C1\u05C2\u05C4\u05C5\u05C7]/.test(rest[cut])) {
      cut--
    }

    const head = rest.slice(0, cut).trim()
    if (head) parts.push(head)
    rest = rest.slice(cut).trim()
  }
  if (rest) parts.push(rest)
  return parts
}

function pushText(blocks, rawOrClean, opts = {}) {
  const txt = opts.alreadyClean ? String(rawOrClean || '').trim() : cleanText(rawOrClean, opts)
  if (!txt) return
  const chunks = splitAtCleanBoundary(txt, opts.maxLen || MAX_BLOCK_LEN)
  for (let i = 0; i < chunks.length; i++) {
    const blk = { type: opts.type || 'text', text: chunks[i] }
    if (opts.cond) blk.cond = opts.cond
    if (opts.highlight) blk.highlight = true
    if (opts.label && i === 0) blk.label = opts.label
    blocks.push(blk)
  }
}

function pushNote(blocks, text, opts = {}) {
  pushText(blocks, text, { ...opts, type: 'note', alreadyClean: opts.alreadyClean ?? true })
}

/**
 * Filter & push an array of raw Sefaria segments into blocks.
 * Skips boilerplate halachic essays (> maxNoteLen inside <small>) unless matched by keepIf.
 */
function pushSegments(blocks, rawSegs, opts = {}) {
  const skipPats = opts.skipPatterns || [
    /אם שכח/,
    /טעה ולא אמר/,
    /נזכר קודם/,
    /יצא וא"צ/,
    /מי שאינו מדקדק/,
    /מה שתקנו/,
    /הטעם שנהגו/,
    /קבעו לשנות/,
    /קבעו פסוקים/,
    /אמרו חכמים/,
    /סגולה לומר/,
    /בבית האבל/,
    /כשמכריזים דבר/,
    /נהגו לומר בכל ימי/,
    /שמונה עשרה פסוקים של יהי כבוד/,
    /ברכה זו משה רבינו/,
    /ברכה זו יהושע תקנה/,
    /בונה ירושלים דוד ושלמה/,
    /הטוב והמטיב ביבנה/,
    /אם סמוך על שלחן/,
    /אם אוכל על שלחן/,
    /דיני שכחה/,
    /לא יפסיק בין/,
    /אין אומרים ברכה זו ב/
  ]

  for (const raw of rawSegs) {
    if (!raw) continue
    const cleaned = cleanText(raw, opts)
    if (!cleaned) continue
    const plain = stripNiqqudPlain(cleaned)
    if (!plain) continue
    if (opts.excludeRe && opts.excludeRe.test(plain)) continue
    if (skipPats.some((re) => re.test(plain))) continue

    // Check if segment is purely a short rubric/instruction in <small>
    if (isWholeSmallHalacha(raw)) {
      if (plain.length <= (opts.maxNoteLen || 110) && !opts.dropSmallNotes) {
        pushNote(blocks, cleaned, { ...opts, alreadyClean: true })
      }
      continue
    }

    pushText(blocks, cleaned, { ...opts, alreadyClean: true })
  }
}

// ---------------------------------------------------------------------------
// 3. Prayer Assemblers
// ---------------------------------------------------------------------------

function makePrayer(id, nusach, title, group, sections, nextPrayer = null, nextLabel = null) {
  const obj = { id, nusach, title, group, sections: sections.filter((s) => s.blocks.length > 0) }
  if (nextPrayer) {
    obj.nextPrayer = nextPrayer
    if (nextLabel) obj.nextLabel = nextLabel
  }
  return obj
}

// ===========================================================================
// ASHKENAZ BUILDER
// ===========================================================================

function buildAshkenaz() {
  const n = 'ashkenaz'
  const prayers = {}

  // --- shacharit_1: ברכות השחר וקרבנות ---
  {
    const s1 = []
    {
      const b = []
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Preparatory Prayers, Modeh Ani'))
      pushNote(b, 'נוטלים ידיים ומברכים:')
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Preparatory Prayers, Netilat Yadayim'))
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Preparatory Prayers, Asher Yatzar'))
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Preparatory Prayers, Elokai Neshama'))
      s1.push({ id: 'modeh_asher', title: 'מודה אני ונטילת ידיים', blocks: b })
    }
    {
      const b = []
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Preparatory Prayers, Morning Blessings'))
      s1.push({ id: 'birkot_hashachar', title: 'ברכות השחר', blocks: b })
    }
    {
      const b = []
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Preparatory Prayers, Torah Blessings'))
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Preparatory Prayers, Torah Study'))
      s1.push({ id: 'birkot_hatorah', title: 'ברכות התורה', blocks: b })
    }
    {
      const b = []
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Preparatory Prayers, Ma Tovu'))
      pushNote(b, 'בעטיפת טלית קטן:')
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Preparatory Prayers, Tzitzit'))
      pushNote(b, 'בעטיפת טלית גדול:')
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Preparatory Prayers, Tallit'), {
        excludeRe: /^ברכי נפשי/
      })
      const tefillin = loadRef('Siddur Ashkenaz, Weekday, Shacharit, Preparatory Prayers, Tefillin')
      pushNote(b, 'בהנחת תפילין:')
      pushSegments(b, tefillin.filter((s) => !/לשם יחוד/.test(stripNiqqudPlain(s))))
      s1.push({ id: 'tallit_tefillin', title: 'מה טובו, טלית ותפילין', blocks: b })
    }
    {
      const b = []
      const tamid = loadRef('Siddur Ashkenaz, Weekday, Shacharit, Preparatory Prayers, Korbanot, Korban HaTamid')
      pushSegments(b, tamid.filter((s) => !/בראשי חדשים/.test(stripNiqqudPlain(s))))
      pushNote(b, 'בראש חודש:', { cond: 'rosh_chodesh' })
      for (const s of tamid) {
        if (/ובראשי חדשיכם/.test(stripNiqqudPlain(s))) {
          pushText(b, s, { cond: 'rosh_chodesh', highlight: true, label: 'מוסף ר״ח' })
        }
      }
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Preparatory Prayers, Korbanot, Baraita of Rabbi Yishmael'))
      s1.push({ id: 'korbanot', title: 'פרשת התמיד ורבי ישמעאל', blocks: b })
    }
    prayers.shacharit_1 = makePrayer('shacharit_1', n, 'שחרית א׳ • ברכות השחר', 'shacharit', s1, 'shacharit_2', 'פסוקי דזמרה')
  }

  // --- shacharit_2: פסוקי דזמרה ---
  {
    const s2 = []
    {
      const b = []
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Pesukei Dezimra, Barukh She\'amar'))
      s2.push({ id: 'baruch_sheamar', title: 'ברוך שאמר', blocks: b })
    }
    {
      const b = []
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Pesukei Dezimra, Hodu'))
      s2.push({ id: 'hodu', title: 'הודו', blocks: b })
    }
    {
      const b = []
      pushNote(b, 'מזמור לתודה (מדלגים בערב פסח, בחוה״מ פסח ובערב יו״כ):')
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Pesukei Dezimra, Mizmor Letoda'), {
        cond: '!pesach'
      })
      s2.push({ id: 'mizmor_letoda', title: 'מזמור לתודה', cond: '!pesach', blocks: b })
    }
    {
      const b = []
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Pesukei Dezimra, Yehi Chevod'))
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Pesukei Dezimra, Ashrei'))
      for (const p of ['Psalm 146', 'Psalm 147', 'Psalm 148', 'Psalm 149', 'Psalm 150']) {
        pushSegments(b, loadRef(`Siddur Ashkenaz, Weekday, Shacharit, Pesukei Dezimra, ${p}`))
      }
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Pesukei Dezimra, Closing Verses'))
      s2.push({ id: 'ashrei_psalms', title: 'יהי כבוד, אשרי והללויה', blocks: b })
    }
    {
      const b = []
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Pesukei Dezimra, Vayevarech David'))
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Pesukei Dezimra, Ata Hu'))
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Pesukei Dezimra, Az Yashir'))
      s2.push({ id: 'shirat_hayam', title: 'ויברך דוד ושירת הים', blocks: b })
    }
    {
      const b = []
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Pesukei Dezimra, Yishtabach'))
      s2.push({ id: 'yishtabach', title: 'ישתבח', blocks: b })
    }
    prayers.shacharit_2 = makePrayer('shacharit_2', n, 'שחרית ב׳ • פסוקי דזמרה', 'shacharit', s2, 'shacharit_3', 'ק״ש וברכותיה')
  }

  // --- shacharit_3: ק״ש וברכותיה ---
  {
    const s3 = []
    {
      const b = []
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Blessings of the Shema, Barchu'))
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Blessings of the Shema, First Blessing before Shema'))
      s3.push({ id: 'yotzer_or', title: 'ברכו ויוצר אור', blocks: b })
    }
    {
      const b = []
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Blessings of the Shema, Second Blessing before Shema'))
      s3.push({ id: 'ahavah_rabbah', title: 'אהבה רבה', blocks: b })
    }
    {
      const b = []
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Blessings of the Shema, Shema'))
      s3.push({ id: 'shema', title: 'קריאת שמע', blocks: b })
    }
    {
      const b = []
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Blessings of the Shema, Blessing after Shema'))
      s3.push({ id: 'emet_veyatziv', title: 'אמת ויציב וגאל ישראל', blocks: b })
    }
    prayers.shacharit_3 = makePrayer('shacharit_3', n, 'שחרית ג׳ • ק״ש וברכותיה', 'shacharit', s3, 'shacharit_4', 'עמידה')
  }

  // Helper for Ashkenaz Amidah (mode: 'shacharit' | 'mincha' | 'maariv')
  function buildAshkenazAmidahSections(mode) {
    const pre = 'Siddur Ashkenaz, Weekday, Shacharit, Amidah'
    const secs = []

    // 1. Avot & Gevurot & Kedushah
    {
      const b = []
      const pat = loadRef(`${pre}, Patriarchs`)
      pushText(b, 'אֲדֹנָי שְׂפָתַי תִּפְתָּח, וּפִי יַגִּיד תְּהִלָּתֶךָ:', { alreadyClean: true })
      pushText(b, pat[0])
      pushText(b, pat[1], { cond: 'aseret_yemei_teshuva', highlight: true, label: 'עשי״ת' })
      pushText(b, pat[3])

      const gev = loadRef(`${pre}, Divine Might`)
      pushText(b, gev[0])
      pushText(b, gev[2], { cond: 'morid_hatal', highlight: true, label: 'קיץ' })
      pushText(b, gev[4], { cond: 'mashiv_haruach', highlight: true, label: 'חורף' })
      pushText(b, gev[6])
      pushText(b, gev[7], { cond: 'aseret_yemei_teshuva', highlight: true, label: 'עשי״ת' })
      pushText(b, gev[9])

      if (mode !== 'maariv') {
        const ked = loadRef(`${pre}, Kedushah`)
        pushNote(b, 'קדושה בחזרת הש״ץ:')
        pushSegments(b, ked, { type: 'note', maxNoteLen: 500 })
      }
      const hol = loadRef(`${pre}, Holiness of God`)
      pushText(b, hol[0])
      pushText(b, hol[1], { cond: '!aseret_yemei_teshuva' })
      pushText(b, hol[2], { cond: 'aseret_yemei_teshuva', highlight: true, label: 'עשי״ת' })
      secs.push({ id: 'avot_gevurot', title: 'אבות, גבורות וקדושה', blocks: b })
    }

    // 2. Middle blessings (Da'at .. Shomea Tefillah)
    {
      const b = []
      if (mode === 'maariv') {
        const mk = loadRef('Siddur Ashkenaz, Weekday, Maariv, Amidah, Knowledge')
        pushText(b, mk[0])
        pushText(b, mk[1], { cond: 'motzaei_shabbat', highlight: true, label: 'מוצ״ש' })
        pushText(b, mk[2])
      } else {
        pushSegments(b, loadRef(`${pre}, Knowledge`))
      }
      pushSegments(b, loadRef(`${pre}, Repentance`))
      pushSegments(b, loadRef(`${pre}, Forgiveness`))
      pushSegments(b, loadRef(`${pre}, Redemption`))
      if (mode !== 'maariv') {
        pushText(
          b,
          'עֲנֵנוּ יְהֹוָה עֲנֵנוּ בְּיוֹם צוֹם תַּעֲנִיתֵנוּ, כִּי בְצָרָה גְדוֹלָה אֲנַחְנוּ. אַל תֵּפֶן אֶל רִשְׁעֵנוּ וְאַל תַּסְתֵּר פָּנֶיךָ מִמֶּנּוּ, וְאַל תִּתְעַלַּם מִתְּחִנָּתֵנוּ. הֱיֵה נָא קָרוֹב לְשַׁוְעָתֵנוּ, יְהִי נָא חַסְדְּךָ לְנַחֲמֵנוּ, טֶרֶם נִקְרָא אֵלֶיךָ עֲנֵנוּ, כַּדָּבָר שֶׁנֶּאֱמַר: וְהָיָה טֶרֶם יִקְרָאוּ וַאֲנִי אֶעֱנֶה, עוֹד הֵם מְדַבְּרִים וַאֲנִי אֶשְׁמָע. כִּי אַתָּה יְהֹוָה הָעוֹנֶה בְּעֵת צָרָה, פּוֹדֶה וּמַצִּיל בְּכָל עֵת צָרָה וְצוּקָה. בָּרוּךְ אַתָּה יְהֹוָה, הָעוֹנֶה בְּעֵת צָרָה:',
          { cond: 'fast_day', highlight: true, label: 'עננו לחזן (תענית)', alreadyClean: true }
        )
      }
      pushSegments(b, loadRef(`${pre}, Healing`))
      const prosp = loadRef(`${pre}, Prosperity`)
      pushText(b, cleanText(prosp[0]) + ' ' + cleanText(prosp[2]) + ' ' + cleanText(prosp[5]), {
        cond: 'ten_beracha',
        alreadyClean: true
      })
      pushText(b, cleanText(prosp[0]) + ' ' + cleanText(prosp[4]) + ' ' + cleanText(prosp[5]), {
        cond: 'tal_umatar',
        highlight: true,
        label: 'טל ומטר',
        alreadyClean: true
      })
      pushSegments(b, loadRef(`${pre}, Gathering the Exiles`))
      const jus = loadRef(`${pre}, Justice`)
      pushText(b, jus[0])
      pushText(b, jus[1], { cond: '!aseret_yemei_teshuva' })
      pushText(b, cleanText(jus[2]).replace(/^בעשי"ת יסיים:\s*/, 'בָּרוּךְ אַתָּה יְהֹוָה '), {
        cond: 'aseret_yemei_teshuva',
        highlight: true,
        label: 'עשי״ת',
        alreadyClean: true
      })
      pushSegments(b, loadRef(`${pre}, Against Enemies`))
      pushSegments(b, loadRef(`${pre}, The Righteous`))
      pushSegments(b, loadRef(`${pre}, Rebuilding Jerusalem`))
      pushSegments(b, loadRef(`${pre}, Kingdom of David`))
      const resp = loadRef(`${pre}, Response to Prayer`)
      const respClean = cleanText(resp[0])
      if (mode !== 'maariv') {
        const aneinuYachid =
          'עֲנֵנוּ יְהֹוָה עֲנֵנוּ בְּיוֹם צוֹם תַּעֲנִיתֵנוּ, כִּי בְצָרָה גְדוֹלָה אֲנַחְנוּ. אַל תֵּפֶן אֶל רִשְׁעֵנוּ וְאַל תַּסְתֵּר פָּנֶיךָ מִמֶּנּוּ, וְאַל תִּתְעַלַּם מִתְּחִנָּתֵנוּ. הֱיֵה נָא קָרוֹב לְשַׁוְעָתֵנוּ, יְהִי נָא חַסְדְּךָ לְנַחֲמֵנוּ, טֶרֶם נִקְרָא אֵלֶיךָ עֲנֵנוּ, כַּדָּבָר שֶׁנֶּאֱמַר: וְהָיָה טֶרֶם יִקְרָאוּ וַאֲנִי אֶעֱנֶה, עוֹד הֵם מְדַבְּרִים וַאֲנִי אֶשְׁמָע. כִּי אַתָּה יְהֹוָה הָעוֹנֶה בְּעֵת צָרָה, פּוֹדֶה וּמַצִּיל בְּכָל עֵת צָרָה וְצוּקָה:'
        pushText(b, aneinuYachid, {
          cond: 'fast_day',
          highlight: true,
          label: 'עננו ליחיד (תענית)',
          alreadyClean: true
        })
      }
      pushText(b, respClean, { alreadyClean: true })
      secs.push({ id: 'middle_berachot', title: 'ברכות אמצעיות', blocks: b })
    }

    // 3. Avodah (Retzeh + Ya'aleh VeYavo), Hodayah (Modim + Al HaNissim), Shalom & Elohai Netzor
    {
      const b = []
      const ts = loadRef(`${pre}, Temple Service`)
      pushText(b, ts[0])
      pushText(
        b,
        'אֱלֹהֵינוּ וֵאלֹהֵי אֲבוֹתֵינוּ יַעֲלֶה וְיָבֹא וְיַגִּיעַ וְיֵרָאֶה וְיֵרָצֶה וְיִשָּׁמַע וְיִפָּקֵד וְיִזָּכֵר זִכְרוֹנֵנוּ וּפִקְדוֹנֵנוּ, וְזִכְרוֹן אֲבוֹתֵינוּ, וְזִכְרוֹן מָשִׁיחַ בֶּן דָּוִד עַבְדֶּךָ, וְזִכְרוֹן יְרוּשָׁלַיִם עִיר קָדְשֶׁךָ, וְזִכְרוֹן כָּל עַמְּךָ בֵּית יִשְׂרָאֵל לְפָנֶיךָ, לִפְלֵיטָה לְטוֹבָה לְחֵן וּלְחֶסֶד וּלְרַחֲמִים, לְחַיִּים וּלְשָׁלוֹם בְּיוֹם {DAY_PHRASE}. זָכְרֵנוּ יְהֹוָה אֱלֹהֵינוּ בּוֹ לְטוֹבָה, וּפָקְדֵנוּ בּוֹ לִבְרָכָה, וְהוֹשִׁיעֵנוּ בּוֹ לְחַיִּים. וּבִדְבַר יְשׁוּעָה וְרַחֲמִים חוּס וְחָנֵּנוּ, וְרַחֵם עָלֵינוּ וְהוֹשִׁיעֵנוּ, כִּי אֵלֶיךָ עֵינֵינוּ, כִּי אֵל מֶלֶךְ חַנּוּן וְרַחוּם אָתָּה:',
        { cond: 'yaale_veyavo', highlight: true, label: 'יעלה ויבוא', alreadyClean: true }
      )
      pushText(b, ts[4])

      const th = loadRef(`${pre}, Thanksgiving`)
      pushText(b, th[1])
      pushNote(b, 'מודים דרבנן בחזרת הש״ץ:', { skipInMaariv: true })
      if (mode !== 'maariv') {
        pushText(b, th[3], { type: 'note', stripAllSmall: false })
      }
      pushText(b, th[5], { cond: 'chanukah|purim', highlight: true, label: 'על הניסים' })
      pushText(b, th[6].replace(/^<small>[^<]*<\/small>\s*/, ''), {
        cond: 'chanukah',
        highlight: true,
        label: 'לחנוכה'
      })
      pushText(b, th[7].replace(/^<small>[^<]*<\/small>\s*/, ''), {
        cond: 'purim',
        highlight: true,
        label: 'לפורים'
      })
      pushText(b, th[8])
      pushText(b, cleanText(th[9]).replace(/^בעשי"ת:\s*/, ''), {
        cond: 'aseret_yemei_teshuva',
        highlight: true,
        label: 'עשי״ת',
        alreadyClean: true
      })
      pushText(b, th[11])

      if (mode === 'shacharit') {
        const bk = loadRef(`${pre}, Birkat Kohanim`)
        pushNote(b, 'ברכת כהנים בחזרת הש״ץ:')
        pushSegments(b, bk, { type: 'note', maxNoteLen: 500 })
      } else if (mode === 'mincha') {
        const bkM = loadRef('Siddur Ashkenaz, Weekday, Minchah, Amida, Birkat Kohanim')
        pushNote(b, 'ברכת כהנים בתענית ציבור:', { cond: 'fast_day' })
        pushSegments(b, bkM.slice(1), { cond: 'fast_day', type: 'note', maxNoteLen: 500 })
      }

      const peaceRef =
        mode === 'maariv'
          ? 'Siddur Ashkenaz, Weekday, Maariv, Amidah, Peace'
          : `${pre}, Peace`
      const pc = loadRef(peaceRef)
      pushText(b, pc[0])
      pushText(b, cleanText(pc[1]).replace(/^בעשי"ת:\s*/, ''), {
        cond: 'aseret_yemei_teshuva',
        highlight: true,
        label: 'עשי״ת',
        alreadyClean: true
      })
      pushText(b, pc[3])

      const conc = loadRef(`${pre}, Concluding Passage`)
      pushSegments(b, conc.slice(0, 4))
      secs.push({ id: 'avodah_hodayah', title: 'רצה, מודים ושלום', blocks: b })
    }
    return secs
  }

  // --- shacharit_4: שחרית ד׳ • עמידה ---
  prayers.shacharit_4 = makePrayer(
    'shacharit_4',
    n,
    'שחרית ד׳ • עמידה',
    'shacharit',
    buildAshkenazAmidahSections('shacharit'),
    'shacharit_5',
    'תחנון וסיום'
  )

  // --- shacharit_5: שחרית ה׳ • תחנון וסיום ---
  {
    const s5 = []
    {
      const b = []
      pushSegments(
        b,
        loadRef('Siddur Ashkenaz, Weekday, Shacharit, Post Amidah, Tachanun, For Monday and Thursday').slice(1),
        { cond: 'tachanun_long', highlight: true, label: 'והוא רחום (שני וחמישי)' }
      )
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Post Amidah, Tachanun, Nefilat Apayim'), {
        cond: 'tachanun'
      })
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Post Amidah, Tachanun, God of Israel'), {
        cond: 'tachanun'
      })
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Post Amidah, Tachanun, Shomer Yisrael'), {
        cond: 'tachanun'
      })
      s5.push({ id: 'tachanun', title: 'תחנון', cond: 'tachanun', blocks: b })
    }
    {
      const b = []
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Concluding Prayers, Ashrei'))
      pushSegments(
        b,
        loadRef('Siddur Ashkenaz, Weekday, Shacharit, Concluding Prayers, Lamenatze\'ach'),
        { cond: 'tachanun' }
      )
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Concluding Prayers, Uva Letzion').slice(1))
      s5.push({ id: 'ashrei_uva', title: 'אשרי ובא לציון', blocks: b })
    }
    {
      const b = []
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Concluding Prayers, Alenu'))
      s5.push({ id: 'aleinu', title: 'עלינו לשבח', blocks: b })
    }
    {
      const song = loadRef('Siddur Ashkenaz, Weekday, Shacharit, Concluding Prayers, Song of the Day')
      const dayConfigs = [
        { dow: 'dow_0', title: 'שיר של יום • ראשון', start: 2, end: 4 },
        { dow: 'dow_1', title: 'שיר של יום • שני', start: 5, end: 7 },
        { dow: 'dow_2', title: 'שיר של יום • שלישי', start: 8, end: 10 },
        { dow: 'dow_3', title: 'שיר של יום • רביעי', start: 11, end: 13 },
        { dow: 'dow_4', title: 'שיר של יום • חמישי', start: 14, end: 16 },
        { dow: 'dow_5', title: 'שיר של יום • שישי', start: 17, end: 19 }
      ]
      for (const dc of dayConfigs) {
        const b = []
        pushSegments(b, song.slice(dc.start, dc.end))
        s5.push({ id: `shir_${dc.dow}`, title: dc.title, cond: dc.dow, blocks: b })
      }
      // Shabbat placeholder if override === shabbat
      {
        const b = []
        pushNote(b, 'בשבת אומרים מזמור שיר ליום השבת (תהילים צ״ב).')
        pushText(
          b,
          'מִזְמוֹר שִׁיר לְיוֹם הַשַּׁבָּת: טוֹב לְהֹדוֹת לַיְהֹוָה וּלְזַמֵּר לְשִׁמְךָ עֶלְיוֹן: לְהַגִּיד בַּבֹּקֶר חַסְדֶּךָ וֶאֱמוּנָתְךָ בַּלֵּילוֹת:',
          { alreadyClean: true }
        )
        s5.push({ id: 'shir_dow_6', title: 'שיר של יום • שבת', cond: 'dow_6', blocks: b })
      }
    }
    {
      const b = []
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Concluding Prayers, Barchi Nafshi').slice(1))
      s5.push({ id: 'barchi_nafshi', title: 'ברכי נפשי (ר״ח)', cond: 'rosh_chodesh', blocks: b })
    }
    {
      const b = []
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Concluding Prayers, LeDavid'))
      s5.push({ id: 'ledavid', title: 'לדוד יי אורי', cond: 'ledavid_elul', blocks: b })
    }
    prayers.shacharit_5 = makePrayer('shacharit_5', n, 'שחרית ה׳ • תחנון וסיום', 'shacharit', s5)
  }

  // --- mincha ---
  {
    const sm = []
    {
      const b = []
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Minchah, Ashrei'))
      sm.push({ id: 'ashrei', title: 'אשרי', blocks: b })
    }
    sm.push(...buildAshkenazAmidahSections('mincha'))
    {
      const b = []
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Minchah, Post Amidah, Tachanun, Nefilat Appayim'))
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Minchah, Post Amidah, Tachanun, Shomer Yisrael'))
      sm.push({ id: 'tachanun', title: 'תחנון', cond: 'tachanun', blocks: b })
    }
    {
      const b = []
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Minchah, Concluding Prayers, Alenu'))
      sm.push({ id: 'aleinu', title: 'עלינו לשבח', blocks: b })
    }
    {
      const b = []
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Concluding Prayers, LeDavid'))
      sm.push({ id: 'ledavid', title: 'לדוד יי אורי', cond: 'ledavid_elul', blocks: b })
    }
    prayers.mincha = makePrayer('mincha', n, 'תפילת מנחה', 'mincha', sm)
  }

  // --- arvit ---
  {
    const sa = []
    {
      const b = []
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Maariv, Vehu Rachum'))
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Maariv, Barchu'))
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Maariv, Blessings of the Shema, First Blessing before Shema'))
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Maariv, Blessings of the Shema, Second Blessing before Shema'))
      sa.push({ id: 'barchot_shema', title: 'ברכו וברכות ק״ש', blocks: b })
    }
    {
      const b = []
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Maariv, Blessings of the Shema, Shema'))
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Maariv, Blessings of the Shema, First Blessing after Shema'))
      // Eretz Yisrael custom: Hashkiveinu directly without Baruch Hashem L'Olam / Yir'u Eineinu
      const hsh = loadRef('Siddur Ashkenaz, Weekday, Maariv, Blessings of the Shema, Second Blessing after Shema')
      pushText(b, hsh[1])
      sa.push({ id: 'shema_hashkiveinu', title: 'שמע והשכיבנו', blocks: b })
    }
    sa.push(...buildAshkenazAmidahSections('maariv'))
    {
      const b = []
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Maariv, Alenu'))
      sa.push({ id: 'aleinu', title: 'עלינו לשבח', blocks: b })
    }
    {
      const b = []
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Maariv, LeDavid'))
      sa.push({ id: 'ledavid', title: 'לדוד יי אורי', cond: 'ledavid_elul', blocks: b })
    }
    {
      const b = []
      const om = loadRef('Siddur Ashkenaz, Weekday, Maariv, Sefirat HaOmer')
      pushSegments(b, om.slice(1, 5))
      pushText(b, '{OMER_COUNT}', { highlight: true, label: 'הספירה להיום', alreadyClean: true })
      pushText(b, om[54])
      pushSegments(b, om.slice(55))
      sa.push({ id: 'sefirat_haomer', title: 'ספירת העומר', cond: 'sefirat_haomer', blocks: b })
    }
    prayers.arvit = makePrayer('arvit', n, 'תפילת ערבית', 'arvit', sa)
  }

  // --- hallel ---
  {
    const sh = []
    {
      const b = []
      pushText(b, 'בָּרוּךְ אַתָּה יְהֹוָה אֱלֹהֵינוּ מֶלֶךְ הָעוֹלָם, אֲשֶׁר קִדְּשָׁנוּ בְּמִצְוֹתָיו וְצִוָּנוּ לִגְמֹר אֶת הַהַלֵּל:', {
        cond: 'hallel_full',
        highlight: true,
        label: 'ברכת ההלל (הלל שלם)',
        alreadyClean: true
      })
      pushText(b, cleanText(seg('Siddur Ashkenaz, Festivals, Rosh Chodesh, Hallel, Berakhah before the Hallel', 0)), {
        cond: '!hallel_full',
        highlight: true,
        label: 'ברכת ההלל (חצי הלל)',
        alreadyClean: true
      })
      sh.push({ id: 'beracha', title: 'ברכת ההלל', blocks: b })
    }
    {
      const b = []
      pushSegments(b, loadRef('Siddur Ashkenaz, Festivals, Rosh Chodesh, Hallel, Psalm 113'))
      pushSegments(b, loadRef('Siddur Ashkenaz, Festivals, Rosh Chodesh, Hallel, Psalm 114'))
      sh.push({ id: 'p113_114', title: 'תהילים קי״ג–קי״ד', blocks: b })
    }
    {
      const b = []
      const p115 = loadRef('Siddur Ashkenaz, Festivals, Rosh Chodesh, Hallel, Psalm 115')
      pushText(b, p115[0].replace(/^<small>[^<]*<\/small>\s*(?:<br\s*\/?>)?\s*/i, ''), {
        cond: 'hallel_full',
        highlight: true,
        label: 'נאמר בהלל שלם בלבד'
      })
      pushText(b, p115[1])
      const p116 = loadRef('Siddur Ashkenaz, Festivals, Rosh Chodesh, Hallel, Psalm 116')
      pushText(b, p116[0].replace(/^<small>[^<]*<\/small>\s*(?:<br\s*\/?>)?\s*/i, ''), {
        cond: 'hallel_full',
        highlight: true,
        label: 'נאמר בהלל שלם בלבד'
      })
      pushText(b, p116[1])
      sh.push({ id: 'p115_116', title: 'תהילים קט״ו–קט״ז', blocks: b })
    }
    {
      const b = []
      pushSegments(b, loadRef('Siddur Ashkenaz, Festivals, Rosh Chodesh, Hallel, Psalm 117'))
      pushSegments(b, loadRef('Siddur Ashkenaz, Festivals, Rosh Chodesh, Hallel, Psalm 118'))
      pushSegments(b, loadRef('Siddur Ashkenaz, Festivals, Rosh Chodesh, Hallel, Berakhah after the Hallel'))
      sh.push({ id: 'p117_118', title: 'תהילים קי״ז–קי״ח ויהללוך', blocks: b })
    }
    prayers.hallel = makePrayer('hallel', n, 'סדר הלל', 'festive', sh)
  }

  // --- musaf_rc ---
  {
    const mr = []
    const pre = 'Siddur Ashkenaz, Festivals, Rosh Chodesh, Musaf Amidah for Rosh Chodesh'
    {
      const b = []
      pushSegments(b, loadRef(`${pre}, Avot`))
      const gev = loadRef(`${pre}, Gevurot`)
      pushText(b, gev[0])
      pushText(b, cleanText(gev[1]).replace(/^בקיץ\s*-\s*/, ''), { cond: 'morid_hatal', highlight: true, label: 'קיץ', alreadyClean: true })
      pushText(b, cleanText(gev[2]).replace(/^בחורף\s*-\s*/, ''), { cond: 'mashiv_haruach', highlight: true, label: 'חורף', alreadyClean: true })
      pushSegments(b, gev.slice(3))
      pushSegments(b, loadRef(`${pre}, Kedushah, Kedushat HaShem`))
      mr.push({ id: 'avot_kedusha', title: 'אבות, גבורות וקדושה', blocks: b })
    }
    {
      const b = []
      pushSegments(b, loadRef(`${pre}, Sanctity of the Day`))
      mr.push({ id: 'roshei_chadashim', title: 'ראשי חדשים', blocks: b })
    }
    {
      const b = []
      pushSegments(b, loadRef(`${pre}, Avodah`))
      pushSegments(b, loadRef(`${pre}, Hodayah`).slice(0, 3))
      pushNote(b, 'מודים דרבנן בחזרת הש״ץ:')
      pushText(b, seg(`${pre}, Hodayah`, 5), { type: 'note' })
      pushSegments(b, loadRef(`${pre}, Hodayah`).slice(15))
      pushSegments(b, loadRef(`${pre}, Peace`))
      pushSegments(b, loadRef(`${pre}, Passages Ending Amidah`))
      mr.push({ id: 'avodah_shalom', title: 'רצה, מודים ושלום', blocks: b })
    }
    prayers.musaf_rc = makePrayer('musaf_rc', n, 'מוסף לראש חודש', 'festive', mr)
  }

  // --- birkat_hamazon (Section 0 MUST be Zimun, Section 1 MUST be HaZan) ---
  {
    const bm = loadRef('Siddur Ashkenaz, Berachot, Birkat HaMazon')
    const sb = []
    {
      const b = []
      pushNote(b, 'שיר שלפני ברכת המזון:')
      pushText(b, bm[1], { cond: 'weekday' })
      pushText(b, bm[3], { cond: 'festive' })
      pushNote(b, 'שלושה שאכלו כאחד חייבים בזימון:')
      pushNote(b, 'המזמן: רַבּוֹתַי נְבָרֵךְ.')
      pushNote(b, 'המסובים: יְהִי שֵׁם יְהֹוָה מְבֹרָךְ מֵעַתָּה וְעַד עוֹלָם.')
      pushText(b, bm[12])
      pushText(b, bm[14])
      pushNote(b, 'המזמן חוזר: בָּרוּךְ (בעשרה: אֱלֹהֵינוּ) שֶׁאָכַלְנוּ מִשֶּׁלּוֹ וּבְטוּבוֹ חָיִינוּ.')
      sb.push({ id: 'zimun', title: 'זימון', blocks: b })
    }
    {
      const b = []
      pushText(b, bm[21])
      sb.push({ id: 'hazan', title: 'הזן את הכל', blocks: b })
    }
    {
      const b = []
      pushText(b, bm[23])
      pushText(b, bm[25], { cond: 'chanukah|purim', highlight: true, label: 'על הניסים' })
      pushText(b, bm[27], { cond: 'chanukah', highlight: true, label: 'לחנוכה' })
      pushText(b, bm[29], { cond: 'purim', highlight: true, label: 'לפורים' })
      pushText(b, bm[30])
      sb.push({ id: 'nodeh', title: 'נודה לך (ברכת הארץ)', blocks: b })
    }
    {
      const b = []
      pushText(b, bm[32])
      pushText(b, bm[34], { cond: 'shabbat', highlight: true, label: 'לשבת' })
      pushText(
        b,
        'אֱלֹהֵינוּ וֵאלֹהֵי אֲבוֹתֵינוּ יַעֲלֶה וְיָבֹא וְיַגִּיעַ וְיֵרָאֶה וְיֵרָצֶה וְיִשָּׁמַע וְיִפָּקֵד וְיִזָּכֵר זִכְרוֹנֵנוּ וּפִקְדוֹנֵנוּ, וְזִכְרוֹן אֲבוֹתֵינוּ, וְזִכְרוֹן מָשִׁיחַ בֶּן דָּוִד עַבְדֶּךָ, וְזִכְרוֹן יְרוּשָׁלַיִם עִיר קָדְשֶׁךָ, וְזִכְרוֹן כָּל עַמְּךָ בֵּית יִשְׂרָאֵל לְפָנֶיךָ, לִפְלֵיטָה לְטוֹבָה לְחֵן וּלְחֶסֶד וּלְרַחֲמִים, לְחַיִּים וּלְשָׁלוֹם בְּיוֹם {DAY_PHRASE}. זָכְרֵנוּ יְהֹוָה אֱלֹהֵינוּ בּוֹ לְטוֹבָה, וּפָקְדֵנוּ בּוֹ לִבְרָכָה, וְהוֹשִׁיעֵנוּ בּוֹ לְחַיִּים, וּבִדְבַר יְשׁוּעָה וְרַחֲמִים חוּס וְחָנֵּנוּ, וְרַחֵם עָלֵינוּ וְהוֹשִׁיעֵנוּ, כִּי אֵלֶיךָ עֵינֵינוּ, כִּי אֵל מֶלֶךְ חַנּוּן וְרַחוּם אָתָּה:',
        { cond: 'yaale_veyavo', highlight: true, label: 'יעלה ויבוא', alreadyClean: true }
      )
      pushText(b, bm[46])
      sb.push({ id: 'boneh', title: 'בונה ירושלים', blocks: b })
    }
    {
      const b = []
      pushText(b, bm[48])
      sb.push({ id: 'hatov', title: 'הטוב והמטיב', blocks: b })
    }
    {
      const b = []
      pushSegments(b, bm.slice(49, 56))
      pushText(b, bm[57])
      pushText(b, bm[59])
      pushText(b, bm[60])
      pushText(b, bm[62])
      pushText(b, bm[63])
      pushText(b, bm[65], { cond: 'shabbat', highlight: true, label: 'לשבת' })
      pushText(b, bm[67], { cond: 'rosh_chodesh', highlight: true, label: 'לראש חודש' })
      pushText(b, bm[69], { cond: 'yom_tov|rosh_hashanah', highlight: true, label: 'ליום טוב' })
      pushText(b, bm[71], { cond: 'rosh_hashanah', highlight: true, label: 'לראש השנה' })
      pushText(b, bm[73], { cond: 'sukkot', highlight: true, label: 'לסוכות' })
      pushText(
        b,
        'הָרַחֲמָן הוּא יְזַכֵּנוּ לִימוֹת הַמָּשִׁיחַ וּלְחַיֵּי הָעוֹלָם הַבָּא. {MIGDOL} יְשׁוּעוֹת מַלְכּוֹ וְעֹשֶׂה חֶסֶד לִמְשִׁיחוֹ לְדָוִד וּלְזַרְעוֹ עַד עוֹלָם: עֹשֶׂה שָׁלוֹם בִּמְרוֹמָיו, הוּא יַעֲשֶׂה שָׁלוֹם עָלֵינוּ וְעַל כָּל יִשְׂרָאֵל וְאִמְרוּ אָמֵן:',
        { alreadyClean: true }
      )
      pushText(b, bm[75])
      sb.push({ id: 'harachaman', title: 'הרחמן וסיום', blocks: b })
    }
    prayers.birkat_hamazon = makePrayer('birkat_hamazon', n, 'ברכת המזון', 'berachot', sb)
  }

  // --- berachot (4 exact sections: 0=Me'ein Shalosh, 1=Borei Nefashot, 2=Asher Yatzar, 3=Tefillat HaDerech) ---
  {
    const sbe = []
    {
      const b = []
      const al = loadRef('Siddur Ashkenaz, Berachot, Birkat Hanehenin, Eating, Brachot Achronot, Al Hamichyah')
      pushText(b, al[0])
      pushNote(b, 'למיני מזונות: עַל הַמִּחְיָה וְעַל הַכַּלְכָּלָה')
      pushNote(b, 'ליין: עַל הַגֶּפֶן וְעַל פְּרִי הַגֶּפֶן')
      pushNote(b, 'לפירות שבעת המינים: עַל הָעֵץ וְעַל פְּרִי הָעֵץ')
      pushText(b, al[4])
      pushText(b, 'וְרְצֵה וְהַחֲלִיצֵנוּ בְּיוֹם הַשַּׁבָּת הַזֶּה.', {
        cond: 'shabbat',
        highlight: true,
        label: 'לשבת',
        alreadyClean: true
      })
      pushText(b, 'וְזָכְרֵנוּ לְטוֹבָה בְּיוֹם רֹאשׁ הַחֹדֶשׁ הַזֶּה.', {
        cond: 'rosh_chodesh',
        highlight: true,
        label: 'לראש חודש',
        alreadyClean: true
      })
      pushText(
        b,
        'כִּי אַתָּה יְהֹוָה טוֹב וּמֵטִיב לַכֹּל וְנוֹדֶה לְּךָ עַל הָאָרֶץ וְעַל מִחְיָתָהּ (ליין: וְעַל פְּרִי גַּפְנָהּ / לפירות: וְעַל פֵּרוֹתֶיהָ). בָּרוּךְ אַתָּה יְהֹוָה עַל הָאָרֶץ וְעַל הַמִּחְיָה (וְעַל פְּרִי גַּפְנָהּ / וְעַל פֵּרוֹתֶיהָ):',
        { alreadyClean: true }
      )
      sbe.push({ id: 'meein_shalosh', title: 'מעין שלוש (על המחיה)', blocks: b })
    }
    {
      const b = []
      const bn = loadRef('Siddur Ashkenaz, Berachot, Birkat Hanehenin, Eating, Brachot Achronot, Borei Nefashot')
      pushNote(b, 'על פירות, ירקות, משקין ושאר מאכלים:')
      pushText(b, bn[4])
      sbe.push({ id: 'borei_nefashot', title: 'בורא נפשות', blocks: b })
    }
    {
      const b = []
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Preparatory Prayers, Asher Yatzar'))
      sbe.push({ id: 'asher_yatzar', title: 'אשר יצר', blocks: b })
    }
    {
      const b = []
      pushSegments(b, loadRef('Siddur Ashkenaz, Berachot, Tefillat HaDerech'))
      sbe.push({ id: 'tefillat_haderech', title: 'תפילת הדרך', blocks: b })
    }
    prayers.berachot = makePrayer('berachot', n, 'ברכות ותפילות', 'berachot', sbe)
  }

  // --- shema_bedtime ---
  {
    const ss = []
    const ks = loadRef('Siddur Ashkenaz, Weekday, Maariv, Keri\'at Shema al Hamita')
    {
      const b = []
      pushText(b, ks[0])
      pushText(b, ks[1])
      ss.push({ id: 'hamapil', title: 'מחילה והמפיל', blocks: b })
    }
    {
      const b = []
      pushSegments(b, ks.slice(2, 12))
      ss.push({ id: 'shema', title: 'קריאת שמע', blocks: b })
    }
    {
      const b = []
      pushSegments(b, ks.slice(12))
      ss.push({ id: 'shmirah', title: 'השכיבנו ופסוקי שמירה', blocks: b })
    }
    prayers.shema_bedtime = makePrayer('shema_bedtime', n, 'ק״ש על המיטה', 'berachot', ss)
  }

  return prayers
}

// ===========================================================================
// SEFARD BUILDER
// ===========================================================================

function buildSefard() {
  const n = 'sfard'
  const prayers = {}

  // Helper for Sefard Amidah segments (works on Shacharit, Mincha, Maariv Amidah arrays)
  function buildSefardAmidahSections(ref, mode) {
    const arr = loadRef(ref)
    const secs = []
    const curTitle = { idx: 0 }

    // Walk segments classifying headings, seasonal inserts, and main text
    const sec1 = [] // Avot, Gevurot, Kedusha
    const sec2 = [] // Middle blessings
    const sec3 = [] // Retzeh, Modim, Shalom, Ending
    let phase = 1

    const cleanS = (x) => stripNiqqudPlain(cleanText(x))

    for (let i = 0; i < arr.length; i++) {
      const raw = arr[i]
      const cleaned = cleanText(raw)
      if (!cleaned) continue
      const plain = stripNiqqudPlain(cleaned)

      // Skip bold single-word section labels like אבות, גבורות, בינה, תשובה, עבודה, הודאה, שלום
      if (
        /^(?:אבות|גבורות|קדושת השם|בינה|תשובה|סליחה|גאולה|רפואה|ברכת השנים|קיבוץ גליות|דין|ברכת המינים|צדיקים|בנין ירושלים|מלכות בית דוד|קבלת תפלה|עבודה|הודאה|שלום)$/.test(
          plain
        )
      ) {
        if (plain === 'בינה') phase = 2
        if (plain === 'עבודה') phase = 3
        continue
      }

      // Skip halachic footnotes
      if (/^(?:אם לא אמר|טעה ולא|אם שכח|בעשי"ת אומרים|בכל השנה אם|שכח ולא|שכח לומר|^\*\s*תפלה|מי שרוצה להתפלל)/.test(plain)) {
        continue
      }
      if (/^אתה הוא יהוה האלהים הזן ומפרנס/.test(plain)) continue
      if (/^יהי רצון מלפניך יהוה אלהי ואלהי אבותי שתשלח מהרה רפואה/.test(plain)) continue

      // Check markers for Aseret Yemei Teshuva / summer / winter / Yaaleh / Al HaNissim
      if (/^(?:בעשי"ת|בעשרת ימי תשובה)/.test(plain)) continue
      if (/^(?:בקיץ|בחורף|בר"ח|לר"ח|לפסח|לסכות|בחנוכה|בפורים|בברכת המינים)/.test(plain)) continue

      if (phase === 1) {
        if (/^זכרנו לחיים/.test(plain) || /^מי כמוך אב הרחמן/.test(plain)) {
          pushText(sec1, cleaned, { cond: 'aseret_yemei_teshuva', highlight: true, label: 'עשי״ת', alreadyClean: true })
        } else if (/^מוריד הטל$/.test(plain)) {
          pushText(sec1, cleaned, { cond: 'morid_hatal', highlight: true, label: 'קיץ', alreadyClean: true })
        } else if (/^משיב הרוח ומוריד הגשם/.test(plain)) {
          pushText(sec1, cleaned, { cond: 'mashiv_haruach', highlight: true, label: 'חורף', alreadyClean: true })
        } else if (/^ברוך אתה יהוה האל הקדוש/.test(plain)) {
          pushText(sec1, cleaned, { cond: '!aseret_yemei_teshuva', alreadyClean: true })
        } else if (/^ברוך אתה יהוה המלך הקדוש/.test(plain)) {
          pushText(sec1, cleaned, { cond: 'aseret_yemei_teshuva', highlight: true, label: 'עשי״ת', alreadyClean: true })
        } else if (isWholeSmallHalacha(raw)) {
          if (plain.length <= 120) pushNote(sec1, cleaned, { alreadyClean: true })
        } else if (/נקדש את שמך|כתר יתנו לך|לעמתם|ממקומך|ימלך יהוה/.test(plain)) {
          pushNote(sec1, cleaned, { alreadyClean: true })
        } else {
          pushText(sec1, cleaned, { alreadyClean: true })
        }
      } else if (phase === 2) {
        if (/^אתה חוננתנו/.test(plain) && mode === 'maariv') {
          pushText(sec2, cleaned, { cond: 'motzaei_shabbat', highlight: true, label: 'מוצ״ש', alreadyClean: true })
        } else if (/בתענית ציבור אומר כאן/.test(plain) || /^עננו /.test(plain)) {
          if (mode !== 'maariv') {
            pushText(
              sec2,
              cleaned.replace(/^\(בתענית ציבור אומר כאן הש"ץ\s*/, '').replace(/\)$/, ''),
              { cond: 'fast_day', highlight: true, label: 'עננו (תענית)', alreadyClean: true }
            )
          }
        } else if (/^ברך עלינו/.test(plain) && mode === 'shacharit' && i + 5 < arr.length) {
          const summerWord = cleanText(arr[i + 2] || 'ברכה')
          const winterWord = cleanText(arr[i + 4] || 'טל ומטר לברכה')
          const rest = cleanText(arr[i + 5])
          pushText(sec2, `${cleaned} ${summerWord} ${rest}`, { cond: 'ten_beracha', alreadyClean: true })
          pushText(sec2, `${cleaned} ${winterWord} ${rest}`, {
            cond: 'tal_umatar',
            highlight: true,
            label: 'טל ומטר',
            alreadyClean: true
          })
          i += 5
        } else if (/^ברך עלינו/.test(plain)) {
          // Mincha/Maariv: search next segments up to 'על פני האדמה'
          let j = i + 1
          let summerW = 'בְּרָכָה'
          let winterW = 'טַל וּמָטָר לִבְרָכָה'
          let restStr = ''
          while (j < arr.length && j < i + 8) {
            const sj = cleanText(arr[j])
            const pj = stripNiqqudPlain(sj)
            if (pj === 'ברכה') summerW = sj
            else if (pj.startsWith('טל ומטר')) winterW = sj
            else if (pj.includes('על פני האדמה')) {
              restStr = sj
              break
            }
            j++
          }
          if (restStr) {
            pushText(sec2, `${cleaned} ${summerW} ${restStr}`, { cond: 'ten_beracha', alreadyClean: true })
            pushText(sec2, `${cleaned} ${winterW} ${restStr}`, {
              cond: 'tal_umatar',
              highlight: true,
              label: 'טל ומטר',
              alreadyClean: true
            })
            i = j
          } else {
            pushText(sec2, cleaned, { alreadyClean: true })
          }
        } else if (/^ברוך אתה יהוה מלך אהב צדקה/.test(plain)) {
          pushText(sec2, cleaned, { cond: '!aseret_yemei_teshuva', alreadyClean: true })
        } else if (/^ברוך אתה יהוה המלך המשפט/.test(plain)) {
          pushText(sec2, cleaned, { cond: 'aseret_yemei_teshuva', highlight: true, label: 'עשי״ת', alreadyClean: true })
        } else {
          pushText(sec2, cleaned, { alreadyClean: true })
        }
      } else {
        if (/^יתגדל ויתקדש|^עלינו לשבח/.test(plain)) break
        if (/^בראש חדש ובחול המועד אומרים|^בחנוכה ופורים אומרים/.test(plain)) continue
        // Phase 3: Retzeh, Modim, Birkat Kohanim, Shalom, Elohai Netzor
        if (/^אלהינו ואלהי אבותינו יעלה ויבא/.test(plain)) {
          // Consolidate Yaaleh VeYavo with {DAY_PHRASE}
          let endJ = i + 1
          while (endJ < arr.length && !stripNiqqudPlain(cleanText(arr[endJ])).startsWith('זכרנו')) {
            endJ++
          }
          const ending = endJ < arr.length ? cleanText(arr[endJ]) : ''
          const consolidated = `${cleaned} ${'{DAY_PHRASE}'}. ${ending}`.trim()
          pushText(sec3, consolidated, {
            cond: 'yaale_veyavo',
            highlight: true,
            label: 'יעלה ויבוא',
            alreadyClean: true
          })
          i = endJ
        } else if (/^ועל הנסים|^על הנסים/.test(plain)) {
          pushText(sec3, cleaned, { cond: 'chanukah|purim', highlight: true, label: 'על הניסים', alreadyClean: true })
        } else if (/^בימי מתתיהו/.test(plain)) {
          pushText(sec3, cleaned, { cond: 'chanukah', highlight: true, label: 'לחנוכה', alreadyClean: true })
        } else if (/^בימי מרדכי/.test(plain)) {
          pushText(sec3, cleaned, { cond: 'purim', highlight: true, label: 'לפורים', alreadyClean: true })
        } else if (/^וכתוב לחיים טובים|^בספר חיים ברכה/.test(plain)) {
          pushText(sec3, cleaned, { cond: 'aseret_yemei_teshuva', highlight: true, label: 'עשי״ת', alreadyClean: true })
        } else if (/^אלהינו ואלהי אבותינו ברכנו בברכה|^יברכך|^יאר |^ישא |^אדיר במרום/.test(plain)) {
          if (mode !== 'maariv') {
            pushNote(sec3, cleaned, { alreadyClean: true })
          }
        } else if (/^מודים אנחנו/.test(plain) && /אלהי כל בשר/.test(plain)) {
          if (mode !== 'maariv') pushNote(sec3, cleaned, { alreadyClean: true })
        } else if (/^ברכנו אבינו/.test(plain)) {
          pushText(sec3, cleaned, { alreadyClean: true })
        } else if (/^שלום רב/.test(plain) && mode === 'maariv') {
          pushText(sec3, cleaned, { alreadyClean: true })
        } else if (/^שים שלום|^שלום רב|^המבדיל|^ותחזינה|^מודים|^ועל כלם|^וכל החיים|^רצה |^יהיו לרצון|^אלהי נצור|^עשה .*שלום|^יהי רצון.*בית המקדש/.test(plain)) {
          pushText(sec3, cleaned, { alreadyClean: true })
        } else if (isWholeSmallHalacha(raw)) {
          if (plain.length <= 105 && !/חזן|ש"ץ|כהנים/.test(plain)) {
            pushNote(sec3, cleaned, { alreadyClean: true })
          }
        } else {
          pushText(sec3, cleaned, { alreadyClean: true })
        }
      }
    }

    secs.push({ id: 'avot_gevurot', title: 'אבות, גבורות וקדושה', blocks: sec1 })
    secs.push({ id: 'middle_berachot', title: 'ברכות אמצעיות', blocks: sec2 })
    secs.push({ id: 'avodah_hodayah', title: 'רצה, מודים ושלום', blocks: sec3 })
    return secs
  }

  // --- shacharit_1 ---
  {
    const s1 = []
    {
      const b = []
      pushSegments(b, loadRef('Siddur Sefard, Upon Arising, Modeh Ani').slice(0, 4))
      pushNote(b, 'נוטלים ידיים ומברכים:')
      const mb = loadRef('Siddur Sefard, Weekday Shacharit, Morning Blessings')
      pushSegments(b, mb)
      s1.push({ id: 'modeh_asher', title: 'מודה אני ונטילת ידיים', blocks: b })
    }
    {
      const bt = loadRef('Siddur Sefard, Weekday Shacharit, Blessings on Torah')
      {
        const b = []
        pushSegments(b, bt.slice(7))
        s1.push({ id: 'birkot_hashachar', title: 'ברכות השחר', blocks: b })
      }
      {
        const b = []
        pushSegments(b, bt.slice(0, 7))
        s1.push({ id: 'birkot_hatorah', title: 'ברכות התורה', blocks: b })
      }
    }
    {
      const b = []
      const ua = loadRef('Siddur Sefard, Upon Arising, Modeh Ani')
      pushNote(b, 'בעטיפת טלית קטן:')
      pushSegments(b, ua.slice(4))
      pushNote(b, 'בעטיפת טלית גדול:')
      pushSegments(b, loadRef('Siddur Sefard, Upon Arising, Tallit').filter((s) => !/ברכי נפשי/.test(stripNiqqudPlain(s))))
      pushNote(b, 'בהנחת תפילין:')
      pushSegments(
        b,
        loadRef('Siddur Sefard, Upon Arising, Tefilin').filter((s) => !/לשם יחוד/.test(stripNiqqudPlain(s)))
      )
      s1.push({ id: 'tallit_tefillin', title: 'טלית ותפילין', blocks: b })
    }
    {
      const b = []
      const mp = loadRef('Siddur Sefard, Weekday Shacharit, Morning Prayer')
      pushSegments(b, mp)
      const kb = loadRef('Siddur Sefard, Weekday Shacharit, Korbanot')
      pushSegments(b, kb.slice(7, 25))
      pushText(b, kb[25], { cond: 'rosh_chodesh', highlight: true, label: 'מוסף ר״ח' })
      pushSegments(b, loadRef('Siddur Ashkenaz, Weekday, Shacharit, Preparatory Prayers, Korbanot, Baraita of Rabbi Yishmael'))
      s1.push({ id: 'korbanot', title: 'עקידה, תמיד, קטורת וברייתא', blocks: b })
    }
    prayers.shacharit_1 = makePrayer('shacharit_1', n, 'שחרית א׳ • ברכות השחר', 'shacharit', s1, 'shacharit_2', 'פסוקי דזמרה')
  }

  // --- shacharit_2 ---
  {
    const hodu = loadRef('Siddur Sefard, Weekday Shacharit, Hodu')
    const s2 = []
    {
      const b = []
      pushSegments(b, hodu.slice(1, 11))
      s2.push({ id: 'hodu', title: 'הודו ומזמור שיר חנוכת', blocks: b })
    }
    {
      const b = []
      pushSegments(b, hodu.slice(11, 13))
      s2.push({ id: 'baruch_sheamar', title: 'ברוך שאמר', blocks: b })
    }
    {
      const b = []
      pushNote(b, 'מזמור לתודה (מדלגים בערב פסח, בחוה״מ פסח ובערב יו״כ):')
      pushSegments(b, hodu.slice(13, 15), { cond: '!pesach' })
      s2.push({ id: 'mizmor_letoda', title: 'מזמור לתודה', cond: '!pesach', blocks: b })
    }
    {
      const b = []
      pushSegments(b, hodu.slice(15, 31))
      s2.push({ id: 'ashrei_psalms', title: 'יהי כבוד, אשרי והללויה', blocks: b })
    }
    {
      const b = []
      pushSegments(b, hodu.slice(32))
      s2.push({ id: 'shirat_hayam', title: 'ויברך דוד ושירת הים', blocks: b })
    }
    {
      const b = []
      pushSegments(b, loadRef('Siddur Sefard, Weekday Shacharit, Yishtabach'))
      s2.push({ id: 'yishtabach', title: 'ישתבח', blocks: b })
    }
    prayers.shacharit_2 = makePrayer('shacharit_2', n, 'שחרית ב׳ • פסוקי דזמרה', 'shacharit', s2, 'shacharit_3', 'ק״ש וברכותיה')
  }

  // --- shacharit_3 ---
  {
    const sh = loadRef('Siddur Sefard, Weekday Shacharit, The Shema')
    const s3 = []
    const secB = []
    const secA = []
    const secSh = []
    const secEm = []
    let stage = 0
    for (const raw of sh) {
      const cleaned = cleanText(raw)
      if (!cleaned) continue
      const plain = stripNiqqudPlain(cleaned)
      if (/^אהבת עולם/.test(plain)) stage = 1
      else if (/^שמע ישראל|^אל מלך נאמן/.test(plain)) stage = 2
      else if (/^אמת ויציב|^ויציב/.test(plain)) stage = 3
      if (/^המנהג הפשוט|^המתפלל צריך|^יש להפסיק|^כשקורא/.test(plain)) continue
      if (stage === 0) pushSegments(secB, [raw])
      else if (stage === 1) pushSegments(secA, [raw])
      else if (stage === 2) pushSegments(secSh, [raw])
      else pushSegments(secEm, [raw])
    }
    s3.push({ id: 'yotzer_or', title: 'ברכו ויוצר אור', blocks: secB })
    s3.push({ id: 'ahavat_olam', title: 'אהבת עולם', blocks: secA })
    s3.push({ id: 'shema', title: 'קריאת שמע', blocks: secSh })
    s3.push({ id: 'emet_veyatziv', title: 'אמת ויציב וגאל ישראל', blocks: secEm })
    prayers.shacharit_3 = makePrayer('shacharit_3', n, 'שחרית ג׳ • ק״ש וברכותיה', 'shacharit', s3, 'shacharit_4', 'עמידה')
  }

  // --- shacharit_4 ---
  prayers.shacharit_4 = makePrayer(
    'shacharit_4',
    n,
    'שחרית ד׳ • עמידה',
    'shacharit',
    buildSefardAmidahSections('Siddur Sefard, Weekday Shacharit, Amidah', 'shacharit'),
    'shacharit_5',
    'תחנון וסיום'
  )

  // --- shacharit_5 ---
  {
    const s5 = []
    {
      const b = []
      const mt = loadRef('Siddur Sefard, Weekday Shacharit, For Monday & Thursday')
      pushSegments(b, mt.slice(1, 26), { cond: 'tachanun_long', highlight: true, label: 'והוא רחום (שני וחמישי)' })
      const tc = loadRef('Siddur Sefard, Weekday Shacharit, Tachanun')
      pushSegments(b, tc.slice(1), { cond: 'tachanun' })
      s5.push({ id: 'tachanun', title: 'תחנון ווידוי', cond: 'tachanun', blocks: b })
    }
    {
      const ash = loadRef('Siddur Sefard, Weekday Shacharit, Ashrei')
      {
        const b = []
        pushSegments(b, ash.slice(0, 1))
        pushSegments(b, ash.slice(3, 4), { cond: 'tachanun' })
        pushSegments(b, ash.slice(5, 16))
        s5.push({ id: 'ashrei_uva', title: 'אשרי ובא לציון', blocks: b })
      }
      {
        const b = []
        pushSegments(b, loadRef('Siddur Sefard, Weekday Shacharit, Aleinu').slice(1))
        s5.push({ id: 'aleinu', title: 'עלינו לשבח', blocks: b })
      }
    }
    {
      const song = loadRef('Siddur Sefard, Weekday Shacharit, Song of the Day')
      const dayConfigs = [
        { dow: 'dow_0', title: 'שיר של יום • ראשון', start: 2, end: 4 },
        { dow: 'dow_1', title: 'שיר של יום • שני', start: 6, end: 8 },
        { dow: 'dow_2', title: 'שיר של יום • שלישי', start: 10, end: 12 },
        { dow: 'dow_3', title: 'שיר של יום • רביעי', start: 14, end: 16 },
        { dow: 'dow_4', title: 'שיר של יום • חמישי', start: 18, end: 20 },
        { dow: 'dow_5', title: 'שיר של יום • שישי', start: 22, end: 24 }
      ]
      for (const dc of dayConfigs) {
        const b = []
        pushSegments(b, song.slice(dc.start, dc.end))
        pushText(b, song[24])
        s5.push({ id: `shir_${dc.dow}`, title: dc.title, cond: dc.dow, blocks: b })
      }
      {
        const b = []
        pushNote(b, 'בשבת אומרים מזמור שיר ליום השבת (תהילים צ״ב).')
        pushText(
          b,
          'מִזְמוֹר שִׁיר לְיוֹם הַשַּׁבָּת: טוֹב לְהֹדוֹת לַיְהֹוָה וּלְזַמֵּר לְשִׁמְךָ עֶלְיוֹן: לְהַגִּיד בַּבֹּקֶר חַסְדֶּךָ וֶאֱמוּנָתְךָ בַּלֵּילוֹת:',
          { alreadyClean: true }
        )
        s5.push({ id: 'shir_dow_6', title: 'שיר של יום • שבת', cond: 'dow_6', blocks: b })
      }
    }
    {
      const b = []
      pushSegments(b, loadRef('Siddur Sefard, Weekday Shacharit, Barchi Nafshi').slice(1, 8))
      s5.push({ id: 'barchi_nafshi', title: 'ברכי נפשי (ר״ח)', cond: 'rosh_chodesh', blocks: b })
    }
    {
      const b = []
      pushSegments(b, loadRef('Siddur Sefard, Weekday Shacharit, L\'David Hashem').slice(1, 2))
      s5.push({ id: 'ledavid', title: 'לדוד יי אורי', cond: 'ledavid_elul', blocks: b })
    }
    prayers.shacharit_5 = makePrayer('shacharit_5', n, 'שחרית ה׳ • תחנון וסיום', 'shacharit', s5)
  }

  // --- mincha ---
  {
    const sm = []
    {
      const b = []
      pushSegments(b, loadRef('Siddur Sefard, Weekday Shacharit, Ashrei').slice(0, 1))
      sm.push({ id: 'ashrei', title: 'אשרי', blocks: b })
    }
    sm.push(...buildSefardAmidahSections('Siddur Sefard, Weekday Mincha, Amidah', 'mincha'))
    {
      const b = []
      const mt = loadRef('Siddur Sefard, Weekday Mincha, Tachanun')
      pushSegments(b, mt.slice(1, 31), { cond: 'tachanun' })
      sm.push({ id: 'tachanun', title: 'תחנון ווידוי', cond: 'tachanun', blocks: b })
    }
    {
      const b = []
      pushSegments(b, loadRef('Siddur Sefard, Weekday Shacharit, Aleinu').slice(1))
      sm.push({ id: 'aleinu', title: 'עלינו לשבח', blocks: b })
    }
    {
      const b = []
      pushSegments(b, loadRef('Siddur Sefard, Weekday Shacharit, L\'David Hashem').slice(1, 2))
      sm.push({ id: 'ledavid', title: 'לדוד יי אורי', cond: 'ledavid_elul', blocks: b })
    }
    prayers.mincha = makePrayer('mincha', n, 'תפילת מנחה', 'mincha', sm)
  }

  // --- arvit ---
  {
    const sa = []
    const sh = loadRef('Siddur Sefard, Weekday Maariv, The Shema')
    {
      const b = []
      pushSegments(b, sh.slice(1, 8))
      sa.push({ id: 'barchot_shema', title: 'והוא רחום, ברכו וברכות ק״ש', blocks: b })
    }
    {
      const b = []
      // Slice [8..26) stops cleanly after Hashkiveinu and OMITS diaspora Baruch Hashem L'Olam / Yir'u Eineinu ([26..28])!
      pushSegments(b, sh.slice(8, 26))
      sa.push({ id: 'shema_hashkiveinu', title: 'שמע והשכיבנו', blocks: b })
    }
    sa.push(...buildSefardAmidahSections('Siddur Sefard, Weekday Maariv, Amidah', 'maariv'))
    {
      const b = []
      pushSegments(b, loadRef('Siddur Sefard, Weekday Shacharit, Aleinu').slice(1))
      sa.push({ id: 'aleinu', title: 'עלינו לשבח', blocks: b })
    }
    {
      const b = []
      pushSegments(b, loadRef('Siddur Sefard, Weekday Shacharit, L\'David Hashem').slice(1, 2))
      sa.push({ id: 'ledavid', title: 'לדוד יי אורי', cond: 'ledavid_elul', blocks: b })
    }
    {
      const b = []
      const om = loadRef('Siddur Sefard, Weekday Maariv, Sefirat HaOmer')
      pushSegments(b, om.slice(1, 4))
      pushText(b, '{OMER_COUNT}', { highlight: true, label: 'הספירה להיום', alreadyClean: true })
      pushSegments(b, om.slice(62))
      sa.push({ id: 'sefirat_haomer', title: 'ספירת העומר', cond: 'sefirat_haomer', blocks: b })
    }
    prayers.arvit = makePrayer('arvit', n, 'תפילת ערבית', 'arvit', sa)
  }

  // --- hallel ---
  {
    const hl = loadRef('Siddur Sefard, Rosh Chodesh, Hallel')
    const sh = []
    {
      const b = []
      pushText(
        b,
        'בָּרוּךְ אַתָּה יְהֹוָה אֱלֹהֵינוּ מֶלֶךְ הָעוֹלָם, אֲשֶׁר קִדְּשָׁנוּ בְּמִצְוֹתָיו וְצִוָּנוּ לִגְמֹר אֶת הַהַלֵּל:',
        { cond: 'hallel_full', highlight: true, label: 'ברכת ההלל (הלל שלם)', alreadyClean: true }
      )
      pushText(b, cleanText(hl[2]), {
        cond: '!hallel_full',
        highlight: true,
        label: 'ברכת ההלל (חצי הלל)',
        alreadyClean: true
      })
      sh.push({ id: 'beracha', title: 'ברכת ההלל', blocks: b })
    }
    {
      const b = []
      pushSegments(b, hl.slice(3, 5))
      sh.push({ id: 'p113_114', title: 'תהילים קי״ג–קי״ד', blocks: b })
    }
    {
      const b = []
      pushText(b, hl[6], { cond: 'hallel_full', highlight: true, label: 'נאמר בהלל שלם בלבד' })
      pushText(b, hl[7])
      pushText(b, hl[9], { cond: 'hallel_full', highlight: true, label: 'נאמר בהלל שלם בלבד' })
      pushText(b, hl[10])
      sh.push({ id: 'p115_116', title: 'תהילים קט״ו–קט״ז', blocks: b })
    }
    {
      const b = []
      pushSegments(b, hl.slice(11, 25))
      sh.push({ id: 'p117_118', title: 'תהילים קי״ז–קי״ח ויהללוך', blocks: b })
    }
    prayers.hallel = makePrayer('hallel', n, 'סדר הלל', 'festive', sh)
  }

  // --- musaf_rc ---
  {
    const mu = loadRef('Siddur Sefard, Rosh Chodesh, Mussaf')
    const mr = []
    {
      const b = []
      pushSegments(b, mu.slice(2, 6))
      pushText(b, 'מוֹרִיד הַטָּל:', { cond: 'morid_hatal', highlight: true, label: 'קיץ', alreadyClean: true })
      pushText(b, 'מַשִּׁיב הָרוּחַ וּמוֹרִיד הַגָּשֶׁם:', {
        cond: 'mashiv_haruach',
        highlight: true,
        label: 'חורף',
        alreadyClean: true
      })
      pushSegments(b, mu.slice(7, 12))
      mr.push({ id: 'avot_kedusha', title: 'אבות, גבורות וכתר', blocks: b })
    }
    {
      const b = []
      pushSegments(b, mu.slice(12, 16))
      mr.push({ id: 'roshei_chadashim', title: 'ראשי חדשים', blocks: b })
    }
    {
      const b = []
      pushSegments(b, mu.slice(16, 21))
      pushSegments(b, mu.slice(24, 39))
      mr.push({ id: 'avodah_shalom', title: 'רצה, מודים ושלום', blocks: b })
    }
    prayers.musaf_rc = makePrayer('musaf_rc', n, 'מוסף לראש חודש', 'festive', mr)
  }

  // --- birkat_hamazon ---
  {
    const bm = loadRef('Siddur Sefard, Birchat HaMazon, Birchat HaMazon')
    const sb = []
    {
      const b = []
      pushNote(b, 'שיר שלפני ברכת המזון:')
      pushText(b, bm[1] || cleanText(seg('Siddur Ashkenaz, Berachot, Birkat HaMazon', 1)), { cond: 'weekday' })
      pushText(b, bm[3] || cleanText(seg('Siddur Ashkenaz, Berachot, Birkat HaMazon', 3)), { cond: 'festive' })
      pushNote(b, 'שלושה שאכלו כאחד חייבים בזימון:')
      pushNote(b, 'המזמן: רַבּוֹתַי נְבָרֵךְ.')
      pushNote(b, 'המסובים: יְהִי שֵׁם יְהֹוָה מְבֹרָךְ מֵעַתָּה וְעַד עוֹלָם.')
      pushText(b, bm[16] || cleanText(seg('Siddur Ashkenaz, Berachot, Birkat HaMazon', 12)))
      pushText(b, bm[18])
      pushNote(b, 'המזמן חוזר: בָּרוּךְ (בעשרה: אֱלֹהֵינוּ) שֶׁאָכַלְנוּ מִשֶּׁלּוֹ וּבְטוּבוֹ חָיִינוּ.')
      sb.push({ id: 'zimun', title: 'זימון', blocks: b })
    }
    {
      const b = []
      pushText(b, bm[36])
      sb.push({ id: 'hazan', title: 'הזן את הכל', blocks: b })
    }
    {
      const b = []
      pushText(b, bm[38])
      const alIndex = bm.findIndex((x) => /על הנסים|ועל הנסים/.test(stripNiqqudPlain(x)))
      const hanIdx = bm.findIndex((x) => /בימי מתתיהו/.test(stripNiqqudPlain(x)))
      const purIdx = bm.findIndex((x) => /בימי מרדכי/.test(stripNiqqudPlain(x)))
      const hakolIdx = bm.findIndex((x) => /^ועל הכל/.test(stripNiqqudPlain(cleanText(x))))
      if (alIndex >= 0) pushText(b, bm[alIndex], { cond: 'chanukah|purim', highlight: true, label: 'על הניסים' })
      if (hanIdx >= 0) pushText(b, bm[hanIdx], { cond: 'chanukah', highlight: true, label: 'לחנוכה' })
      if (purIdx >= 0) pushText(b, bm[purIdx], { cond: 'purim', highlight: true, label: 'לפורים' })
      if (hakolIdx >= 0) pushText(b, bm[hakolIdx])
      sb.push({ id: 'nodeh', title: 'נודה לך (ברכת הארץ)', blocks: b })
    }
    {
      const b = []
      const rahIdx = bm.findIndex((x) => /^רחם/.test(stripNiqqudPlain(cleanText(x))))
      const retIdx = bm.findIndex((x) => /^רצה והחליצנו/.test(stripNiqqudPlain(cleanText(x))))
      const uvIdx = bm.findIndex((x) => /^ובנה ירושלים/.test(stripNiqqudPlain(cleanText(x))))
      if (rahIdx >= 0) pushText(b, bm[rahIdx])
      if (retIdx >= 0) pushText(b, bm[retIdx], { cond: 'shabbat', highlight: true, label: 'לשבת' })
      pushText(
        b,
        'אֱלֹהֵינוּ וֵאלֹהֵי אֲבוֹתֵינוּ יַעֲלֶה וְיָבֹא וְיַגִּיעַ וְיֵרָאֶה וְיֵרָצֶה וְיִשָּׁמַע וְיִפָּקֵד וְיִזָּכֵר זִכְרוֹנֵנוּ וּפִקְדוֹנֵנוּ, וְזִכְרוֹן אֲבוֹתֵינוּ, וְזִכְרוֹן מָשִׁיחַ בֶּן דָּוִד עַבְדֶּךָ, וְזִכְרוֹן יְרוּשָׁלַיִם עִיר קָדְשֶׁךָ, וְזִכְרוֹן כָּל עַמְּךָ בֵּית יִשְׂרָאֵל לְפָנֶיךָ, לִפְלֵיטָה לְטוֹבָה לְחֵן וּלְחֶסֶד וּלְרַחֲמִים, לְחַיִּים טוֹבִים וּלְשָׁלוֹם בְּיוֹם {DAY_PHRASE}. זָכְרֵנוּ יְהֹוָה אֱלֹהֵינוּ בּוֹ לְטוֹבָה, וּפָקְדֵנוּ בּוֹ לִבְרָכָה, וְהוֹשִׁיעֵנוּ בּוֹ לְחַיִּים טוֹבִים, וּבִדְבַר יְשׁוּעָה וְרַחֲמִים חוּס וְחָנֵּנוּ, וְרַחֵם עָלֵינוּ וְהוֹשִׁיעֵנוּ, כִּי אֵלֶיךָ עֵינֵינוּ, כִּי אֵל מֶלֶךְ חַנּוּן וְרַחוּם אָתָּה:',
        { cond: 'yaale_veyavo', highlight: true, label: 'יעלה ויבוא', alreadyClean: true }
      )
      if (uvIdx >= 0) pushText(b, bm[uvIdx])
      sb.push({ id: 'boneh', title: 'בונה ירושלים', blocks: b })
    }
    {
      const b = []
      const hatIdx = bm.findIndex((x) => /האל אבינו/.test(stripNiqqudPlain(x)))
      if (hatIdx >= 0) pushText(b, bm[hatIdx])
      sb.push({ id: 'hatov', title: 'הטוב והמטיב', blocks: b })
    }
    {
      const b = []
      const hatIdx = bm.findIndex((x) => /האל אבינו/.test(stripNiqqudPlain(x)))
      const yiruIdx = bm.findIndex((x) => /^יראו את יהוה קדושיו/.test(stripNiqqudPlain(cleanText(x))))
      const hStart = hatIdx >= 0 ? hatIdx + 1 : 60
      const hEnd = yiruIdx >= 0 ? yiruIdx : bm.length
      for (let i = hStart; i < hEnd; i++) {
        const plain = stripNiqqudPlain(cleanText(bm[i]))
        if (!plain) continue
        if (/בשבת/.test(plain) && i + 1 < hEnd && /הרחמן/.test(stripNiqqudPlain(bm[i + 1]))) {
          pushText(b, bm[i + 1], { cond: 'shabbat', highlight: true, label: 'לשבת' })
          i++
        } else if (/בראש חודש/.test(plain) && i + 1 < hEnd) {
          pushText(b, bm[i + 1], { cond: 'rosh_chodesh', highlight: true, label: 'לראש חודש' })
          i++
        } else if (/ביום טוב/.test(plain) && i + 1 < hEnd) {
          pushText(b, bm[i + 1], { cond: 'yom_tov|rosh_hashanah', highlight: true, label: 'ליום טוב' })
          i++
        } else if (/בראש השנה/.test(plain) && i + 1 < hEnd) {
          pushText(b, bm[i + 1], { cond: 'rosh_hashanah', highlight: true, label: 'לראש השנה' })
          i++
        } else if (/בסוכות/.test(plain) && i + 1 < hEnd) {
          pushText(b, bm[i + 1], { cond: 'sukkot', highlight: true, label: 'לסוכות' })
          i++
        } else if (/מגדיל/.test(plain)) {
          pushText(
            b,
            'הָרַחֲמָן הוּא יְזַכֵּנוּ לִימוֹת הַמָּשִׁיחַ וּלְחַיֵּי הָעוֹלָם הַבָּא. {MIGDOL} יְשׁוּעוֹת מַלְכּוֹ וְעֹשֶׂה חֶסֶד לִמְשִׁיחוֹ לְדָוִד וּלְזַרְעוֹ עַד עוֹלָם: עֹשֶׂה שָׁלוֹם בִּמְרוֹמָיו, הוּא יַעֲשֶׂה שָׁלוֹם עָלֵינוּ וְעַל כָּל יִשְׂרָאֵל וְאִמְרוּ אָמֵן:',
            { alreadyClean: true }
          )
        } else if (isWholeSmallHalacha(bm[i])) {
          if (plain.length <= 95 && !/אורח|אבי מורי|בעל הבית|אם שכח/.test(plain)) {
            pushNote(b, bm[i], { alreadyClean: false })
          }
        } else {
          pushText(b, bm[i])
        }
      }
      if (yiruIdx >= 0) pushText(b, bm[yiruIdx])
      sb.push({ id: 'harachaman', title: 'הרחמן וסיום', blocks: b })
    }
    prayers.birkat_hamazon = makePrayer('birkat_hamazon', n, 'ברכת המזון', 'berachot', sb)
  }

  // --- berachot (EXACT 4 sections) ---
  {
    const sbe = []
    {
      const b = []
      const me = loadRef('Siddur Sefard, Blessings, Me\'ein Shalosh')
      pushText(b, me[2])
      pushNote(b, 'למיני מזונות: עַל הַמִּחְיָה וְעַל הַכַּלְכָּלָה')
      pushNote(b, 'ליין: עַל הַגֶּפֶן וְעַל פְּרִי הַגֶּפֶן')
      pushNote(b, 'לפירות שבעת המינים: עַל הָעֵץ וְעַל פְּרִי הָעֵץ')
      pushText(b, me[7])
      pushText(b, 'וּרְצֵה וְהַחֲלִיצֵנוּ בְּיוֹם הַשַּׁבָּת הַזֶּה:', {
        cond: 'shabbat',
        highlight: true,
        label: 'לשבת',
        alreadyClean: true
      })
      pushText(b, 'וְזָכְרֵנוּ לְטוֹבָה בְּיוֹם רֹאשׁ הַחֹדֶשׁ הַזֶּה:', {
        cond: 'rosh_chodesh',
        highlight: true,
        label: 'לראש חודש',
        alreadyClean: true
      })
      pushText(
        b,
        'כִּי אַתָּה יְהֹוָה טוֹב וּמֵטִיב לַכֹּל, וְנוֹדֶה לְךָ עַל הָאָרֶץ וְעַל מִחְיָתָהּ (ליין: וְעַל פְּרִי גַּפְנָהּ / לפירות: וְעַל פֵּרוֹתֶיהָ). בָּרוּךְ אַתָּה יְהֹוָה עַל הָאָרֶץ וְעַל הַמִּחְיָה וְעַל הַכַּלְכָּלָה (וְעַל פְּרִי גַּפְנָהּ / וְעַל פֵּרוֹתֶיהָ):',
        { alreadyClean: true }
      )
      sbe.push({ id: 'meein_shalosh', title: 'מעין שלוש (על המחיה)', blocks: b })
    }
    {
      const b = []
      const bn = loadRef('Siddur Sefard, Blessings, Borei Nefashot')
      pushNote(b, 'על פירות, ירקות, משקין ושאר מאכלים:')
      pushText(b, bn[2])
      sbe.push({ id: 'borei_nefashot', title: 'בורא נפשות', blocks: b })
    }
    {
      const b = []
      const mb = loadRef('Siddur Sefard, Weekday Shacharit, Morning Blessings')
      pushText(b, mb[1])
      sbe.push({ id: 'asher_yatzar', title: 'אשר יצר', blocks: b })
    }
    {
      const b = []
      const td = loadRef('Siddur Sefard, Blessings, Traveler\'s Prayer')
      pushText(b, td[2])
      pushText(b, td[4])
      pushText(b, td[7])
      sbe.push({ id: 'tefillat_haderech', title: 'תפילת הדרך', blocks: b })
    }
    prayers.berachot = makePrayer('berachot', n, 'ברכות ותפילות', 'berachot', sbe)
  }

  // --- shema_bedtime ---
  {
    const ss = []
    const ks = loadRef('Siddur Sefard, Bedtime Shema')
    {
      const b = []
      pushText(b, ks[0])
      pushText(b, ks[1])
      ss.push({ id: 'hamapil', title: 'מחילה והמפיל', blocks: b })
    }
    {
      const b = []
      pushSegments(b, ks.slice(3, 13))
      ss.push({ id: 'shema', title: 'קריאת שמע', blocks: b })
    }
    {
      const b = []
      pushSegments(b, ks.slice(13))
      ss.push({ id: 'shmirah', title: 'פסוקי שמירה', blocks: b })
    }
    prayers.shema_bedtime = makePrayer('shema_bedtime', n, 'ק״ש על המיטה', 'berachot', ss)
  }

  return prayers
}

// ===========================================================================
// EDOT HAMIZRACH BUILDER
// ===========================================================================

function buildEdot() {
  const n = 'edot_hamizrach'
  const prayers = {}

  function buildEdotAmidahSections(ref, mode) {
    const arr = loadRef(ref)
    const sec1 = []
    const sec2 = []
    const sec3 = []
    let phase = 1

    for (let i = 1; i < arr.length; i++) {
      const raw = arr[i]
      const cleaned = cleanText(raw)
      if (!cleaned) continue
      const plain = stripNiqqudPlain(cleaned)

      // Stop before trailing Avinu Malkeinu / Yehi Shem / Motzaei Shabbat Kaddish (will add V'Ata Kadosh explicitly for Maariv)
      if (/^אבינו מלכנו|^הריני מכין עצמי|^ברכי נפשי|^יהי שם יהוה/.test(plain)) break
      if (/^בימים שאין בהם תחנון|^בראש חודש אומרים כאן הלל/.test(plain)) break
      if (/^בברכת "מודים" יכרע|^ברכת כהנים$|^סגולה לומר|^נוסח עננו בג/.test(plain)) continue
      if (/^לשם יחוד|^כשעוקר הכהן|^וכשעומדים הכהנים|^כשמתחיל שליח ציבור/.test(plain)) continue

      if (/^אתה חונן/.test(plain)) phase = 2
      if (/^רצה יהוה/.test(plain)) phase = 3

      if (phase === 1) {
        if (/^בקיץ: מוריד הטל/.test(plain)) {
          pushText(sec1, 'מוֹרִיד הַטָּל:', { cond: 'morid_hatal', highlight: true, label: 'קיץ', alreadyClean: true })
          pushText(sec1, 'מַשִּׁיב הָרוּחַ וּמוֹרִיד הַגָּשֶׁם:', {
            cond: 'mashiv_haruach',
            highlight: true,
            label: 'חורף',
            alreadyClean: true
          })
        } else if (/^זכרנו לחיים|^מי כמוך אב הרחמן/.test(plain)) {
          pushText(sec1, cleaned, { cond: 'aseret_yemei_teshuva', highlight: true, label: 'עשי״ת', alreadyClean: true })
        } else if (/^אתה קדוש ושמך קדוש/.test(plain)) {
          pushText(sec1, cleaned, { cond: '!aseret_yemei_teshuva', alreadyClean: true })
          pushText(sec1, cleaned.replace(/הָאֵל הַקָּדוֹשׁ/, 'הַמֶּלֶךְ הַקָּדוֹשׁ'), {
            cond: 'aseret_yemei_teshuva',
            highlight: true,
            label: 'עשי״ת',
            alreadyClean: true
          })
        } else if (/נקדישך ונעריצך|כתר יתנו לך/.test(plain)) {
          if (mode !== 'maariv') pushNote(sec1, cleaned, { alreadyClean: true })
        } else {
          pushSegments(sec1, [raw])
        }
      } else if (phase === 2) {
        if (/^אתה חוננתנו/.test(plain) && mode === 'maariv') {
          pushText(sec2, cleaned, { cond: 'motzaei_shabbat', highlight: true, label: 'מוצ״ש', alreadyClean: true })
        } else if (/^עננו אבינו עננו/.test(plain)) {
          if (mode !== 'maariv') {
            pushText(sec2, cleaned, { cond: 'fast_day', highlight: true, label: 'עננו (תענית)', alreadyClean: true })
          }
        } else if (/^ברכנו יהוה אלהינו בכל מעשי ידינו/.test(plain)) {
          pushText(sec2, cleaned, { cond: 'ten_beracha', alreadyClean: true })
        } else if (/^ברך עלינו/.test(plain)) {
          pushText(sec2, cleaned, { cond: 'tal_umatar', highlight: true, label: 'טל ומטר', alreadyClean: true })
        } else if (/^השיבה שופטינו/.test(plain)) {
          pushText(sec2, cleaned, { cond: '!aseret_yemei_teshuva', alreadyClean: true })
          pushText(
            sec2,
            cleaned.replace(/מֶלֶךְ אוֹהֵב צְדָקָה וּמִשְׁפָּט/, 'הַמֶּלֶךְ הַמִּשְׁפָּט'),
            { cond: 'aseret_yemei_teshuva', highlight: true, label: 'עשי״ת', alreadyClean: true }
          )
        } else if (/^בתענית אומר היחיד עננו/.test(plain)) {
          continue
        } else {
          pushSegments(sec2, [raw])
        }
      } else {
        if (/^בראש חודש ובחול המועד אומרים/.test(plain)) {
          let endJ = i + 1
          while (endJ < arr.length && !stripNiqqudPlain(cleanText(arr[endJ])).startsWith('לרחם בו עלינו')) {
            endJ++
          }
          pushText(
            sec3,
            'אֱלֹהֵינוּ וֵאלֹהֵי אֲבוֹתֵינוּ, יַעֲלֶה וְיָבֹא, וְיַגִּיעַ וְיֵרָאֶה, וְיֵרָצֶה וְיִשָּׁמַע, וְיִפָּקֵד וְיִזָּכֵר זִכְרוֹנֵנוּ וְזִכְרוֹן אֲבוֹתֵינוּ, זִכְרוֹן יְרוּשָׁלַיִם עִירָךְ, וְזִכְרוֹן מָשִׁיחַ בֶּן דָּוִד עַבְדָּךְ, וְזִכְרוֹן כָּל עַמְּךָ בֵּית יִשְׂרָאֵל לְפָנֶיךָ, לִפְלֵיטָה לְטוֹבָה, לְחֵן לְחֶסֶד וּלְרַחֲמִים, בְּיוֹם {DAY_PHRASE}, לְרַחֵם בּוֹ עָלֵינוּ וּלְהוֹשִׁיעֵנוּ. זָכְרֵנוּ יְהֹוָה אֱלֹהֵינוּ בּוֹ לְטוֹבָה, וּפָקְדֵנוּ בּוֹ לִבְרָכָה, וְהוֹשִׁיעֵנוּ בּוֹ לְחַיִּים טוֹבִים, בִּדְבַר יְשׁוּעָה וְרַחֲמִים חוּס וְחָנֵּנוּ, וַחֲמוֹל וְרַחֵם עָלֵינוּ, וְהוֹשִׁיעֵנוּ כִּי אֵלֶיךָ עֵינֵינוּ, כִּי אֵל מֶלֶךְ חַנּוּן וְרַחוּם אָתָּה:',
            { cond: 'yaale_veyavo', highlight: true, label: 'יעלה ויבוא', alreadyClean: true }
          )
          i = endJ
        } else if (/^על הנסים/.test(plain)) {
          pushText(sec3, cleaned, { cond: 'chanukah|purim', highlight: true, label: 'על הניסים', alreadyClean: true })
        } else if (/^(?:בחנוכה אומרים:?\s*)?בימי מתתיה/.test(plain)) {
          pushText(sec3, cleaned.replace(/^בחנוכה אומרים:?\s*/, ''), { cond: 'chanukah', highlight: true, label: 'לחנוכה', alreadyClean: true })
        } else if (/^(?:בפורים אומרים:?\s*)?בימי מרדכי/.test(plain)) {
          pushText(sec3, cleaned.replace(/^בפורים אומרים:?\s*/, ''), { cond: 'purim', highlight: true, label: 'לפורים', alreadyClean: true })
        } else if (/^מודים דרבנן/.test(plain)) {
          if (mode !== 'maariv') pushNote(sec3, cleaned, { alreadyClean: true })
        } else if (/^אלהינו ואלהי אבותינו ברכנו|^יברכך|^יאר |^ישא |^רבון העולמים עשינו/.test(plain)) {
          if (mode !== 'maariv') pushNote(sec3, cleaned, { alreadyClean: true })
        } else if (/^שים שלום|^שלום רב/.test(plain)) {
          pushText(sec3, cleaned, { alreadyClean: true })
          pushText(
            sec3,
            'וּבְסֵפֶר חַיִּים בְּרָכָה וְשָׁלוֹם, וּפַרְנָסָה טוֹבָה וִישׁוּעָה וְנֶחָמָה וּגְזֵרוֹת טוֹבוֹת, נִזָּכֵר וְנִכָּתֵב לְפָנֶיךָ אֲנַחְנוּ וְכָל עַמְּךָ בֵּית יִשְׂרָאֵל, לְחַיִּים טוֹבִים וּלְשָׁלוֹם:',
            { cond: 'aseret_yemei_teshuva', highlight: true, label: 'עשי״ת', alreadyClean: true }
          )
        } else {
          pushSegments(sec3, [raw])
        }
      }
    }

    return [
      { id: 'avot_gevurot', title: 'אבות, גבורות וקדושה', blocks: sec1 },
      { id: 'middle_berachot', title: 'ברכות אמצעיות', blocks: sec2 },
      { id: 'avodah_hodayah', title: 'רצה, מודים ושלום', blocks: sec3 }
    ]
  }

  // --- shacharit_1 ---
  {
    const s1 = []
    {
      const b = []
      const ma = loadRef('Siddur Edot HaMizrach, Preparatory Prayers, Modeh Ani')
      pushText(b, cleanText(ma[3]).replace(/האשה אומרת:\s*מודה\s*/g, ''), { alreadyClean: true })
      const mb = loadRef('Siddur Edot HaMizrach, Preparatory Prayers, Morning Blessings')
      pushSegments(b, mb.slice(1, 7))
      s1.push({ id: 'modeh_asher', title: 'מודה אני ונטילת ידיים', blocks: b })
    }
    {
      const b = []
      const mb = loadRef('Siddur Edot HaMizrach, Preparatory Prayers, Morning Blessings')
      pushSegments(b, mb.slice(7))
      s1.push({ id: 'birkot_hashachar', title: 'ברכות השחר', blocks: b })
    }
    {
      const b = []
      pushSegments(b, loadRef('Siddur Edot HaMizrach, Preparatory Prayers, Torah Blessings').slice(1))
      s1.push({ id: 'birkot_hatorah', title: 'ברכות התורה', blocks: b })
    }
    {
      const b = []
      pushSegments(b, loadRef('Siddur Edot HaMizrach, Weekday Shacharit, Order of Talit').slice(1))
      pushSegments(b, loadRef('Siddur Edot HaMizrach, Weekday Shacharit, Order of Tefillin').slice(1))
      s1.push({ id: 'tallit_tefillin', title: 'טלית ותפילין', blocks: b })
    }
    {
      const b = []
      const mp = loadRef('Siddur Edot HaMizrach, Weekday Shacharit, Morning Prayer')
      pushSegments(b, mp.slice(3))
      s1.push({ id: 'korbanot', title: 'עקידה, שמע וקרבן התמיד', blocks: b })
    }
    prayers.shacharit_1 = makePrayer('shacharit_1', n, 'שחרית א׳ • ברכות השחר', 'shacharit', s1, 'shacharit_2', 'פסוקי דזמרה')
  }

  // --- shacharit_2 ---
  {
    const s2 = []
    {
      const b = []
      const hd = loadRef('Siddur Edot HaMizrach, Weekday Shacharit, Hodu')
      pushSegments(b, hd.slice(1, 6))
      pushSegments(b, hd.slice(6, 8), { cond: 'aseret_yemei_teshuva' })
      pushSegments(b, hd.slice(8))
      s2.push({ id: 'hodu', title: 'הודו', blocks: b })
    }
    const pz = loadRef('Siddur Edot HaMizrach, Weekday Shacharit, Pesukei D\'Zimra')
    {
      const b = []
      // Extract ברוך שאמר cleanly from pz[1] (between holding tzitzit notes)
      const p1Parts = String(pz[1]).split(/<br\s*\/?>/i)
      const bsRaw = p1Parts.find((p) => /ברוך שאמר והיה/.test(stripNiqqudPlain(p))) || pz[1]
      pushText(b, bsRaw)
      s2.push({ id: 'baruch_sheamar', title: 'ברוך שאמר', blocks: b })
    }
    {
      const b = []
      pushNote(b, 'מזמור לתודה (מדלגים בערב פסח ובחוה״מ פסח):')
      pushText(b, pz[2], { cond: '!pesach' })
      s2.push({ id: 'mizmor_letoda', title: 'מזמור לתודה', cond: '!pesach', blocks: b })
    }
    {
      const b = []
      pushSegments(b, pz.slice(3, 13))
      s2.push({ id: 'ashrei_psalms', title: 'יהי כבוד, אשרי והללויה', blocks: b })
    }
    {
      const b = []
      pushSegments(b, pz.slice(13, 18))
      s2.push({ id: 'shirat_hayam', title: 'ויברך דוד ושירת הים', blocks: b })
    }
    {
      const b = []
      pushText(b, pz[18])
      pushText(b, pz[20], { cond: 'aseret_yemei_teshuva', highlight: true, label: 'שיר המעלות (עשי״ת)' })
      pushSegments(b, pz.slice(23))
      s2.push({ id: 'yishtabach', title: 'ישתבח וברכו', blocks: b })
    }
    prayers.shacharit_2 = makePrayer('shacharit_2', n, 'שחרית ב׳ • פסוקי דזמרה', 'shacharit', s2, 'shacharit_3', 'ק״ש וברכותיה')
  }

  // --- shacharit_3 ---
  {
    const sh = loadRef('Siddur Edot HaMizrach, Weekday Shacharit, The Shema')
    const s3 = []
    const secB = []
    const secA = []
    const secSh = []
    const secEm = []
    let stage = 0
    for (let i = 1; i < sh.length; i++) {
      const raw = sh[i]
      const cleaned = cleanText(raw)
      if (!cleaned) continue
      const plain = stripNiqqudPlain(cleaned)
      if (/^אהבת עולם/.test(plain)) stage = 1
      else if (/^שמע ישראל|^אל מלך נאמן/.test(plain)) stage = 2
      else if (/^ויציב(?=\s|,|$)|^אמת ויציב/.test(plain)) stage = 3
      if (stage === 0) pushSegments(secB, [raw])
      else if (stage === 1) pushSegments(secA, [raw])
      else if (stage === 2) pushSegments(secSh, [raw])
      else pushSegments(secEm, [raw])
    }
    s3.push({ id: 'yotzer_or', title: 'יוצר אור', blocks: secB })
    s3.push({ id: 'ahavat_olam', title: 'אהבת עולם', blocks: secA })
    s3.push({ id: 'shema', title: 'קריאת שמע', blocks: secSh })
    s3.push({ id: 'emet_veyatziv', title: 'אמת ויציב וגאל ישראל', blocks: secEm })
    prayers.shacharit_3 = makePrayer('shacharit_3', n, 'שחרית ג׳ • ק״ש וברכותיה', 'shacharit', s3, 'shacharit_4', 'עמידה')
  }

  // --- shacharit_4 ---
  prayers.shacharit_4 = makePrayer(
    'shacharit_4',
    n,
    'שחרית ד׳ • עמידה',
    'shacharit',
    buildEdotAmidahSections('Siddur Edot HaMizrach, Weekday Shacharit, Amida', 'shacharit'),
    'shacharit_5',
    'תחנון וסיום'
  )

  // --- shacharit_5 ---
  {
    const s5 = []
    {
      const b = []
      pushSegments(b, loadRef('Siddur Edot HaMizrach, Weekday Shacharit, Vidui').slice(1, 29), { cond: 'tachanun' })
      s5.push({ id: 'tachanun', title: 'וידוי ונפילת אפיים', cond: 'tachanun', blocks: b })
    }
    {
      const b = []
      const ash = loadRef('Siddur Edot HaMizrach, Weekday Shacharit, Ashrei')
      pushSegments(b, ash.slice(1, 4))
      pushSegments(b, ash.slice(5), { cond: 'tachanun' })
      pushSegments(b, loadRef('Siddur Edot HaMizrach, Weekday Shacharit, Uva LeSion').slice(1, 3))
      s5.push({ id: 'ashrei_uva', title: 'אשרי ובא לציון', blocks: b })
    }
    {
      const b = []
      pushSegments(b, loadRef('Siddur Edot HaMizrach, Weekday Shacharit, Alenu').slice(1, 5))
      s5.push({ id: 'aleinu', title: 'עלינו לשבח', blocks: b })
    }
    {
      const song = loadRef('Siddur Edot HaMizrach, Weekday Shacharit, Song of the Day')
      const dayConfigs = [
        { dow: 'dow_0', title: 'שיר של יום • ראשון', start: 2, end: 4 },
        { dow: 'dow_1', title: 'שיר של יום • שני', start: 4, end: 6 },
        { dow: 'dow_2', title: 'שיר של יום • שלישי', start: 6, end: 8 },
        { dow: 'dow_3', title: 'שיר של יום • רביעי', start: 8, end: 10 },
        { dow: 'dow_4', title: 'שיר של יום • חמישי', start: 10, end: 12 },
        { dow: 'dow_5', title: 'שיר של יום • שישי', start: 12, end: 14 }
      ]
      for (const dc of dayConfigs) {
        const b = []
        pushSegments(b, song.slice(dc.start, dc.end))
        s5.push({ id: `shir_${dc.dow}`, title: dc.title, cond: dc.dow, blocks: b })
      }
      {
        const b = []
        pushNote(b, 'בשבת אומרים מזמור שיר ליום השבת (תהילים צ״ב).')
        pushText(
          b,
          'מִזְמוֹר שִׁיר לְיוֹם הַשַּׁבָּת: טוֹב לְהֹדוֹת לַיְהֹוָה וּלְזַמֵּר לְשִׁמְךָ עֶלְיוֹן: לְהַגִּיד בַּבֹּקֶר חַסְדֶּךָ וֶאֱמוּנָתְךָ בַּלֵּילוֹת:',
          { alreadyClean: true }
        )
        s5.push({ id: 'shir_dow_6', title: 'שיר של יום • שבת', cond: 'dow_6', blocks: b })
      }
    }
    {
      const b = []
      pushSegments(b, loadRef('Siddur Edot HaMizrach, Rosh Hodesh, Barchi Nafshi').slice(1, 3))
      s5.push({ id: 'barchi_nafshi', title: 'ברכי נפשי (ר״ח)', cond: 'rosh_chodesh', blocks: b })
    }
    {
      const b = []
      pushText(b, loadRef('Siddur Edot HaMizrach, Weekday Shacharit, Alenu')[5])
      s5.push({ id: 'ledavid', title: 'לדוד יי אורי', cond: 'ledavid_elul', blocks: b })
    }
    prayers.shacharit_5 = makePrayer('shacharit_5', n, 'שחרית ה׳ • תחנון וסיום', 'shacharit', s5)
  }

  // --- mincha ---
  {
    const sm = []
    {
      const b = []
      const off = loadRef('Siddur Edot HaMizrach, Weekday Mincha, Offerings')
      pushSegments(b, off.slice(2, 14))
      sm.push({ id: 'korbanot_ashrei', title: 'קטורת ואשרי', blocks: b })
    }
    sm.push(...buildEdotAmidahSections('Siddur Edot HaMizrach, Weekday Mincha, Amida', 'mincha'))
    {
      const b = []
      pushSegments(b, loadRef('Siddur Edot HaMizrach, Weekday Mincha, Vidui').slice(1, 20), { cond: 'tachanun' })
      sm.push({ id: 'tachanun', title: 'וידוי ונפילת אפיים', cond: 'tachanun', blocks: b })
    }
    {
      const b = []
      pushSegments(b, loadRef('Siddur Edot HaMizrach, Weekday Mincha, Alenu').slice(1))
      sm.push({ id: 'aleinu', title: 'עלינו לשבח', blocks: b })
    }
    {
      const b = []
      pushText(b, loadRef('Siddur Edot HaMizrach, Weekday Shacharit, Alenu')[5])
      sm.push({ id: 'ledavid', title: 'לדוד יי אורי', cond: 'ledavid_elul', blocks: b })
    }
    prayers.mincha = makePrayer('mincha', n, 'תפילת מנחה', 'mincha', sm)
  }

  // --- arvit ---
  {
    const sa = []
    {
      const b = []
      const bar = loadRef('Siddur Edot HaMizrach, Weekday Arvit, Barchu')
      pushSegments(b, bar.slice(4))
      const sh = loadRef('Siddur Edot HaMizrach, Weekday Arvit, The Shema')
      pushSegments(b, sh.slice(1, 3))
      sa.push({ id: 'barchot_shema', title: 'והוא רחום, ברכו וברכות ק״ש', blocks: b })
    }
    {
      const b = []
      const sh = loadRef('Siddur Edot HaMizrach, Weekday Arvit, The Shema')
      pushSegments(b, sh.slice(3, 11))
      sa.push({ id: 'shema_hashkiveinu', title: 'שמע והשכיבנו', blocks: b })
    }
    sa.push(...buildEdotAmidahSections('Siddur Edot HaMizrach, Weekday Arvit, Amidah', 'maariv'))
    {
      const b = []
      const arAm = loadRef('Siddur Edot HaMizrach, Weekday Arvit, Amidah')
      pushSegments(b, arAm.slice(59, 67))
      sa.push({ id: 'vata_kadosh', title: 'ואתה קדוש (מוצ״ש)', cond: 'motzaei_shabbat', blocks: b })
    }
    {
      const b = []
      pushSegments(b, loadRef('Siddur Edot HaMizrach, Weekday Arvit, Alenu').slice(1, 5))
      sa.push({ id: 'aleinu', title: 'עלינו לשבח', blocks: b })
    }
    {
      const b = []
      pushText(b, loadRef('Siddur Edot HaMizrach, Weekday Shacharit, Alenu')[5])
      sa.push({ id: 'ledavid', title: 'לדוד יי אורי', cond: 'ledavid_elul', blocks: b })
    }
    {
      const b = []
      pushText(
        b,
        'הִנְנִי מוּכָן וּמְזֻמָּן לְקַיֵּם מִצְוַת עֲשֵׂה שֶׁל סְפִירַת הָעֹמֶר, כְּמוֹ שֶׁכָּתוּב בַּתּוֹרָה: וּסְפַרְתֶּם לָכֶם מִמָּחֳרַת הַשַּׁבָּת מִיּוֹם הֲבִיאֲכֶם אֶת עֹמֶר הַתְּנוּפָה, שֶׁבַע שַׁבָּתוֹת תְּמִימֹת תִּהְיֶינָה:',
        { alreadyClean: true }
      )
      pushText(
        b,
        'בָּרוּךְ אַתָּה יְהֹוָה אֱלֹהֵינוּ מֶלֶךְ הָעוֹלָם, אֲשֶׁר קִדְּשָׁנוּ בְּמִצְוֹתָיו וְצִוָּנוּ עַל סְפִירַת הָעֹמֶר:',
        { alreadyClean: true }
      )
      pushText(b, '{OMER_COUNT}', { highlight: true, label: 'הספירה להיום', alreadyClean: true })
      pushText(b, 'הָרַחֲמָן הוּא יַחֲזִיר עֲבוֹדַת בֵּית הַמִּקְדָּשׁ לִמְקוֹמָהּ בִּמְהֵרָה בְיָמֵינוּ אָמֵן:', {
        alreadyClean: true
      })
      sa.push({ id: 'sefirat_haomer', title: 'ספירת העומר', cond: 'sefirat_haomer', blocks: b })
    }
    prayers.arvit = makePrayer('arvit', n, 'תפילת ערבית', 'arvit', sa)
  }

  // --- hallel ---
  {
    const hl = loadRef('Siddur Edot HaMizrach, Rosh Hodesh, Hallel')
    const sh = []
    {
      const b = []
      pushText(b, cleanText(hl[4]), {
        cond: 'hallel_full',
        highlight: true,
        label: 'ברכת ההלל (הלל שלם)',
        alreadyClean: true
      })
      pushNote(b, 'מנהג עדות המזרח: בראש חודש ובחוה״מ פסח קוראים הלל בדילוג בלא ברכה.', {
        cond: '!hallel_full',
        highlight: true,
        label: 'חצי הלל'
      })
      sh.push({ id: 'beracha', title: 'ברכת ההלל', blocks: b })
    }
    {
      const b = []
      pushSegments(b, hl.slice(5, 7))
      sh.push({ id: 'p113_114', title: 'תהילים קי״ג–קי״ד', blocks: b })
    }
    {
      const b = []
      pushText(b, hl[8], { cond: 'hallel_full', highlight: true, label: 'נאמר בהלל שלם בלבד' })
      pushText(b, hl[9])
      pushText(b, hl[11], { cond: 'hallel_full', highlight: true, label: 'נאמר בהלל שלם בלבד' })
      pushText(b, hl[12])
      sh.push({ id: 'p115_116', title: 'תהילים קט״ו–קט״ז', blocks: b })
    }
    {
      const b = []
      pushSegments(b, hl.slice(13, 25))
      sh.push({ id: 'p117_118', title: 'תהילים קי״ז–קי״ח ויהללוך', blocks: b })
    }
    prayers.hallel = makePrayer('hallel', n, 'סדר הלל', 'festive', sh)
  }

  // --- musaf_rc ---
  {
    const mu = loadRef('Siddur Edot HaMizrach, Rosh Hodesh, Mussaf')
    const mr = []
    {
      const b = []
      pushSegments(b, mu.slice(1, 4))
      pushText(b, 'מוֹרִיד הַטָּל:', { cond: 'morid_hatal', highlight: true, label: 'קיץ', alreadyClean: true })
      pushText(b, 'מַשִּׁיב הָרוּחַ וּמוֹרִיד הַגָּשֶׁם:', {
        cond: 'mashiv_haruach',
        highlight: true,
        label: 'חורף',
        alreadyClean: true
      })
      pushSegments(b, mu.slice(5, 9))
      mr.push({ id: 'avot_kedusha', title: 'אבות, גבורות וכתר', blocks: b })
    }
    {
      const b = []
      pushSegments(b, mu.slice(9, 13))
      mr.push({ id: 'roshei_chadashim', title: 'ראשי חדשים', blocks: b })
    }
    {
      const b = []
      pushSegments(b, mu.slice(13, 17))
      pushSegments(b, mu.slice(34, 42))
      pushSegments(b, mu.slice(47, 48))
      mr.push({ id: 'avodah_shalom', title: 'רצה, מודים ושלום', blocks: b })
    }
    prayers.musaf_rc = makePrayer('musaf_rc', n, 'מוסף לראש חודש', 'festive', mr)
  }

  // --- birkat_hamazon ---
  {
    const bm = loadRef('Siddur Edot HaMizrach, Post Meal Blessing')
    const sb = []
    {
      const b = []
      pushNote(b, 'שיר שלפני ברכת המזון:')
      pushText(b, bm[2], { cond: 'weekday' })
      pushText(b, bm[3], { cond: 'weekday' })
      pushText(b, cleanText(seg('Siddur Ashkenaz, Berachot, Birkat HaMazon', 3)), { cond: 'festive', alreadyClean: true })
      pushNote(b, 'שלושה שאכלו כאחד חייבים בזימון:')
      pushNote(b, 'המזמן: הַב לָן וְנִבְרִיךְ לְמַלְכָּא עִלָּאָה קַדִּישָׁא. המסובים: שָׁמַיִם.')
      pushText(b, bm[10])
      pushText(b, bm[12])
      sb.push({ id: 'zimun', title: 'זימון', blocks: b })
    }
    {
      const b = []
      pushText(b, bm[15])
      sb.push({ id: 'hazan', title: 'הזן את הכל', blocks: b })
    }
    {
      const b = []
      pushText(b, bm[16])
      pushText(b, bm[18], { cond: 'chanukah|purim', highlight: true, label: 'על הניסים' })
      pushText(b, cleanText(bm[19]).replace(/^בחנוכה אומרים:?\s*/, ''), { cond: 'chanukah', highlight: true, label: 'לחנוכה', alreadyClean: true })
      pushText(b, cleanText(bm[20]).replace(/^בפורים אומרים:?\s*/, ''), { cond: 'purim', highlight: true, label: 'לפורים', alreadyClean: true })
      pushText(b, bm[21])
      sb.push({ id: 'nodeh', title: 'נודה לך (ברכת הארץ)', blocks: b })
    }
    {
      const b = []
      pushText(b, bm[22])
      pushText(b, bm[24], { cond: 'shabbat', highlight: true, label: 'לשבת' })
      pushText(
        b,
        'אֱלֹהֵינוּ וֵאלֹהֵי אֲבוֹתֵינוּ, יַעֲלֶה וְיָבֹא, וְיַגִּיעַ וְיֵרָאֶה, וְיֵרָצֶה וְיִשָּׁמַע, וְיִפָּקֵד וְיִזָּכֵר זִכְרוֹנֵנוּ וְזִכְרוֹן אֲבוֹתֵינוּ, זִכְרוֹן יְרוּשָׁלַיִם עִירָךְ, וְזִכְרוֹן מָשִׁיחַ בֶּן דָּוִד עַבְדָּךְ, וְזִכְרוֹן כָּל עַמְּךָ בֵּית יִשְׂרָאֵל לְפָנֶיךָ, לִפְלֵיטָה לְטוֹבָה, לְחֵן לְחֶסֶד וּלְרַחֲמִים, בְּיוֹם {DAY_PHRASE}, לְרַחֵם בּוֹ עָלֵינוּ וּלְהוֹשִׁיעֵנוּ. זָכְרֵנוּ יְהֹוָה אֱלֹהֵינוּ בּוֹ לְטוֹבָה, וּפָקְדֵנוּ בּוֹ לִבְרָכָה, וְהוֹשִׁיעֵנוּ בּוֹ לְחַיִּים טוֹבִים, בִּדְבַר יְשׁוּעָה וְרַחֲמִים חוּס וְחָנֵּנוּ, וַחֲמוֹל וְרַחֵם עָלֵינוּ, וְהוֹשִׁיעֵנוּ כִּי אֵלֶיךָ עֵינֵינוּ, כִּי אֵל מֶלֶךְ חַנּוּן וְרַחוּם אָתָּה:',
        { cond: 'yaale_veyavo', highlight: true, label: 'יעלה ויבוא', alreadyClean: true }
      )
      pushText(b, bm[34])
      sb.push({ id: 'boneh', title: 'בונה ירושלים', blocks: b })
    }
    {
      const b = []
      pushText(b, bm[41])
      sb.push({ id: 'hatov', title: 'הטוב והמטיב', blocks: b })
    }
    {
      const b = []
      pushSegments(b, bm.slice(42, 43))
      pushText(b, bm[44], { cond: 'shabbat', highlight: true, label: 'לשבת' })
      pushText(b, bm[46], { cond: 'rosh_chodesh', highlight: true, label: 'לראש חודש' })
      pushText(b, bm[48], { cond: 'rosh_hashanah', highlight: true, label: 'לראש השנה' })
      pushText(b, bm[50], { cond: 'sukkot', highlight: true, label: 'לסוכות' })
      pushText(b, bm[54], { cond: 'yom_tov|rosh_hashanah', highlight: true, label: 'ליום טוב' })
      pushText(b, bm[55])
      pushText(b, bm[57])
      pushText(
        b,
        '{MIGDOL} יְשׁוּעוֹת מַלְכּוֹ וְעֹשֶׂה חֶסֶד לִמְשִׁיחוֹ לְדָוִד וּלְזַרְעוֹ עַד עוֹלָם: עֹשֶׂה שָׁלוֹם בִּמְרוֹמָיו, הוּא בְרַחֲמָיו יַעֲשֶׂה שָׁלוֹם עָלֵינוּ וְעַל כָּל עַמּוֹ יִשְׂרָאֵל וְאִמְרוּ אָמֵן:',
        { alreadyClean: true }
      )
      sb.push({ id: 'harachaman', title: 'הרחמן וסיום', blocks: b })
    }
    prayers.birkat_hamazon = makePrayer('birkat_hamazon', n, 'ברכת המזון', 'berachot', sb)
  }

  // --- berachot (EXACT 4 sections) ---
  {
    const sbe = []
    {
      const b = []
      const al = loadRef('Siddur Edot HaMizrach, Al Hamihya')
      pushText(b, al[1])
      pushNote(b, 'למזונות: עַל הַמִּחְיָה וְעַל הַכַּלְכָּלָה')
      pushNote(b, 'ליין: וְעַל הַגֶּפֶן וְעַל פְּרִי הַגֶּפֶן')
      pushNote(b, 'לפירות ז׳ המינים: וְעַל הָעֵץ וְעַל פְּרִי הָעֵץ')
      pushText(b, al[5])
      pushText(b, al[6], { cond: 'shabbat', highlight: true, label: 'לשבת' })
      pushText(b, al[7], { cond: 'rosh_chodesh', highlight: true, label: 'לראש חודש' })
      pushText(
        b,
        'כִּי אַתָּה טוֹב וּמֵטִיב לַכֹּל, וְנוֹדֶה לְךָ עַל הָאָרֶץ וְעַל מִחְיָתָהּ וְעַל כַּלְכָּלָתָהּ (ליין: פְּרִי גַּפְנָהּ / לפירות: פֵּרוֹתֶיהָ). בָּרוּךְ אַתָּה יְהֹוָה עַל הָאָרֶץ וְעַל הַמִּחְיָה וְעַל הַכַּלְכָּלָה (וְעַל פְּרִי גַּפְנָהּ / וְעַל פֵּרוֹתֶיהָ):',
        { alreadyClean: true }
      )
      sbe.push({ id: 'meein_shalosh', title: 'מעין שלוש (על המחיה)', blocks: b })
    }
    {
      const b = []
      const enj = loadRef('Siddur Edot HaMizrach, Blessings on Enjoyments')
      pushNote(b, 'על פירות, ירקות, משקין ושאר מאכלים:')
      pushText(b, enj[12])
      sbe.push({ id: 'borei_nefashot', title: 'בורא נפשות', blocks: b })
    }
    {
      const b = []
      const mb = loadRef('Siddur Edot HaMizrach, Preparatory Prayers, Morning Blessings')
      pushText(b, mb[4])
      sbe.push({ id: 'asher_yatzar', title: 'אשר יצר', blocks: b })
    }
    {
      const b = []
      const td = loadRef('Siddur Edot HaMizrach, Assorted Blessings and Prayers, Traveler\'s Prayer')
      pushSegments(b, td.slice(1))
      sbe.push({ id: 'tefillat_haderech', title: 'תפילת הדרך', blocks: b })
    }
    prayers.berachot = makePrayer('berachot', n, 'ברכות ותפילות', 'berachot', sbe)
  }

  // --- shema_bedtime ---
  {
    const ss = []
    const ks = loadRef('Siddur Edot HaMizrach, Bedtime Shema')
    {
      const b = []
      pushText(b, ks[4])
      pushText(b, ks[6])
      ss.push({ id: 'hamapil', title: 'מחילה והמפיל', blocks: b })
    }
    {
      const b = []
      pushSegments(b, ks.slice(8, 14))
      ss.push({ id: 'shema', title: 'קריאת שמע', blocks: b })
    }
    {
      const b = []
      pushSegments(b, ks.slice(14, 18))
      pushSegments(b, ks.slice(28))
      ss.push({ id: 'shmirah', title: 'פסוקי שמירה', blocks: b })
    }
    prayers.shema_bedtime = makePrayer('shema_bedtime', n, 'ק״ש על המיטה', 'berachot', ss)
  }

  return prayers
}

// ---------------------------------------------------------------------------
// 4. DavidLibre TTF Cmap Validator + Output Writer
// ---------------------------------------------------------------------------

function readTtfCmap(ttfPath) {
  const buf = fs.readFileSync(ttfPath)
  const numTables = buf.readUInt16BE(4)
  let cmapOffset = -1
  for (let i = 0; i < numTables; i++) {
    const tag = buf.toString('ascii', 12 + i * 16, 16 + i * 16)
    if (tag === 'cmap') {
      cmapOffset = buf.readUInt32BE(20 + i * 16)
      break
    }
  }
  if (cmapOffset < 0) throw new Error('cmap table not found in TTF')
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

function main() {
  const cmap = readTtfCmap(TTF_PATH)
  const missingGlyphs = new Map()

  const builders = {
    ashkenaz: buildAshkenaz(),
    sfard: buildSefard(),
    edot_hamizrach: buildEdot()
  }

  let totalFiles = 0
  let totalBytes = 0
  let maxBlockLen = 0
  let maxBlockWhere = ''

  fs.mkdirSync(OUT_DIR, { recursive: true })

  for (const [nusach, map] of Object.entries(builders)) {
    const prefix = NUSACH_PREFIX[nusach] || nusach

    for (const [id, prayer] of Object.entries(map)) {
      if (!prayer.sections || prayer.sections.length === 0) {
        throw new Error(`Empty sections in ${nusach}/${id}`)
      }
      for (const sec of prayer.sections) {
        if (!sec.blocks || sec.blocks.length === 0) {
          throw new Error(`Empty blocks in ${nusach}/${id} section ${sec.id}`)
        }
        for (const blk of sec.blocks) {
          if (!blk.text) throw new Error(`Empty block text in ${nusach}/${id} section ${sec.id}`)
          if (blk.text.length > 640) {
            throw new Error(`Block too long (${blk.text.length} > 640) in ${nusach}/${id}/${sec.id}`)
          }
          if (/<[^>]+>/.test(blk.text)) {
            throw new Error(`Stray HTML tag in ${nusach}/${id}/${sec.id}: ${blk.text.slice(0, 60)}`)
          }
          if (blk.text.length > maxBlockLen) {
            maxBlockLen = blk.text.length
            maxBlockWhere = `${nusach}/${id}/${sec.id}`
          }
          for (const ch of blk.text) {
            const cp = ch.codePointAt(0)
            if (cp === 0x0a || cp === 0x0d || cp === 0x20) continue
            if (!cmap.has(cp)) {
              missingGlyphs.set(cp, (missingGlyphs.get(cp) || 0) + 1)
            }
          }
        }
      }

      const outPath = path.join(OUT_DIR, `${prefix}_${id}.json`)
      const jsonStr = JSON.stringify(prayer)
      fs.writeFileSync(outPath, jsonStr, 'utf8')
      totalFiles += 1
      totalBytes += Buffer.byteLength(jsonStr, 'utf8')
    }
  }

  if (missingGlyphs.size > 0) {
    console.error('ERROR: Characters missing from DavidLibre-Regular.ttf:')
    for (const [cp, cnt] of missingGlyphs.entries()) {
      console.error(`  U+${cp.toString(16).toUpperCase().padStart(4, '0')} x${cnt}`)
    }
    process.exit(1)
  }

  console.log(`Generated ${totalFiles} prayer JSON files (${(totalBytes / 1024).toFixed(1)} KB total).`)
  console.log(`Max block length: ${maxBlockLen} UTF-16 chars (${maxBlockWhere})`)
  console.log('DavidLibre-Regular.ttf glyph coverage: 100% PASS (0 missing glyphs).')
}

main()
