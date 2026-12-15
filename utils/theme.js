// Pure synchronous ES6 theme palette helper for Zepp OS Siddur

export const APP_VERSION = '1.1.0'
export const THEME_LIST = ['dark', 'light']

const DARK_THEME = {
  mode: 'dark',
  isLight: false,
  bg: 0x000000,
  text: 0xffffff,
  muted: 0x999999,
  divider: 0x333333,
  subtleDivider: 0x222222,
  accent: 0xffc857,
  accentBtn: 0xd49b2a,
  accentPress: 0xa6781e,
  accentBtnText: 0x000000,
  btn: 0x222222,
  btnPress: 0x383838,
  btnText: 0xffffff,
  subtleBtn: 0x171717,
  subtlePress: 0x2c2c2c,
  cardBg: 0x161208,
  cardPress: 0x2b2310
}

const LIGHT_THEME = {
  mode: 'light',
  isLight: true,
  bg: 0xf7f4ec,
  text: 0x141414,
  muted: 0x5c574d,
  divider: 0xd6cfc0,
  subtleDivider: 0xdfd8c8,
  accent: 0x8c5600,
  accentBtn: 0x9e6200,
  accentPress: 0x7a4b00,
  accentBtnText: 0xffffff,
  btn: 0xe7e1d3,
  btnPress: 0xd3cab8,
  btnText: 0x141414,
  subtleBtn: 0xeee8da,
  subtlePress: 0xddd5c3,
  cardBg: 0xefe7d5,
  cardPress: 0xdfd4bb
}

export function getTheme(themeMode) {
  return themeMode === 'light' ? LIGHT_THEME : DARK_THEME
}
