import { createWidget, widget, align, text_style, prop } from '@zos/ui'
import { Time, Geolocation } from '@zos/sensor'
import { setScrollMode, SCROLL_MODE_FREE } from '@zos/page'
import { replace, back } from '@zos/router'
import { px } from '@zos/utils'
import { getSiddurContext } from '../utils/hebrew-calendar'
import {
  CITIES,
  getCityCoords,
  getTzOffsetHours,
  computeZmanim,
  getSmartPrayerRecommendation
} from '../utils/zmanim'
import { getFontAssetPath } from '../utils/fonts'
import { reverseHebrewVisual } from '../utils/text-format'
import { loadSettings, saveSettings } from '../utils/settings'

const COLOR_BG = 0x000000
const COLOR_TEXT = 0xffffff
const COLOR_MUTED = 0x999999
const COLOR_DIVIDER = 0x222222
const COLOR_GOLD = 0xffc857
const COLOR_GOLD_BTN = 0xd49b2a
const COLOR_GOLD_PRESS = 0xa6781e
const COLOR_BTN = 0x222222
const COLOR_BTN_PRESS = 0x383838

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

function uiLabel(str, settings, maxChars) {
  if (settings && settings.rtlMode === 'visual') {
    return reverseHebrewVisual(str, maxChars || 24)
  }
  return str
}

function extractCoord(val) {
  if (typeof val === 'number' && isFinite(val)) return val
  if (val && typeof val === 'object' && typeof val.degrees === 'number') {
    let deg = Math.abs(val.degrees)
    if (typeof val.minutes === 'number') deg += val.minutes / 60
    if (typeof val.seconds === 'number') deg += val.seconds / 3600
    if (val.direction === 'S' || val.direction === 'W') deg = -deg
    return deg
  }
  return null
}

