import { createWidget, widget, align, text_style } from '@zos/ui'
import { Time } from '@zos/sensor'
import { push } from '@zos/router'
import { px } from '@zos/utils'
import { BIRKAT_HAMAZON } from '../data/birkat-hamazon'
import { getBirkatContext } from '../utils/hebrew-calendar'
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

function readWatchDate() {
  try {
    const t = new Time()
    const rawDay = t.getDay() // Zepp OS Time: 1=Mon..6=Sat, 7=Sun
    return {
      year: t.getFullYear(),
      month: t.getMonth(),
      day: t.getDate(),
      dayOfWeek: rawDay === 7 ? 0 : rawDay
    }
  } catch (e) {
    return { year: 2026, month: 12, day: 9, dayOfWeek: 3 }
  }
}

function uiLabel(str, settings, maxChars) {
  if (settings && settings.rtlMode === 'visual') {
    return reverseHebrewVisual(str, maxChars || 24)
  }
  return str
}

Page({
  build() {
    const settings = loadSettings()
    const gDate = readWatchDate()
    const ctx = getBirkatContext(gDate, settings.override)
    const fontProp = settings.font === 'david' ? 'fonts/DavidLibre-Regular.ttf' : undefined

    // Full black background
    createWidget(widget.FILL_RECT, {
      x: 0,
      y: 0,
      w: px(480),
      h: px(480),
      color: COLOR_BG
    })

    // Hebrew date header (narrower width to fit top curve of 480x480 circle)
    const dateWidgetProps = {
      x: px(96),
      y: px(46),
      w: px(288),
      h: px(36),
      color: COLOR_MUTED,
      text_size: px(24),
      align_h: align.CENTER_H,
      align_v: align.CENTER_V,
      text_style: text_style.ELLIPSIS,
      text: uiLabel(ctx.hebrewDateStr, settings, 22)
    }
    if (fontProp) dateWidgetProps.font = fontProp
    createWidget(widget.TEXT, dateWidgetProps)

    // Active additions badge or Ashkenaz weekday label
    const badgeStr =
      ctx.badges.length > 0 ? ctx.badges[0] : `${BIRKAT_HAMAZON.meta.nusach} • חול`
    const badgeColor = ctx.badges.length > 0 ? COLOR_GOLD : COLOR_TEXT
    const badgeProps = {
      x: px(80),
      y: px(86),
      w: px(320),
      h: px(36),
      color: badgeColor,
      text_size: px(24),
      align_h: align.CENTER_H,
      align_v: align.CENTER_V,
      text_style: text_style.ELLIPSIS,
      text: uiLabel(badgeStr, settings, 24)
    }
    if (fontProp) badgeProps.font = fontProp
    createWidget(widget.TEXT, badgeProps)

    // Primary Gold Button -> Reader (Section 1: Hazan)
    const mainBtnProps = {
      x: px(56),
      y: px(136),
      w: px(368),
      h: px(86),
      radius: px(43),
      normal_color: COLOR_GOLD_BTN,
      press_color: COLOR_GOLD_PRESS,
      color: 0x000000,
      text_size: px(34),
      text: uiLabel('ברכת המזון', settings, 18),
      click_func: () => {
        push({
          url: 'page/reader',
          params: JSON.stringify({ section: 1 })
        })
      }
    }
    if (fontProp) mainBtnProps.font = fontProp
    createWidget(widget.BUTTON, mainBtnProps)

    // Side-by-side secondary buttons: Zimun (right) and Sections (left)
    const zimunBtnProps = {
      x: px(246),
      y: px(240),
      w: px(178),
      h: px(70),
      radius: px(35),
      normal_color: COLOR_BTN,
      press_color: COLOR_BTN_PRESS,
      color: COLOR_TEXT,
      text_size: px(28),
      text: uiLabel('זימון', settings, 12),
      click_func: () => {
        push({
          url: 'page/reader',
          params: JSON.stringify({ section: 0 })
        })
      }
    }
    if (fontProp) zimunBtnProps.font = fontProp
    createWidget(widget.BUTTON, zimunBtnProps)

    const sectionsBtnProps = {
      x: px(56),
      y: px(240),
      w: px(178),
      h: px(70),
      radius: px(35),
      normal_color: COLOR_BTN,
      press_color: COLOR_BTN_PRESS,
      color: COLOR_TEXT,
      text_size: px(28),
      text: uiLabel('מקטעים', settings, 12),
      click_func: () => {
        push({
          url: 'page/sections'
        })
      }
    }
    if (fontProp) sectionsBtnProps.font = fontProp
    createWidget(widget.BUTTON, sectionsBtnProps)

    // Settings button at bottom
    const settingsBtnProps = {
      x: px(80),
      y: px(328),
      w: px(320),
      h: px(66),
      radius: px(33),
      normal_color: COLOR_BTN,
      press_color: COLOR_BTN_PRESS,
      color: COLOR_MUTED,
      text_size: px(26),
      text: uiLabel('הגדרות תצוגה', settings, 20),
      click_func: () => {
        push({
          url: 'page/settings'
        })
      }
    }
    if (fontProp) settingsBtnProps.font = fontProp
    createWidget(widget.BUTTON, settingsBtnProps)
  }
})
