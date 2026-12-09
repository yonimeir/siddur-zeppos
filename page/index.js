import { createWidget, widget, align, text_style } from '@zos/ui'
import { Time } from '@zos/sensor'
import { setScrollMode, SCROLL_MODE_FREE } from '@zos/page'
import { push } from '@zos/router'
import { px } from '@zos/utils'
import { getSiddurContext } from '../utils/hebrew-calendar'
import {
  getCityCoords,
  getTzOffsetHours,
  computeZmanim,
  getSmartPrayerRecommendation
} from '../utils/zmanim'
import { NUSACH_LABELS } from '../utils/prayer-loader'
import { getFontAssetPath } from '../utils/fonts'
import { reverseHebrewVisual } from '../utils/text-format'
import { loadSettings } from '../utils/settings'

const COLOR_BG = 0x000000
const COLOR_TEXT = 0xffffff
const COLOR_MUTED = 0x999999
const COLOR_GOLD = 0xffc857
const COLOR_GOLD_BTN = 0xd49b2a
const COLOR_GOLD_PRESS = 0xa6781e
const COLOR_BTN = 0x222222
const COLOR_BTN_PRESS = 0x383838

function readWatchDateTime() {
  try {
    const t = new Time()
    const rawDay = t.getDay() // Zepp OS Time: 1=Mon..6=Sat, 7=Sun
    const hours = t.getHours()
    const minutes = t.getMinutes()
    return {
      year: t.getFullYear(),
      month: t.getMonth(),
      day: t.getDate(),
      dayOfWeek: rawDay === 7 ? 0 : rawDay,
      hours,
      minutes,
      seconds: t.getSeconds(),
      utcMs: t.getTime(),
      nowMinutes: hours * 60 + minutes
    }
  } catch (e) {
    return {
      year: 2026,
      month: 12,
      day: 9,
      dayOfWeek: 3,
      hours: 9,
      minutes: 0,
      seconds: 0,
      utcMs: 0,
      nowMinutes: 540
    }
  }
}

function uiLabel(str, settings, maxChars) {
  if (settings && settings.rtlMode === 'visual') {
    return reverseHebrewVisual(str, maxChars || 24)
  }
  return str
}

function makeButton(opts, fontProp) {
  if (fontProp) opts.font = fontProp
  return createWidget(widget.BUTTON, opts)
}