Page({
  onInit() {
    this.geo = null
    this.geoCb = null
    this.geoTimeout = null
  },

  stopGps() {
    if (this.geoTimeout) {
      try {
        clearTimeout(this.geoTimeout)
      } catch (e) {}
      this.geoTimeout = null
    }
    if (this.geo) {
      try {
        if (this.geoCb && typeof this.geo.offChange === 'function') {
          this.geo.offChange(this.geoCb)
        }
        if (typeof this.geo.stop === 'function') {
          this.geo.stop()
        }
      } catch (e) {}
      this.geo = null
      this.geoCb = null
    }
  },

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

    const titleProps = {
      x: px(96),
      y: px(40),
      w: px(288),
      h: px(36),
      color: COLOR_GOLD,
      text_size: px(29),
      align_h: align.CENTER_H,
      align_v: align.CENTER_V,
      text_style: text_style.ELLIPSIS,
      text: uiLabel('זמני היום', settings, 18)
    }
    if (fontProp) titleProps.font = fontProp
    createWidget(widget.TEXT, titleProps)

    const subProps = {
      x: px(64),
      y: px(78),
      w: px(352),
      h: px(28),
      color: COLOR_MUTED,
      text_size: px(21),
      align_h: align.CENTER_H,
      align_v: align.CENTER_V,
      text_style: text_style.ELLIPSIS,
      text: uiLabel(`${ctx.displayDateStr} • ${city.name}`, settings, 30)
    }
    if (fontProp) subProps.font = fontProp
    createWidget(widget.TEXT, subProps)

    let cursorY = 116
    const nextKey = rec.nextZman ? rec.nextZman.key : ''

    for (let i = 0; i < zmanim.list.length; i++) {
      const row = zmanim.list[i]
      const isNext = row.key === nextKey
      const rowColor = isNext ? COLOR_GOLD : COLOR_TEXT

      createWidget(widget.TEXT, {
        x: px(46),
        y: px(cursorY),
        w: px(92),
        h: px(38),
        color: rowColor,
        text_size: px(24),
        align_h: align.LEFT,
        align_v: align.CENTER_V,
        text_style: text_style.NONE,
        text: row.timeStr
      })

      const labelProps = {
        x: px(142),
        y: px(cursorY),
        w: px(292),
        h: px(38),
        color: isNext ? COLOR_GOLD : COLOR_MUTED,
        text_size: px(23),
        align_h: align.RIGHT,
        align_v: align.CENTER_V,
        text_style: text_style.ELLIPSIS,
        text: uiLabel(row.label, settings, 26)
      }
      if (fontProp) labelProps.font = fontProp
      createWidget(widget.TEXT, labelProps)

      cursorY += 40
      createWidget(widget.FILL_RECT, {
        x: px(56),
        y: px(cursorY),
        w: px(368),
        h: px(1),
        color: COLOR_DIVIDER
      })
      cursorY += 4
    }

    cursorY += 12

    // City cycle button (9 built-in Israeli cities)
    const presetCities = CITIES.filter((c) => c.id !== 'gps')
    const cityBtnOpts = {
      x: px(56),
      y: px(cursorY),
      w: px(368),
      h: px(64),
      radius: px(32),
      normal_color: COLOR_BTN,
      press_color: COLOR_BTN_PRESS,
      color: COLOR_TEXT,
      text_size: px(25),
      text: uiLabel(`עיר: ${city.name}`, settings, 24),
      click_func: () => {
        const currIdx = presetCities.findIndex((c) => c.id === settings.city)
        const nextCity = presetCities[(currIdx + 1) % presetCities.length]
        saveSettings({ ...settings, city: nextCity.id })
        replace({ url: 'page/zmanim' })
      }
    }
    if (fontProp) cityBtnOpts.font = fontProp
    createWidget(widget.BUTTON, cityBtnOpts)
    cursorY += 76

    // GPS update button
    const gpsBtnY = cursorY
    const gpsBtnOpts = {
      x: px(56),
      y: px(gpsBtnY),
      w: px(368),
      h: px(64),
      radius: px(32),
      normal_color: COLOR_BTN,
      press_color: COLOR_BTN_PRESS,
      color: COLOR_GOLD,
      text_size: px(24),
      text: uiLabel('עדכן מיקום GPS', settings, 24),
      click_func: () => {
        if (this.geo) return
        gpsBtn.setProperty(prop.MORE, {
          x: px(56),
          y: px(gpsBtnY),
          w: px(368),
          h: px(64),
          text: uiLabel('מאתר מיקום...', settings, 22)
        })
        try {
          const geo = new Geolocation()
          this.geo = geo
          this.geoCb = () => {
            try {
              if (geo.getStatus() === 'A') {
                const lat = extractCoord(geo.getLatitude({ format: 'DD' }))
                const lon = extractCoord(geo.getLongitude({ format: 'DD' }))
                if (typeof lat === 'number' && typeof lon === 'number') {
                  this.stopGps()
                  saveSettings({
                    ...settings,
                    city: 'gps',
                    gpsLat: lat,
                    gpsLon: lon
                  })
                  replace({ url: 'page/zmanim' })
                }
              }
            } catch (e) {}
          }
          geo.onChange(this.geoCb)
          geo.start()
          this.geoTimeout = setTimeout(() => {
            this.stopGps()
            try {
              gpsBtn.setProperty(prop.MORE, {
                x: px(56),
                y: px(gpsBtnY),
                w: px(368),
                h: px(64),
                text: uiLabel('לא נמצא GPS — נסה בחוץ', settings, 24)
              })
            } catch (e) {}
          }, 20000)
        } catch (e) {
          this.stopGps()
          gpsBtn.setProperty(prop.MORE, {
            x: px(56),
            y: px(gpsBtnY),
            w: px(368),
            h: px(64),
            text: uiLabel('GPS אינו זמין', settings, 22)
          })
        }
      }
    }
    if (fontProp) gpsBtnOpts.font = fontProp
    const gpsBtn = createWidget(widget.BUTTON, gpsBtnOpts)
    cursorY += 78

    // Back button
    const backBtnOpts = {
      x: px(72),
      y: px(cursorY),
      w: px(336),
      h: px(70),
      radius: px(35),
      normal_color: COLOR_GOLD_BTN,
      press_color: COLOR_GOLD_PRESS,
      color: 0x000000,
      text_size: px(28),
      text: uiLabel('חזור', settings, 14),
      click_func: () => {
        back()
      }
    }
    if (fontProp) backBtnOpts.font = fontProp
    createWidget(widget.BUTTON, backBtnOpts)
    cursorY += 70

    createWidget(widget.FILL_RECT, {
      x: px(200),
      y: px(cursorY),
      w: px(80),
      h: px(96),
      color: COLOR_BG
    })
  },

  onDestroy() {
    this.stopGps()
  }
})
