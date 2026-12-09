import { execSync } from 'node:child_process'
import { writeFileSync, mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(__dirname, '..')
const OUT_FILE = resolve(ROOT, 'data/birkat-hamazon.js')

const SEFARIA_URL =
  'https://www.sefaria.org/api/v3/texts/Siddur_Ashkenaz,_Berachot,_Birkat_HaMazon?version=hebrew'

function decodeEntities(str) {
  return str
    .replace(/&nbsp;/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#39;/g, "'")
}

function cleanText(raw) {
  if (!raw) return ''
  let s = String(raw)
  s = s.replace(/<br\s*\/?>/gi, '\n')
  s = s.replace(/<[^>]+>/g, '')
  s = decodeEntities(s)
  // Strip Hebrew cantillation marks (U+0591-U+05AF) and Meteg (U+05BD)
  s = s.replace(/[\u0591-\u05AF\u05BD]/g, '')
  // Normalize Holam Haser for Vav (U+05BA) -> standard Holam (U+05B9)
  s = s.replace(/\u05BA/g, '\u05B9')
  // Replace Maqaf (U+05BE) with space so compound words wrap cleanly on a 392px watch screen
  s = s.replace(/\u05BE/g, ' ')
  // Normalize special Unicode spaces
  s = s.replace(/[\u00A0\u2000-\u200B\u202F\u205F\u3000]/g, ' ')
  // Collapse whitespace
  s = s.replace(/[ \t]+/g, ' ')
  s = s.replace(/ *\n */g, '\n')
  return s.trim()
}

function splitBeforeUnpointed(str, unpointedMarker) {
  let plain = ''
  const indexMap = []
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i)
    if (code >= 0x0591 && code <= 0x05c7) continue
    plain += str[i]
    indexMap.push(i)
  }
  const matchIdx = plain.indexOf(unpointedMarker)
  if (matchIdx <= 0) {
    throw new Error(`Could not find marker "${unpointedMarker}" in "${plain.slice(0, 80)}..."`)
  }
  const origIdx = indexMap[matchIdx]
  return [str.slice(0, origIdx).trim(), str.slice(origIdx).trim()]
}