Page({
  build() {
    const settings = loadSettings()
    const clock = readWatchDateTime()
    const city = getCityCoords(settings)
    const tzOffset = getTzOffsetHours(clock, clock)
    const zmanim = computeZmanim(clock, city.lat, city.lon, tzOffset)
    const rec = getSmartPrayerRecommendation(clock.nowMinutes, zmanim)
    const ctx = getSiddurContext(clock, settings.override, {
      afterShkiah: rec.isAfterShkiah
    })
    const fontProp = getFontAssetPath(settings.font)

    setScrollMode({ mode: SCROLL_MODE_FREE })
    createWidget(widget.PAGE_SCROLLBAR, {})

    // Hebrew date header (narrower width for top bezel of 480x480 screen)
    const dateProps = {
      x: px(76),
      y: px(40),
      w: px(328),
      h: px(32),
      color: COLOR_MUTED,
      text_size: px(23),
      align_h: align.CENTER_H,
      align_v: align.CENTER_V,
      text_style: text_style.ELLIPSIS,
      text: uiLabel(ctx.displayDateStr, settings, 26)
    }
    if (fontProp) dateProps.font = fontProp
    createWidget(widget.TEXT, dateProps)

    // Gold status line: active halachic badge or next Zman
    let statusStr = NUSACH_LABELS[settings.nusach] || 'אשכנז'
    if (ctx.badges.length > 0) {
      statusStr = ctx.badges[0]
    } else if (rec.nextZman) {
      const cleanName = rec.nextZman.label.replace(/ \(.*\)$/, '')
      statusStr = `${cleanName} ${rec.nextZman.timeStr}`
    }
    const statusProps = {
      x: px(64),
      y: px(74),
      w: px(352),
      h: px(30),
      color: COLOR_GOLD,
      text_size: px(22),
      align_h: align.CENTER_H,
      align_v: align.CENTER_V,
      text_style: text_style.ELLIPSIS,
      text: uiLabel(statusStr, settings, 28)
    }
    if (fontProp) statusProps.font = fontProp
    createWidget(widget.TEXT, statusProps)

    let cursorY = 114

    // Primary Hero Button: Time-of-day recommended prayer
    makeButton(
      {
        x: px(56),
        y: px(cursorY),
        w: px(368),
        h: px(82),
        radius: px(41),
        normal_color: COLOR_GOLD_BTN,
        press_color: COLOR_GOLD_PRESS,
        color: 0x000000,
        text_size: px(34),
        text: uiLabel(rec.heroTitle, settings, 16),
        click_func: () => {
          push({
            url: 'page/reader',
            params: JSON.stringify({ prayer: rec.heroPrayerId })
          })
        }
      },
      fontProp
    )
    cursorY += 94

    // Auto-resume bookmark pill if saved today and scrolled down
    const dateKey = `${clock.year}-${clock.month}-${clock.day}`
    const bm = settings.bookmark
    if (bm && bm.prayerId && bm.dateKey === dateKey && bm.scrollY >= 80) {
      createWidget(widget.FILL_RECT, {
        x: px(54),
        y: px(cursorY - 2),
        w: px(372),
        h: px(68),
        radius: px(34),
        color: COLOR_GOLD_BTN
      })
      const bmLabel = bm.sectionTitle
        ? `המשך: ${bm.title} • ${bm.sectionTitle}`
        : `המשך: ${bm.title}`
      makeButton(
        {
          x: px(56),
          y: px(cursorY),
          w: px(368),
          h: px(64),
          radius: px(32),
          normal_color: 0x161208,
          press_color: 0x2b2310,
          color: COLOR_GOLD,
          text_size: px(22),
          text: uiLabel(bmLabel, settings, 28),
          click_func: () => {
            push({
              url: 'page/reader',
              params: JSON.stringify({
                prayer: bm.prayerId,
                scrollY: bm.scrollY
              })
            })
          }
        },
        fontProp
      )
      cursorY += 76
    }

    // Special-day banner(s) when Hallel or Musaf Rosh Chodesh is active today
    if (ctx.hallel_any && ctx.musaf_rc) {
      const hallelLabel = ctx.hallel_full ? '• הלל שלם' : '• חצי הלל'
      makeButton(
        {
          x: px(246),
          y: px(cursorY),
          w: px(178),
          h: px(64),
          radius: px(32),
          normal_color: COLOR_BTN,
          press_color: COLOR_BTN_PRESS,
          color: COLOR_GOLD,
          text_size: px(24),
          text: uiLabel(hallelLabel, settings, 14),
          click_func: () => {
            push({
              url: 'page/reader',
              params: JSON.stringify({ prayer: 'hallel' })
            })
          }
        },
        fontProp
      )
      makeButton(
        {
          x: px(56),
          y: px(cursorY),
          w: px(178),
          h: px(64),
          radius: px(32),
          normal_color: COLOR_BTN,
          press_color: COLOR_BTN_PRESS,
          color: COLOR_GOLD,
          text_size: px(24),
          text: uiLabel('• מוסף ר״ח', settings, 14),
          click_func: () => {
            push({
              url: 'page/reader',
              params: JSON.stringify({ prayer: 'musaf_rc' })
            })
          }
        },
        fontProp
      )
      cursorY += 76
    } else if (ctx.hallel_any || ctx.musaf_rc) {
      const spId = ctx.hallel_any ? 'hallel' : 'musaf_rc'
      const spLabel = ctx.hallel_any
        ? ctx.hallel_full
          ? '• הלל שלם היום'
          : '• חצי הלל היום'
        : '• מוסף לראש חודש'
      makeButton(
        {
          x: px(56),
          y: px(cursorY),
          w: px(368),
          h: px(64),
          radius: px(32),
          normal_color: COLOR_BTN,
          press_color: COLOR_BTN_PRESS,
          color: COLOR_GOLD,
          text_size: px(26),
          text: uiLabel(spLabel, settings, 22),
          click_func: () => {
            push({
              url: 'page/reader',
              params: JSON.stringify({ prayer: spId })
            })
          }
        },
        fontProp
      )
      cursorY += 76
    }

    // Secondary daily prayers (side by side)
    const pRight = rec.secondaryPrayers[0]
    const pLeft = rec.secondaryPrayers[1]
    makeButton(
      {
        x: px(246),
        y: px(cursorY),
        w: px(178),
        h: px(68),
        radius: px(34),
        normal_color: COLOR_BTN,
        press_color: COLOR_BTN_PRESS,
        color: COLOR_TEXT,
        text_size: px(27),
        text: uiLabel(pRight.title, settings, 14),
        click_func: () => {
          push({
            url: 'page/reader',
            params: JSON.stringify({ prayer: pRight.id })
          })
        }
      },
      fontProp
    )
    makeButton(
      {
        x: px(56),
        y: px(cursorY),
        w: px(178),
        h: px(68),
        radius: px(34),
        normal_color: COLOR_BTN,
        press_color: COLOR_BTN_PRESS,
        color: COLOR_TEXT,
        text_size: px(27),
        text: uiLabel(pLeft.title, settings, 14),
        click_func: () => {
          push({
            url: 'page/reader',
            params: JSON.stringify({ prayer: pLeft.id })
          })
        }
      },
      fontProp
    )
    cursorY += 80

    // Row 2: Birkat HaMazon | Blessings & Prayers
    makeButton(
      {
        x: px(246),
        y: px(cursorY),
        w: px(178),
        h: px(66),
        radius: px(33),
        normal_color: COLOR_BTN,
        press_color: COLOR_BTN_PRESS,
        color: COLOR_TEXT,
        text_size: px(24),
        text: uiLabel('ברכת המזון', settings, 14),
        click_func: () => {
          push({
            url: 'page/reader',
            params: JSON.stringify({ prayer: 'birkat_hamazon', section: 1 })
          })
        }
      },
      fontProp
    )
    makeButton(
      {
        x: px(56),
        y: px(cursorY),
        w: px(178),
        h: px(66),
        radius: px(33),
        normal_color: COLOR_BTN,
        press_color: COLOR_BTN_PRESS,
        color: COLOR_TEXT,
        text_size: px(24),
        text: uiLabel('ברכות ותפילות', settings, 16),
        click_func: () => {
          push({ url: 'page/prayers' })
        }
      },
      fontProp
    )
    cursorY += 78

    // Row 3: Zmanim | Hallel & Musaf / Chapters
    makeButton(
      {
        x: px(246),
        y: px(cursorY),
        w: px(178),
        h: px(66),
        radius: px(33),
        normal_color: COLOR_BTN,
        press_color: COLOR_BTN_PRESS,
        color: COLOR_TEXT,
        text_size: px(24),
        text: uiLabel('זמני היום', settings, 14),
        click_func: () => {
          push({ url: 'page/zmanim' })
        }
      },
      fontProp
    )
    makeButton(
      {
        x: px(56),
        y: px(cursorY),
        w: px(178),
        h: px(66),
        radius: px(33),
        normal_color: COLOR_BTN,
        press_color: COLOR_BTN_PRESS,
        color: COLOR_TEXT,
        text_size: px(24),
        text: uiLabel('הלל ומוסף', settings, 14),
        click_func: () => {
          push({
            url: 'page/prayers',
            params: JSON.stringify({ filter: 'festive' })
          })
        }
      },
      fontProp
    )
    cursorY += 78

    // Settings button with active nusach label
    const nusachName = NUSACH_LABELS[settings.nusach] || 'אשכנז'
    makeButton(
      {
        x: px(72),
        y: px(cursorY),
        w: px(336),
        h: px(64),
        radius: px(32),
        normal_color: COLOR_BTN,
        press_color: COLOR_BTN_PRESS,
        color: COLOR_MUTED,
        text_size: px(24),
        text: uiLabel(`הגדרות • ${nusachName}`, settings, 24),
        click_func: () => {
          push({ url: 'page/settings' })
        }
      },
      fontProp
    )
    cursorY += 64

    // Bottom circular bezel spacer
    createWidget(widget.FILL_RECT, {
      x: px(200),
      y: px(cursorY),
      w: px(80),
      h: px(96),
      color: COLOR_BG
    })
  }
})
