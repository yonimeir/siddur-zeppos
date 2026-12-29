// Pure synchronous ES6 prayer assembler for unified one-pager views
// Zero @zos/* imports so Node tests can validate assembly directly.

export function isShacharitPrayerId(id) {
  return id === 'shacharit' || (typeof id === 'string' && id.indexOf('shacharit_') === 0)
}

export function normalizePrayerId(id) {
  if (isShacharitPrayerId(id)) return 'shacharit'
  return id || 'birkat_hamazon'
}

export function getUnifiedPartIds(prayerId, ctx) {
  const norm = normalizePrayerId(prayerId)
  if (norm !== 'shacharit') {
    return [norm]
  }
  const ids = ['shacharit_1', 'shacharit_2', 'shacharit_3', 'shacharit_4']
  if (ctx && ctx.hallel_any) ids.push('hallel')
  ids.push('shacharit_5')
  if (ctx && ctx.musaf_rc) ids.push('musaf_rc')
  return ids
}

function cloneSection(sec, overrides) {
  const out = {}
  const keys = Object.keys(sec || {})
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i]
    out[k] = sec[k]
  }
  if (overrides) {
    const oKeys = Object.keys(overrides)
    for (let j = 0; j < oKeys.length; j++) {
      const ok = oKeys[j]
      out[ok] = overrides[ok]
    }
  }
  return out
}

export function attachSectionExtras(sections, amidahExtras, targetSectionIds) {
  if (!Array.isArray(sections)) return []
  const hasExtras = Array.isArray(amidahExtras) && amidahExtras.length > 0
  const targets =
    Array.isArray(targetSectionIds) && targetSectionIds.length > 0
      ? targetSectionIds
      : ['avot_gevurot', 'avot_kedusha']
  let attached = false
  const out = []
  for (let i = 0; i < sections.length; i++) {
    const sec = sections[i]
    if (hasExtras && !attached && targets.indexOf(sec.id) !== -1) {
      attached = true
      out.push(cloneSection(sec, { amidahExtras }))
    } else {
      out.push(cloneSection(sec, null))
    }
  }
  return out
}

export function assembleUnifiedPrayer(prayerId, partsById, ctx, nusach) {
  const norm = normalizePrayerId(prayerId)
  const map = partsById || {}
  const safeNusach = nusach || 'ashkenaz'

  if (norm !== 'shacharit') {
    const p = map[norm]
    if (!p || !Array.isArray(p.sections) || p.sections.length === 0) return null
    const secs = attachSectionExtras(p.sections, p.amidahExtras, [
      'avot_gevurot',
      'avot_kedusha'
    ])
    return {
      id: norm,
      nusach: p.nusach || safeNusach,
      title: p.title || '',
      group: p.group || '',
      sections: secs
    }
  }

  const required = ['shacharit_1', 'shacharit_2', 'shacharit_3', 'shacharit_4', 'shacharit_5']
  for (let r = 0; r < required.length; r++) {
    const rp = map[required[r]]
    if (!rp || !Array.isArray(rp.sections) || rp.sections.length === 0) {
      return null
    }
  }

  const allSections = []

  // 1..3: Birkot HaShachar, Pesukei DeZimra, Shema & Blessings
  const firstChapters = ['shacharit_1', 'shacharit_2', 'shacharit_3']
  for (let c = 0; c < firstChapters.length; c++) {
    const cid = firstChapters[c]
    const part = map[cid]
    for (let i = 0; i < part.sections.length; i++) {
      allSections.push(cloneSection(part.sections[i], { sourceChapter: cid }))
    }
  }

  // 4: Shacharit Amidah (attach amidahExtras directly to avot_gevurot)
  const s4 = map.shacharit_4
  const s4Secs = attachSectionExtras(s4.sections, s4.amidahExtras, [
    'avot_gevurot',
    'avot_kedusha'
  ])
  for (let i = 0; i < s4Secs.length; i++) {
    s4Secs[i].sourceChapter = 'shacharit_4'
    allSections.push(s4Secs[i])
  }

  // 5: Hallel (immediately after Shacharit Amidah when active)
  if (ctx && ctx.hallel_any && map.hallel && Array.isArray(map.hallel.sections)) {
    const hSecs = map.hallel.sections
    for (let i = 0; i < hSecs.length; i++) {
      allSections.push(
        cloneSection(hSecs[i], {
          id: 'hallel__' + hSecs[i].id,
          sourceChapter: 'hallel'
        })
      )
    }
  }

  // 6: shacharit_5 pre-Musaf (up to and including ashrei_uva)
  const s5Secs = map.shacharit_5.sections
  let splitIdx = -1
  for (let i = 0; i < s5Secs.length; i++) {
    if (s5Secs[i].id === 'ashrei_uva') {
      splitIdx = i
      break
    }
  }
  const preEnd = splitIdx >= 0 ? splitIdx + 1 : s5Secs.length
  for (let i = 0; i < preEnd; i++) {
    allSections.push(cloneSection(s5Secs[i], { sourceChapter: 'shacharit_5' }))
  }

  // 7: Musaf Rosh Chodesh (immediately after ashrei_uva when active)
  if (ctx && ctx.musaf_rc && map.musaf_rc && Array.isArray(map.musaf_rc.sections)) {
    const mRaw = map.musaf_rc.sections
    const mPrefixed = []
    for (let i = 0; i < mRaw.length; i++) {
      mPrefixed.push(
        cloneSection(mRaw[i], {
          id: 'musaf__' + mRaw[i].id,
          sourceChapter: 'musaf_rc'
        })
      )
    }
    const mWithExtras = attachSectionExtras(mPrefixed, map.musaf_rc.amidahExtras, [
      'musaf__avot_kedusha',
      'musaf__avot_gevurot'
    ])
    for (let i = 0; i < mWithExtras.length; i++) {
      allSections.push(mWithExtras[i])
    }
  }

  // 8: shacharit_5 post-Musaf (aleinu/shir_dow/barchi_nafshi/ledavid/ein_keloheinu_ketoret/adon_olam)
  // Note: Edot HaMizrach JSON already places aleinu last after ein_keloheinu_ketoret.
  for (let i = preEnd; i < s5Secs.length; i++) {
    allSections.push(cloneSection(s5Secs[i], { sourceChapter: 'shacharit_5' }))
  }

  return {
    id: 'shacharit',
    nusach: map.shacharit_1.nusach || safeNusach,
    title: 'שחרית',
    group: 'shacharit',
    sections: allSections
  }
}
