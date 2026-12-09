import {
  createWidget,
  deleteWidget,
  widget,
  align,
  text_style,
  getTextLayout
} from '@zos/ui'
import { Time } from '@zos/sensor'
import { setScrollMode, SCROLL_MODE_FREE, scrollTo } from '@zos/page'
import { replace, back } from '@zos/router'
import {
  setPageBrightTime,
  resetPageBrightTime,
  pauseDropWristScreenOff,
  resetDropWristScreenOff,
  setWakeUpRelaunch
} from '@zos/display'
import { px } from '@zos/utils'
import { BIRKAT_HAMAZON } from '../data/birkat-hamazon'
import { getBirkatContext, isBlockActive } from '../utils/hebrew-calendar'
import {
  formatBlockText,
  reverseHebrewVisual,
  stripNiqqud,
  estimateDavidLibreRows
} from '../utils/text-format'
import { loadSettings, updateSetting } from '../utils/settings'

const COLOR_BG = 0x000000
const COLOR_TEXT = 0xffffff
const COLOR_MUTED = 0x999999
const COLOR_DIVIDER = 0x333333
const COLOR_GOLD = 0xffc857
const COLOR_GOLD_BTN = 0xd49b2a
const COLOR_GOLD_PRESS = 0xa6781e
const COLOR_BTN = 0x222222
const COLOR_BTN_PRESS = 0x383838