function main() {
  console.log('Fetching Birkat HaMazon (Nusach Ashkenaz) from Sefaria...')
  const jsonRaw = execSync(`curl -sfL "${SEFARIA_URL}"`, {
    encoding: 'utf8',
    maxBuffer: 5 * 1024 * 1024
  })
  const payload = JSON.parse(jsonRaw)
  const versions = payload.versions || []
  const version =
    versions.find((v) => (v.versionTitle || '').includes('Metsudah')) || versions[0]

  if (!version || !Array.isArray(version.text) || version.text.length < 76) {
    throw new Error('Unexpected Sefaria payload structure or missing text items')
  }

  const t = version.text
  const c = (idx) => cleanText(t[idx])

  // Split long passages cleanly at natural sentence boundaries (matching unpointed letters)
  const [naharot1, naharot2] = splitBeforeUnpointed(c(1), 'אם אשכחך')
  const [nodeh1, nodeh2] = splitBeforeUnpointed(c(23), 'ועל בריתך')
  const [alHanisimChanukah1, alHanisimChanukah2] = splitBeforeUnpointed(
    c(27),
    'ואתה ברחמיך'
  )
  const [rachem1, rachem2] = splitBeforeUnpointed(c(32), 'אלהינו אבינו רעינו'.replace('רעינו', 'רענו'))
  const [retzeh1, retzeh2] = splitBeforeUnpointed(c(34), 'וברצונך הניח')
  const [hatov1, hatov2] = splitBeforeUnpointed(c(48), 'שבכל יום ויום')
  const [yiru1, yiru2] = splitBeforeUnpointed(c(75), 'פותח את ידך')

  // Replace static Magdil/Migdol rubric inside item 74 with runtime {MIGDOL} token
  let item74Raw = String(t[74] || '')
  item74Raw = item74Raw.replace(
    /מַגְדִּיל יְשׁוּעוֹת מַלְכּוֹ\s*\([^)]+\)/,
    '{MIGDOL} יְשׁוּעוֹת מַלְכּוֹ'
  )
  const item74Clean = cleanText(item74Raw)
  if (!item74Clean.includes('{MIGDOL}')) {
    throw new Error('Failed to insert {MIGDOL} token into closing Harachaman')
  }
  const [closing1, closing2] = splitBeforeUnpointed(item74Clean, 'עשה שלום')

  const fixZimunParens = (s) =>
    s
      .replace(/\(בעשרה אֱלֹהֵינוּ\)/g, '(בַּעֲשָׂרָה: אֱלֹהֵינוּ)')
      .replace(/\(בעשרה או יותר אֱלֹהֵינוּ\)/g, '(בַּעֲשָׂרָה: אֱלֹהֵינוּ)')

  const dataset = {
    meta: {
      title: 'ברכת המזון',
      nusach: 'אשכנז',
      source: 'Sefaria - ' + (version.versionTitle || 'The Metsudah siddur, 1981'),
      license: version.license || 'CC-BY'
    },
    sections: [
      {
        id: 'zimun',
        title: 'זימון',
        blocks: [
          { type: 'note', text: 'בחול קודם ברכת המזון אומרים:', cond: 'weekday' },
          { type: 'text', text: naharot1, cond: 'weekday' },
          { type: 'text', text: naharot2, cond: 'weekday' },
          { type: 'note', text: 'בשבת ויו״ט קודם ברכת המזון אומרים:', cond: 'festive' },
          { type: 'text', text: c(3), cond: 'festive' },
          { type: 'note', text: 'שלושה שאכלו כאחד חייבים בזימון:' },
          { type: 'note', text: 'המזמן אומר:' },
          { type: 'text', text: c(6) },
          { type: 'note', text: 'המסובים עונים (וחוזר המזמן):' },
          { type: 'text', text: c(8) },
          { type: 'note', text: 'המזמן ממשיך:' },
          { type: 'text', text: fixZimunParens(c(12)) },
          { type: 'note', text: 'המסובים עונים (וחוזר המזמן):' },
          { type: 'text', text: fixZimunParens(c(14)) },
          { type: 'note', text: 'מי שלא אכל עונה:' },
          { type: 'text', text: fixZimunParens(c(16)) },
          { type: 'note', text: 'ויש מוסיפים:' },
          { type: 'text', text: c(19).replace(/^ויש המוסיפים:\s*/, '') }
        ]
      },
      {
        id: 'hazan',
        title: 'ברכה א׳ • הזן',
        blocks: [{ type: 'text', text: c(21) }]
      },
      {
        id: 'haaretz',
        title: 'ברכה ב׳ • על הארץ',
        blocks: [
          { type: 'text', text: nodeh1 },
          { type: 'text', text: nodeh2 },
          {
            type: 'text',
            cond: 'chanukah',
            highlight: true,
            label: 'בחנוכה — על הנסים',
            text: c(25) + '\n' + alHanisimChanukah1
          },
          {
            type: 'text',
            cond: 'chanukah',
            highlight: true,
            text: alHanisimChanukah2
          },
          {
            type: 'text',
            cond: 'purim',
            highlight: true,
            label: 'בפורים — על הנסים',
            text: c(25) + '\n' + c(29)
          },
          { type: 'text', text: c(30) }
        ]
      },
      {
        id: 'boneh',
        title: 'ברכה ג׳ • בונה ירושלים',
        blocks: [
          { type: 'text', text: rachem1 },
          { type: 'text', text: rachem2 },
          {
            type: 'text',
            cond: 'shabbat',
            highlight: true,
            label: 'בשבת — רצה',
            text: retzeh1
          },
          {
            type: 'text',
            cond: 'shabbat',
            highlight: true,
            text: retzeh2
          },
          {
            type: 'text',
            cond: 'yaale_veyavo',
            highlight: true,
            label: 'יעלה ויבוא',
            text: c(36) + ' {DAY_PHRASE}'
          },
          {
            type: 'text',
            cond: 'yaale_veyavo',
            highlight: true,
            text: c(44)
          },
          { type: 'text', text: c(46) }
        ]
      },
      {
        id: 'hatov',
        title: 'ברכה ד׳ • הטוב והמטיב',
        blocks: [
          { type: 'text', text: hatov1 },
          { type: 'text', text: hatov2 }
        ]
      },
      {
        id: 'harachaman',
        title: 'הרחמן וסיום',
        blocks: [
          { type: 'text', text: [c(49), c(50), c(51), c(52)].join('\n') },
          { type: 'text', text: [c(53), c(54), c(55)].join('\n') },
          { type: 'note', text: 'על שלחן עצמו אומר:' },
          { type: 'text', text: c(59) },
          { type: 'note', text: 'על שלחן אחרים אומר:' },
          { type: 'text', text: c(57) },
          { type: 'text', text: [c(60), c(63)].join('\n') },
          {
            type: 'text',
            cond: 'shabbat',
            highlight: true,
            label: 'בשבת',
            text: c(65)
          },
          {
            type: 'text',
            cond: 'rosh_chodesh',
            highlight: true,
            label: 'בראש חודש',
            text: c(67)
          },
          {
            type: 'text',
            cond: 'yom_tov',
            highlight: true,
            label: 'ביום טוב',
            text: c(69)
          },
          {
            type: 'text',
            cond: 'rosh_hashanah',
            highlight: true,
            label: 'בראש השנה',
            text: c(71)
          },
          {
            type: 'text',
            cond: 'sukkot',
            highlight: true,
            label: 'בסוכות',
            text: c(73)
          },
          { type: 'text', text: closing1 },
          { type: 'text', text: closing2 },
          { type: 'text', text: yiru1 },
          { type: 'text', text: yiru2 }
        ]
      }
    ]
  }

  for (const sec of dataset.sections) {
    for (const blk of sec.blocks) {
      if (!blk.text || typeof blk.text !== 'string' || !blk.text.trim()) {
        throw new Error(`Empty block text in section ${sec.id}`)
      }
    }
  }

  const serialized = JSON.stringify(dataset, null, 2)
  if (/<[^>]+>/.test(serialized)) {
    throw new Error('Generated dataset still contains HTML tags!')
  }
  if (/[\u0591-\u05AF\u05BD\u05BA\u05BE]/.test(serialized)) {
    throw new Error('Generated dataset still contains forbidden cantillation/meteg/maqaf chars!')
  }

  mkdirSync(dirname(OUT_FILE), { recursive: true })
  const jsOut =
    '// Auto-generated by scripts/fetch-birkat-hamazon.mjs\n' +
    '// Source: ' +
    dataset.meta.source +
    ' (' +
    dataset.meta.license +
    ')\n' +
    'export const BIRKAT_HAMAZON = ' +
    serialized +
    '\n'

  writeFileSync(OUT_FILE, jsOut, 'utf8')
  const bytes = Buffer.byteLength(jsOut, 'utf8')
  console.log(
    `Generated ${OUT_FILE} (${bytes} bytes, ${dataset.sections.length} sections)`
  )
}

main()
