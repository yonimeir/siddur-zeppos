// Pure synchronous ES6 font registry and advance-width metrics for Amazfit Balance 2

export const FONT_LIST = ['david', 'frank', 'heebo', 'assistant', 'rubik', 'system']

export const FONT_CONFIGS = {
  david: {
    id: 'david',
    label: 'דוד (David)',
    file: 'fonts/DavidLibre-Regular.ttf',
    metrics: { sp: 0.205, narrow: 0.358, mid: 0.498, wide: 0.637 }
  },
  frank: {
    id: 'frank',
    label: 'פרנק ריהל',
    file: 'fonts/FrankRuhlLibre-Regular.ttf',
    metrics: { sp: 0.239, narrow: 0.284, mid: 0.475, wide: 0.540 }
  },
  heebo: {
    id: 'heebo',
    label: 'היבו (Heebo)',
    file: 'fonts/Heebo-Regular.ttf',
    metrics: { sp: 0.248, narrow: 0.331, mid: 0.542, wide: 0.640 }
  },
  assistant: {
    id: 'assistant',
    label: 'אסיסטנט',
    file: 'fonts/Assistant-Regular.ttf',
    metrics: { sp: 0.200, narrow: 0.295, mid: 0.508, wide: 0.576 }
  },
  rubik: {
    id: 'rubik',
    label: 'רוביק (Rubik)',
    file: 'fonts/Rubik-Regular.ttf',
    metrics: { sp: 0.245, narrow: 0.329, mid: 0.549, wide: 0.633 }
  },
  system: {
    id: 'system',
    label: 'מערכת',
    file: null,
    metrics: null
  }
}

export function getFontConfig(fontId) {
  if (fontId && FONT_CONFIGS[fontId]) {
    return FONT_CONFIGS[fontId]
  }
  return FONT_CONFIGS.david
}

export function getFontAssetPath(fontId) {
  const cfg = getFontConfig(fontId)
  return cfg.file || undefined
}

export function getFontLabel(fontId) {
  return getFontConfig(fontId).label
}