function readWatchDate() {
  try {
    const t = new Time()
    const rawDay = t.getDay()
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

function parseParams(raw) {
  if (!raw) return {}
  if (typeof raw === 'object') return raw
  try {
    return JSON.parse(raw)
  } catch (e) {
    return {}
  }
}

function uiLabel(str, settings, maxChars) {
  if (settings && settings.rtlMode === 'visual') {
    return reverseHebrewVisual(str, maxChars || 20)
  }
  return str
}

function probeFontLineHeight(textSize, fontProp) {
  const fallback = Math.ceil(textSize * 1.24)
  let probe = null
  let measured = 0
  try {
    const props = {
      x: px(-600),
      y: 0,
      w: px(384),
      h: px(Math.max(100, textSize * 3)),
      color: COLOR_BG,
      text_size: px(textSize),
      line_space: 0,
      align_h: align.RIGHT,
      align_v: align.TOP,
      text_style: text_style.WRAP,
      text: 'בָּרוּךְ'
    }
    if (fontProp) props.font = fontProp
    probe = createWidget(widget.TEXT, props)

    if (probe && typeof probe.getLineHeight === 'function') {
      measured = probe.getLineHeight()
      if (measured <= 0 && typeof probe.enableCursor === 'function') {
        probe.enableCursor(true)
        measured = probe.getLineHeight()
      }
    }
  } catch (e) {
    measured = 0
  } finally {
    if (probe) {
      try {
        deleteWidget(probe)
      } catch (e) {}
    }
  }

  if (measured >= textSize * 0.95 && measured <= textSize * 1.65) {
    return Math.ceil(measured)
  }
  return fallback
}

function measureBlockHeight(
  displayText,
  blockTextSize,
  blockLineSpace,
  textWidth,
  isNote,
  settings,
  baseLineH
) {
  const bottomPad = isNote ? 6 : 10
  if (settings.font === 'david') {
    const rows = estimateDavidLibreRows(displayText, blockTextSize, textWidth)
    return Math.ceil(rows * baseLineH + Math.max(0, rows - 1) * blockLineSpace) + bottomPad
  }

  const layout = getTextLayout(stripNiqqud(displayText), {
    text_size: px(blockTextSize),
    text_width: px(textWidth),
    wrapped: 1
  })
  const rows = Math.max(1, layout.rows || 1)
  const sysLineH = layout.height > 0 ? layout.height / rows : baseLineH
  return Math.ceil(rows * sysLineH + Math.max(0, rows - 1) * blockLineSpace) + bottomPad
}

Page({
  onInit(params) {
    const parsed = parseParams(params)
    const settings = loadSettings()
    const total = BIRKAT_HAMAZON.sections.length
    let idx = typeof parsed.section === 'number' ? parsed.section : settings.lastSection
    if (typeof idx !== 'number' || idx < 0 || idx >= total) {
      idx = 1
    }
    this.targetSection = idx
    this.scrollTimer = null
    updateSetting('lastSection', idx)
  },

  build() {
    const settings = loadSettings()
    this.keepAwakeEnabled = Boolean(settings.keepAwake)

    if (this.keepAwakeEnabled) {
      try {
        setPageBrightTime({ brightTime: 600000 })
        pauseDropWristScreenOff({ duration: 0 })
        setWakeUpRelaunch({ relaunch: true })
      } catch (e) {}
    }

    setScrollMode({ mode: SCROLL_MODE_FREE })
    createWidget(widget.PAGE_SCROLLBAR, {})

    const gDate = readWatchDate()
    const ctx = getBirkatContext(gDate, settings.override)
    const sections = BIRKAT_HAMAZON.sections
    const fontProp = settings.font === 'david' ? 'fonts/DavidLibre-Regular.ttf' : undefined

    const textWidth = 384
    const textX = 46
    const noteTextSize = Math.max(22, settings.textSize - 6)
    const lineSpace = Math.round(settings.textSize * 0.14)
    const noteLineSpace = Math.round(noteTextSize * 0.12)

    const bodyLineH = probeFontLineHeight(settings.textSize, fontProp)
    const noteLineH = probeFontLineHeight(noteTextSize, fontProp)

    const startSection = this.targetSection === 0 ? 0 : 1
    const sectionOffsets = {}
    let cursorY = 48

    for (let s = startSection; s < sections.length; s++) {
      const section = sections[s]

      if (s === startSection) {
        sectionOffsets[s] = 0
        const titleProps = {
          x: px(76),
          y: px(cursorY),
          w: px(328),
          h: px(38),
          color: COLOR_GOLD,
          text_size: px(28),
          align_h: align.CENTER_H,
          align_v: align.CENTER_V,
          text_style: text_style.ELLIPSIS,
          text: uiLabel(section.title, settings, 22)
        }
        if (fontProp) titleProps.font = fontProp
        createWidget(widget.TEXT, titleProps)
        cursorY += 44
      } else {
        cursorY += 14
        createWidget(widget.FILL_RECT, {
          x: px(110),
          y: px(cursorY),
          w: px(260),
          h: px(2),
          color: COLOR_DIVIDER
        })
        cursorY += 12
        sectionOffsets[s] = cursorY

        const titleProps = {
          x: px(68),
          y: px(cursorY),
          w: px(344),
          h: px(36),
          color: COLOR_GOLD,
          text_size: px(26),
          align_h: align.CENTER_H,
          align_v: align.CENTER_V,
          text_style: text_style.ELLIPSIS,
          text: uiLabel(section.title, settings, 24)
        }
        if (fontProp) titleProps.font = fontProp
        createWidget(widget.TEXT, titleProps)
        cursorY += 42
      }

      const activeBlocks = []
      for (let i = 0; i < section.blocks.length; i++) {
        if (isBlockActive(section.blocks[i], ctx)) {
          activeBlocks.push(section.blocks[i])
        }
      }

      for (let i = 0; i < activeBlocks.length; i++) {
        const block = activeBlocks[i]
        const nextBlock = i + 1 < activeBlocks.length ? activeBlocks[i + 1] : null

        if (block.highlight && block.label) {
          const labelProps = {
            x: px(textX),
            y: px(cursorY),
            w: px(textWidth),
            h: px(28),
            color: COLOR_GOLD,
            text_size: px(22),
            align_h: align.RIGHT,
            align_v: align.CENTER_V,
            text_style: text_style.ELLIPSIS,
            text: uiLabel('★ ' + block.label, settings, 26)
          }
          if (fontProp) labelProps.font = fontProp
          createWidget(widget.TEXT, labelProps)
          cursorY += 30
        }

        const isNote = block.type === 'note'
        const blockTextSize = isNote ? noteTextSize : settings.textSize
        const blockLineSpace = isNote ? noteLineSpace : lineSpace
        const baseLineH = isNote ? noteLineH : bodyLineH
        const displayText = formatBlockText(block.text, settings, ctx)
        const boxHeight = measureBlockHeight(
          displayText,
          blockTextSize,
          blockLineSpace,
          textWidth,
          isNote,
          settings,
          baseLineH
        )

        if (block.highlight) {
          createWidget(widget.FILL_RECT, {
            x: px(436),
            y: px(cursorY + 4),
            w: px(5),
            h: px(Math.max(24, boxHeight - 10)),
            radius: px(2),
            color: COLOR_GOLD
          })
        }

        const widgetProps = {
          x: px(textX),
          y: px(cursorY),
          w: px(textWidth),
          h: px(boxHeight),
          color: block.highlight ? COLOR_GOLD : isNote ? COLOR_MUTED : COLOR_TEXT,
          text_size: px(blockTextSize),
          line_space: px(blockLineSpace),
          align_h: align.RIGHT,
          align_v: align.TOP,
          text_style: text_style.WRAP,
          text: displayText
        }
        if (fontProp) widgetProps.font = fontProp
        createWidget(widget.TEXT, widgetProps)

        const isSeamlessPair =
          block.highlight && nextBlock && nextBlock.highlight && !nextBlock.label
        const gap = isNote || isSeamlessPair ? 4 : 10
        cursorY += boxHeight + gap
      }
    }

    cursorY += 14

    // Primary completion button at the end of Birkat HaMazon
    const finishBtnProps = {
      x: px(72),
      y: px(cursorY),
      w: px(336),
      h: px(72),
      radius: px(36),
      normal_color: COLOR_GOLD_BTN,
      press_color: COLOR_GOLD_PRESS,
      color: 0x000000,
      text_size: px(28),
      text: uiLabel('סיום', settings, 14),
      click_func: () => {
        back()
      }
    }
    if (fontProp) finishBtnProps.font = fontProp
    createWidget(widget.BUTTON, finishBtnProps)

    cursorY += 86

    // Utility row: Sections & Settings
    const sectionsBtnProps = {
      x: px(246),
      y: px(cursorY),
      w: px(178),
      h: px(60),
      radius: px(30),
      normal_color: COLOR_BTN,
      press_color: COLOR_BTN_PRESS,
      color: COLOR_MUTED,
      text_size: px(24),
      text: uiLabel('מקטעים', settings, 14),
      click_func: () => {
        replace({
          url: 'page/sections',
          params: JSON.stringify({ returnSection: startSection })
        })
      }
    }
    if (fontProp) sectionsBtnProps.font = fontProp
    createWidget(widget.BUTTON, sectionsBtnProps)

    const settingsBtnProps = {
      x: px(56),
      y: px(cursorY),
      w: px(178),
      h: px(60),
      radius: px(30),
      normal_color: COLOR_BTN,
      press_color: COLOR_BTN_PRESS,
      color: COLOR_MUTED,
      text_size: px(24),
      text: uiLabel('הגדרות', settings, 14),
      click_func: () => {
        replace({
          url: 'page/settings',
          params: JSON.stringify({ returnSection: startSection })
        })
      }
    }
    if (fontProp) settingsBtnProps.font = fontProp
    createWidget(widget.BUTTON, settingsBtnProps)

    cursorY += 60

    // Bottom circular bezel spacer (100px) so bottom buttons scroll up comfortably
    createWidget(widget.FILL_RECT, {
      x: px(200),
      y: px(cursorY),
      w: px(80),
      h: px(100),
      color: COLOR_BG
    })

    if (
      this.targetSection > startSection &&
      typeof sectionOffsets[this.targetSection] === 'number'
    ) {
      const targetY = Math.max(0, sectionOffsets[this.targetSection] - 42)
      try {
        scrollTo({ y: -px(targetY) })
      } catch (e) {}
      this.scrollTimer = setTimeout(() => {
        try {
          scrollTo({ y: -px(targetY) })
        } catch (e) {}
      }, 60)
    }
  },

  onDestroy() {
    if (this.scrollTimer) {
      try {
        clearTimeout(this.scrollTimer)
      } catch (e) {}
      this.scrollTimer = null
    }
    if (this.keepAwakeEnabled) {
      try {
        resetDropWristScreenOff()
        resetPageBrightTime()
        setWakeUpRelaunch({ relaunch: false })
      } catch (e) {}
    }
  }
})
