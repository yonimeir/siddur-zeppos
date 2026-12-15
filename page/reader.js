import {
  createWidget,
  deleteWidget,
  widget,
  align,
  text_style,
  getTextLayout
} from '@zos/ui'
import { Time } from '@zos/sensor'
import { setScrollMode, SCROLL_MODE_FREE, scrollTo, getScrollTop } from '@zos/page'
import { replace, back } from '@zos/router'
import {
  setPageBrightTime,
  resetPageBrightTime,
  pauseDropWristScreenOff,
  resetDropWristScreenOff,
  setWakeUpRelaunch
} from '@zos/display'
import { px } from '@zos/utils'
import { getSiddurContext, isBlockActive } from '../utils/hebrew-calendar'
import { getCityCoords, getTzOffsetHours, computeZmanim } from '../utils/zmanim'
import { loadPrayer, getLastLoadError } from '../utils/prayer-loader'
import { getFontAssetPath } from '../utils/fonts'
import {
  formatBlockText,
  reverseHebrewVisual,
  stripNiqqud,
  estimateFontRows
} from '../utils/text-format'
import { loadSettings, saveBookmark, clearBookmark } from '../utils/settings'
import { getTheme } from '../utils/theme'

function readWatchDateTime() {
  try {
    const t = new Time()
    const rawDay = t.getDay()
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

function probeFontLineHeight(textSize, fontProp, bgColor) {
  const fallback = Math.ceil(textSize * 1.24)
  let probe = null
  let measured = 0
  try {
    const props = {
      x: px(-600),
      y: 0,
      w: px(384),
      h: px(Math.max(100, textSize * 3)),
      color: typeof bgColor === 'number' ? bgColor : 0x000000,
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
  baseLineH,
  isInlineBreak
) {
  const bottomPad = isInlineBreak ? 2 : isNote ? 6 : 10
  if (settings.font !== 'system') {
    const rows = estimateFontRows(displayText, blockTextSize, textWidth, settings.font)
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

function getPrevChapterInfo(prayerId, ctx) {
  if (prayerId === 'shacharit_2') return { id: 'shacharit_1', label: 'ברכות השחר' }
  if (prayerId === 'shacharit_3') return { id: 'shacharit_2', label: 'פסוקי דזמרה' }
  if (prayerId === 'shacharit_4') return { id: 'shacharit_3', label: 'ק״ש וברכותיה' }
  if (prayerId === 'hallel') return { id: 'shacharit_4', label: 'עמידה' }
  if (prayerId === 'shacharit_5') {
    if (ctx && ctx.hallel_any) {
      return { id: 'hallel', label: ctx.hallel_full ? 'הלל שלם' : 'חצי הלל' }
    }
    return { id: 'shacharit_4', label: 'עמידה' }
  }
  if (prayerId === 'musaf_rc') return { id: 'shacharit_5', label: 'תחנון וסיום' }
  return null
}

Page({
  onInit(params) {
    const parsed = parseParams(params)
    this.prayerId =
      typeof parsed.prayer === 'string' && parsed.prayer ? parsed.prayer : 'birkat_hamazon'
    this.jumpToLast = parsed.section === 'last'
    this.targetSection =
      typeof parsed.section === 'number'
        ? parsed.section
        : this.prayerId === 'birkat_hamazon' && !this.jumpToLast
          ? 1
          : 0
    this.initialScrollY =
      typeof parsed.scrollY === 'number' && parsed.scrollY > 0 ? parsed.scrollY : null
    this.extrasOpen = Boolean(parsed.extrasOpen)
    this.scrollTimers = []
    this.saveInterval = null
    this.skipBookmarkSave = false
    this.renderedSections = []
    this.prayerTitle = ''
    this.dateKey = ''
    this.activeNusach = 'ashkenaz'
  },

  persistCurrentScroll() {
    if (this.skipBookmarkSave || !this.prayerId || !this.dateKey) return
    try {
      const rawTop = getScrollTop()
      if (typeof rawTop !== 'number' || !isFinite(rawTop)) return
      const scrolledY = Math.round(Math.abs(rawTop))
      if (scrolledY < 80) return

      let sectionTitle = ''
      for (let i = 0; i < this.renderedSections.length; i++) {
        if (this.renderedSections[i].offsetY <= scrolledY + 80) {
          sectionTitle = this.renderedSections[i].title
        }
      }

      saveBookmark({
        prayerId: this.prayerId,
        nusach: this.activeNusach,
        scrollY: scrolledY,
        title: this.prayerTitle,
        sectionTitle,
        dateKey: this.dateKey
      })
    } catch (e) {}
  },

  build() {
    const settings = loadSettings()
    const theme = getTheme(settings.theme)
    this.activeNusach = settings.nusach || 'ashkenaz'
    this.keepAwakeEnabled = Boolean(settings.keepAwake)

    if (this.keepAwakeEnabled) {
      try {
        setPageBrightTime({ brightTime: 600000 })
        pauseDropWristScreenOff({ duration: 0 })
        setWakeUpRelaunch({ relaunch: true })
      } catch (e) {}
    }

    setScrollMode({ mode: SCROLL_MODE_FREE })

    const fontProp = getFontAssetPath(settings.font)
    const prayer = loadPrayer(this.activeNusach, this.prayerId)

    if (!prayer || !Array.isArray(prayer.sections) || prayer.sections.length === 0) {
      if (theme.isLight) {
        createWidget(widget.FILL_RECT, {
          x: 0,
          y: px(-480),
          w: px(480),
          h: px(1200),
          color: theme.bg
        })
      }
      createWidget(widget.PAGE_SCROLLBAR, {})

      const errProps = {
        x: px(60),
        y: px(140),
        w: px(360),
        h: px(76),
        color: theme.accent,
        text_size: px(28),
        align_h: align.CENTER_H,
        align_v: align.CENTER_V,
        text_style: text_style.WRAP,
        text: uiLabel('לא ניתן לטעון את התפילה', settings, 22)
      }
      if (fontProp) errProps.font = fontProp
      createWidget(widget.TEXT, errProps)

      const diagText = `${this.activeNusach}/${this.prayerId} (${getLastLoadError() || 'no_sec'})`
      createWidget(widget.TEXT, {
        x: px(56),
        y: px(218),
        w: px(368),
        h: px(56),
        color: theme.muted,
        text_size: px(16),
        align_h: align.CENTER_H,
        align_v: align.CENTER_V,
        text_style: text_style.WRAP,
        text: diagText
      })

      const backBtnOpts = {
        x: px(90),
        y: px(290),
        w: px(300),
        h: px(70),
        radius: px(35),
        normal_color: theme.accentBtn,
        press_color: theme.accentPress,
        color: theme.accentBtnText,
        text_size: px(28),
        text: uiLabel('חזור', settings, 14),
        click_func: () => {
          this.skipBookmarkSave = true
          back()
        }
      }
      if (fontProp) backBtnOpts.font = fontProp
      createWidget(widget.BUTTON, backBtnOpts)
      return
    }

    const clock = readWatchDateTime()
    this.dateKey = `${clock.year}-${clock.month}-${clock.day}`
    this.prayerTitle = prayer.title || ''

    const city = getCityCoords(settings)
    const tzOffset = getTzOffsetHours(clock, clock)
    const zmanim = computeZmanim(clock, city.lat, city.lon, tzOffset)
    const useEveningRollover =
      this.prayerId === 'arvit' ||
      this.prayerId === 'shema_bedtime' ||
      this.prayerId === 'birkat_hamazon' ||
      this.prayerId === 'berachot'
    const afterShkiah = useEveningRollover && clock.nowMinutes >= zmanim.sunset

    const ctx = getSiddurContext(clock, settings.override, {
      afterShkiah,
      prayerId: this.prayerId,
      purimDay: settings.purimDay,
      minyan: settings.minyan,
      sickPrayer: settings.sickPrayer
    })

    const sections = prayer.sections
    const textWidth = 384
    const textX = 46
    const noteTextSize = Math.max(22, settings.textSize - 6)
    const lineSpace = Math.round(settings.textSize * 0.14)
    const noteLineSpace = Math.round(noteTextSize * 0.12)

    const bodyLineH = probeFontLineHeight(settings.textSize, fontProp, theme.bg)
    const noteLineH = probeFontLineHeight(noteTextSize, fontProp, theme.bg)

    const drawQueue = []
    drawQueue.push(() => createWidget(widget.PAGE_SCROLLBAR, {}))

    // Top prayer header
    const pageHeaderProps = {
      x: px(76),
      y: px(40),
      w: px(328),
      h: px(38),
      color: theme.accent,
      text_size: px(27),
      align_h: align.CENTER_H,
      align_v: align.CENTER_V,
      text_style: text_style.ELLIPSIS,
      text: uiLabel(prayer.title || '', settings, 24)
    }
    if (fontProp) pageHeaderProps.font = fontProp
    drawQueue.push(() => createWidget(widget.TEXT, pageHeaderProps))

    // Quick Sections pill right below title
    const quickSecOpts = {
      x: px(130),
      y: px(82),
      w: px(220),
      h: px(42),
      radius: px(21),
      normal_color: theme.btn,
      press_color: theme.btnPress,
      color: theme.accent,
      text_size: px(21),
      text: uiLabel('קפיצה למקטע', settings, 16),
      click_func: () => {
        replace({
          url: 'page/sections',
          params: JSON.stringify({
            prayer: this.prayerId,
            group: prayer.group || ''
          })
        })
      }
    }
    if (fontProp) quickSecOpts.font = fontProp
    drawQueue.push(() => createWidget(widget.BUTTON, quickSecOpts))

    let cursorY = 136

    const prevChapter = getPrevChapterInfo(this.prayerId, ctx)
    if (prevChapter) {
      const prevBtnOpts = {
        x: px(100),
        y: px(130),
        w: px(280),
        h: px(36),
        radius: px(18),
        normal_color: theme.subtleBtn,
        press_color: theme.subtlePress,
        color: theme.muted,
        text_size: px(20),
        text: uiLabel(`הקודם: ${prevChapter.label}`, settings, 24),
        click_func: () => {
          this.skipBookmarkSave = true
          clearBookmark()
          replace({
            url: 'page/reader',
            params: JSON.stringify({ prayer: prevChapter.id, section: 'last' })
          })
        }
      }
      if (fontProp) prevBtnOpts.font = fontProp
      drawQueue.push(() => createWidget(widget.BUTTON, prevBtnOpts))
      cursorY = 176
    }

    const activeExtras = []
    if (Array.isArray(prayer.amidahExtras)) {
      for (let e = 0; e < prayer.amidahExtras.length; e++) {
        const extra = prayer.amidahExtras[e]
        if (!isBlockActive(extra, ctx)) continue
        const eBlocks = []
        for (let b = 0; b < extra.blocks.length; b++) {
          if (isBlockActive(extra.blocks[b], ctx)) {
            eBlocks.push(extra.blocks[b])
          }
        }
        if (eBlocks.length > 0) {
          activeExtras.push({ id: extra.id, title: extra.title, blocks: eBlocks })
        }
      }
    }

    const sectionOffsets = {}
    let renderedCount = 0
    let lastSectionOffset = 0
    let renderedExtras = false

    for (let s = 0; s < sections.length; s++) {
      const section = sections[s]
      if (!isBlockActive(section, ctx)) continue

      const activeBlocks = []
      for (let i = 0; i < section.blocks.length; i++) {
        if (isBlockActive(section.blocks[i], ctx)) {
          activeBlocks.push(section.blocks[i])
        }
      }
      if (activeBlocks.length === 0) continue

      const isAmidahSection =
        section.id === 'avot_gevurot' || section.id === 'avot_kedusha'

      if (renderedCount > 0) {
        cursorY += 12
        const divProps = {
          x: px(110),
          y: px(cursorY),
          w: px(260),
          h: px(2),
          color: theme.divider
        }
        drawQueue.push(() => createWidget(widget.FILL_RECT, divProps))
        cursorY += 12
        sectionOffsets[s] = cursorY
        lastSectionOffset = cursorY
      } else {
        sectionOffsets[s] = 0
      }

      this.renderedSections.push({ index: s, title: section.title, offsetY: cursorY })

      if (!renderedExtras && activeExtras.length > 0 && isAmidahSection) {
        renderedExtras = true
        const trayLabel = this.extrasOpen ? '- תוספות לעמידה' : '+ תוספות לעמידה'
        const trayBtnProps = {
          x: px(106),
          y: px(cursorY),
          w: px(268),
          h: px(38),
          radius: px(19),
          normal_color: theme.subtleBtn,
          press_color: theme.subtlePress,
          color: this.extrasOpen ? theme.accent : theme.muted,
          text_size: px(20),
          text: uiLabel(trayLabel, settings, 22),
          click_func: () => {
            let curY = 0
            try {
              curY = Math.round(Math.abs(getScrollTop() || 0))
            } catch (e) {}
            replace({
              url: 'page/reader',
              params: JSON.stringify({
                prayer: this.prayerId,
                section: this.targetSection,
                scrollY: curY,
                extrasOpen: !this.extrasOpen
              })
            })
          }
        }
        if (fontProp) trayBtnProps.font = fontProp
        drawQueue.push(() => createWidget(widget.BUTTON, trayBtnProps))
        cursorY += 46

        if (this.extrasOpen) {
          for (let ex = 0; ex < activeExtras.length; ex++) {
            const extra = activeExtras[ex]
            const exHeaderProps = {
              x: px(textX),
              y: px(cursorY),
              w: px(textWidth),
              h: px(28),
              color: theme.accent,
              text_size: px(noteTextSize),
              align_h: align.RIGHT,
              align_v: align.CENTER_V,
              text_style: text_style.ELLIPSIS,
              text: uiLabel('• ' + extra.title, settings, 28)
            }
            if (fontProp) exHeaderProps.font = fontProp
            drawQueue.push(() => createWidget(widget.TEXT, exHeaderProps))
            cursorY += 30

            for (let eb = 0; eb < extra.blocks.length; eb++) {
              const exBlock = extra.blocks[eb]
              const exIsNote = exBlock.type === 'note'
              const exSize = exIsNote ? noteTextSize : settings.textSize
              const exLineSpace = exIsNote ? noteLineSpace : lineSpace
              const exBaseH = exIsNote ? noteLineH : bodyLineH
              const exText = formatBlockText(exBlock.text, settings, ctx)
              const exBoxH = measureBlockHeight(
                exText,
                exSize,
                exLineSpace,
                textWidth,
                exIsNote,
                settings,
                exBaseH,
                Boolean(exBlock.inlineBreak)
              )
              const exWidgetProps = {
                x: px(textX),
                y: px(cursorY),
                w: px(textWidth),
                h: px(exBoxH),
                color: exIsNote ? theme.muted : theme.text,
                text_size: px(exSize),
                line_space: px(exLineSpace),
                align_h: align.RIGHT,
                align_v: align.TOP,
                text_style: text_style.WRAP,
                text: exText
              }
              if (fontProp) exWidgetProps.font = fontProp
              drawQueue.push(() => createWidget(widget.TEXT, exWidgetProps))
              cursorY += exBoxH + (exBlock.inlineBreak ? 2 : 4)
            }
            cursorY += 6
          }

          const exDivProps = {
            x: px(130),
            y: px(cursorY),
            w: px(220),
            h: px(1),
            color: theme.subtleDivider
          }
          drawQueue.push(() => createWidget(widget.FILL_RECT, exDivProps))
          cursorY += 10
        }
      }

      const titleProps = {
        x: px(68),
        y: px(cursorY),
        w: px(344),
        h: px(34),
        color: theme.accent,
        text_size: px(24),
        align_h: align.CENTER_H,
        align_v: align.CENTER_V,
        text_style: text_style.ELLIPSIS,
        text: uiLabel(section.title, settings, 24)
      }
      if (fontProp) titleProps.font = fontProp
      drawQueue.push(() => createWidget(widget.TEXT, titleProps))
      cursorY += 38
      renderedCount += 1

      for (let i = 0; i < activeBlocks.length; i++) {
        const block = activeBlocks[i]
        const nextBlock = i + 1 < activeBlocks.length ? activeBlocks[i + 1] : null

        if (block.highlight && block.label) {
          const labelProps = {
            x: px(textX),
            y: px(cursorY),
            w: px(textWidth),
            h: px(28),
            color: theme.accent,
            text_size: px(22),
            align_h: align.RIGHT,
            align_v: align.CENTER_V,
            text_style: text_style.ELLIPSIS,
            text: uiLabel('• ' + block.label, settings, 28)
          }
          if (fontProp) labelProps.font = fontProp
          drawQueue.push(() => createWidget(widget.TEXT, labelProps))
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
          baseLineH,
          Boolean(block.inlineBreak)
        )

        if (block.highlight) {
          const hlRectProps = {
            x: px(436),
            y: px(cursorY + 4),
            w: px(5),
            h: px(Math.max(24, boxHeight - 10)),
            radius: px(2),
            color: theme.accent
          }
          drawQueue.push(() => createWidget(widget.FILL_RECT, hlRectProps))
        }

        const widgetProps = {
          x: px(textX),
          y: px(cursorY),
          w: px(textWidth),
          h: px(boxHeight),
          color: block.highlight ? theme.accent : isNote ? theme.muted : theme.text,
          text_size: px(blockTextSize),
          line_space: px(blockLineSpace),
          align_h: align.RIGHT,
          align_v: align.TOP,
          text_style: text_style.WRAP,
          text: displayText
        }
        if (fontProp) widgetProps.font = fontProp
        drawQueue.push(() => createWidget(widget.TEXT, widgetProps))

        const isSeamlessPair =
          block.highlight && nextBlock && nextBlock.highlight && !nextBlock.label
        const gap = block.inlineBreak ? 2 : isNote || isSeamlessPair ? 4 : 10
        cursorY += boxHeight + gap
      }
    }

    cursorY += 14

    // Determine bottom continuation action (next chapter / Hallel / Musaf / Finish)
    let nextPrayerId = prayer.nextPrayer || null
    let nextButtonLabel = prayer.nextLabel ? `המשך: ${prayer.nextLabel}` : ''

    if (this.prayerId === 'shacharit_4') {
      if (ctx.hallel_any) {
        nextPrayerId = 'hallel'
        nextButtonLabel = ctx.hallel_full ? 'המשך: הלל שלם' : 'המשך: חצי הלל'
      } else {
        nextPrayerId = 'shacharit_5'
        nextButtonLabel = 'המשך: תחנון וסיום'
      }
    } else if (this.prayerId === 'hallel') {
      nextPrayerId = 'shacharit_5'
      nextButtonLabel = 'המשך: סיום שחרית'
    } else if (this.prayerId === 'shacharit_5' && ctx.musaf_rc) {
      nextPrayerId = 'musaf_rc'
      nextButtonLabel = 'המשך: מוסף ר״ח'
    } else if (this.prayerId === 'musaf_rc') {
      nextPrayerId = null
      nextButtonLabel = ''
    }

    if (nextPrayerId && nextButtonLabel) {
      const nextBtnProps = {
        x: px(56),
        y: px(cursorY),
        w: px(368),
        h: px(72),
        radius: px(36),
        normal_color: theme.accentBtn,
        press_color: theme.accentPress,
        color: theme.accentBtnText,
        text_size: px(26),
        text: uiLabel(nextButtonLabel, settings, 22),
        click_func: () => {
          this.skipBookmarkSave = true
          clearBookmark()
          replace({
            url: 'page/reader',
            params: JSON.stringify({ prayer: nextPrayerId })
          })
        }
      }
      if (fontProp) nextBtnProps.font = fontProp
      drawQueue.push(() => createWidget(widget.BUTTON, nextBtnProps))
      cursorY += 86
    } else {
      const finishBtnProps = {
        x: px(72),
        y: px(cursorY),
        w: px(336),
        h: px(72),
        radius: px(36),
        normal_color: theme.accentBtn,
        press_color: theme.accentPress,
        color: theme.accentBtnText,
        text_size: px(28),
        text: uiLabel('סיום', settings, 14),
        click_func: () => {
          this.skipBookmarkSave = true
          clearBookmark()
          back()
        }
      }
      if (fontProp) finishBtnProps.font = fontProp
      drawQueue.push(() => createWidget(widget.BUTTON, finishBtnProps))
      cursorY += 86
    }

    // Utility row: Sections & Settings
    const sectionsBtnProps = {
      x: px(246),
      y: px(cursorY),
      w: px(178),
      h: px(60),
      radius: px(30),
      normal_color: theme.btn,
      press_color: theme.btnPress,
      color: theme.muted,
      text_size: px(24),
      text: uiLabel('מקטעים', settings, 14),
      click_func: () => {
        replace({
          url: 'page/sections',
          params: JSON.stringify({
            prayer: this.prayerId,
            group: prayer.group || ''
          })
        })
      }
    }
    if (fontProp) sectionsBtnProps.font = fontProp
    drawQueue.push(() => createWidget(widget.BUTTON, sectionsBtnProps))

    const settingsBtnProps = {
      x: px(56),
      y: px(cursorY),
      w: px(178),
      h: px(60),
      radius: px(30),
      normal_color: theme.btn,
      press_color: theme.btnPress,
      color: theme.muted,
      text_size: px(24),
      text: uiLabel('הגדרות', settings, 14),
      click_func: () => {
        let curY = 0
        try {
          curY = Math.round(Math.abs(getScrollTop() || 0))
        } catch (e) {}
        replace({
          url: 'page/settings',
          params: JSON.stringify({
            returnPrayer: this.prayerId,
            returnSection: this.targetSection,
            returnScrollY: curY
          })
        })
      }
    }
    if (fontProp) settingsBtnProps.font = fontProp
    drawQueue.push(() => createWidget(widget.BUTTON, settingsBtnProps))

    cursorY += 60

    if (theme.isLight) {
      const bgStart = -480
      const bgEnd = cursorY + 580
      const stripH = 2048
      for (let by = bgStart; by < bgEnd; by += stripH) {
        createWidget(widget.FILL_RECT, {
          x: 0,
          y: px(by),
          w: px(480),
          h: px(Math.min(stripH, bgEnd - by)),
          color: theme.bg
        })
      }
    }

    for (let d = 0; d < drawQueue.length; d++) {
      drawQueue[d]()
    }

    // Bottom circular bezel spacer
    createWidget(widget.FILL_RECT, {
      x: px(200),
      y: px(cursorY),
      w: px(80),
      h: px(100),
      color: theme.bg
    })

    // Restore saved bookmark scrollY or jump to requested section
    let jumpY = 0
    if (typeof this.initialScrollY === 'number' && this.initialScrollY > 0) {
      jumpY = this.initialScrollY
    } else if (this.jumpToLast && lastSectionOffset > 0) {
      jumpY = Math.max(0, lastSectionOffset - 42)
    } else if (
      this.targetSection > 0 &&
      typeof sectionOffsets[this.targetSection] === 'number'
    ) {
      jumpY = Math.max(0, sectionOffsets[this.targetSection] - 42)
    }

    if (jumpY > 0) {
      const targetPx = -Math.abs(px(jumpY))
      try {
        scrollTo({ y: targetPx })
      } catch (e) {}
      const delays = [0, 80, 200]
      for (let t = 0; t < delays.length; t++) {
        const timerId = setTimeout(() => {
          try {
            scrollTo({ y: targetPx })
          } catch (e) {}
        }, delays[t])
        this.scrollTimers.push(timerId)
      }
    }

    // Periodically persist scroll depth as an automatic bookmark
    this.saveInterval = setInterval(() => {
      this.persistCurrentScroll()
    }, 4000)
  },

  onDestroy() {
    this.persistCurrentScroll()
    if (this.saveInterval) {
      try {
        clearInterval(this.saveInterval)
      } catch (e) {}
      this.saveInterval = null
    }
    if (Array.isArray(this.scrollTimers)) {
      for (let t = 0; t < this.scrollTimers.length; t++) {
        try {
          clearTimeout(this.scrollTimers[t])
        } catch (e) {}
      }
      this.scrollTimers = []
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
