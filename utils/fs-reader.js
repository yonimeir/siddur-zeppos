// Pure synchronous ES6 asset text reader with multi-strategy fallbacks for Zepp OS 3/4+.
// Kept free of @zos/* imports so Node unit tests can exercise all FS strategies directly.

import { decodeUtf8 } from './text-format.js'

const STREAM_CHUNK_SIZE = 8192
const STREAM_MAX_BYTES = 262144

function hasNonZeroByte(arrayBuffer, len) {
  const bytes = new Uint8Array(arrayBuffer)
  const limit = Math.min(bytes.length, len || bytes.length, 64)
  for (let i = 0; i < limit; i++) {
    if (bytes[i] !== 0) return true
  }
  return false
}

function readFdFull(fd, size, fsApi) {
  const buffer = new ArrayBuffer(size)
  const first = fsApi.readSync({ fd, buffer })

  if (typeof first === 'number' && first < 0) {
    return { text: null, code: 'r' + first }
  }

  if (typeof first === 'number' && first > 0) {
    let total = Math.min(first, size)
    while (total < size) {
      const n = fsApi.readSync({
        fd,
        buffer,
        options: {
          offset: total,
          length: size - total
        }
      })
      if (typeof n !== 'number' || n <= 0) break
      total = Math.min(size, total + n)
    }
    const text = decodeUtf8(buffer, total)
    return text ? { text, code: '' } : { text: null, code: 'rd0' }
  }

  // Handle legacy hmFS.read semantics where 0 / undefined signals success
  if (hasNonZeroByte(buffer, size)) {
    const text = decodeUtf8(buffer, size)
    if (text) return { text, code: '' }
  }
  return { text: null, code: 'r0' }
}

function safeClose(fd, fsApi) {
  if (typeof fd === 'number' && fd >= 0 && fsApi && typeof fsApi.closeSync === 'function') {
    try {
      fsApi.closeSync({ fd })
    } catch (e) {}
  }
}

export function readTextFromFs(relPath, fsApi) {
  if (!relPath || !fsApi) return { text: null, error: 'args' }

  const diag = []
  const uri = 'assets://' + relPath

  // Strategy 1: Zepp OS 3.0+ native readFileSync with UTF-8 encoding
  if (typeof fsApi.readFileSync === 'function') {
    try {
      const res = fsApi.readFileSync({
        path: uri,
        options: { encoding: 'utf8' }
      })
      if (typeof res === 'string' && res.length > 0) {
        return { text: res, error: '' }
      }
      if (res && typeof res === 'object' && res.byteLength > 0) {
        const decoded = decodeUtf8(res, res.byteLength)
        if (decoded) return { text: decoded, error: '' }
      }
      diag.push('rfs8:u')
    } catch (e) {
      diag.push('rfs8:e')
    }

    // Strategy 2: Zepp OS 3.0+ readFileSync binary ArrayBuffer
    try {
      const res = fsApi.readFileSync({ path: uri })
      if (typeof res === 'string' && res.length > 0) {
        return { text: res, error: '' }
      }
      if (res && typeof res === 'object' && res.byteLength > 0) {
        const decoded = decodeUtf8(res, res.byteLength)
        if (decoded) return { text: decoded, error: '' }
      }
      diag.push('rfsb:u')
    } catch (e) {
      diag.push('rfsb:e')
    }
  }

  // Strategy 3: statAssetsSync + openAssetsSync + readSync
  if (
    typeof fsApi.statAssetsSync === 'function' &&
    typeof fsApi.openAssetsSync === 'function' &&
    typeof fsApi.readSync === 'function'
  ) {
    const candidates = [relPath, '/' + relPath, uri]
    let assetCode = ''
    for (let i = 0; i < candidates.length; i++) {
      const p = candidates[i]
      let fd = -1
      try {
        const st = fsApi.statAssetsSync({ path: p })
        if (!st || !st.size || st.size <= 0) {
          if (!assetCode) assetCode = 'sa:u'
          continue
        }
        fd = fsApi.openAssetsSync({ path: p, flag: fsApi.O_RDONLY })
        if (typeof fd !== 'number' || fd < 0) {
          assetCode = 'oa:' + fd
          continue
        }
        const rr = readFdFull(fd, st.size, fsApi)
        if (rr.text) return { text: rr.text, error: '' }
        assetCode = rr.code || 'r0'
      } catch (e) {
        assetCode = 'ae'
      } finally {
        safeClose(fd, fsApi)
      }
    }
    diag.push(assetCode || 'sa:u')
  }

  // Strategy 4: statSync + openSync + readSync using assets:// URI
  if (
    typeof fsApi.statSync === 'function' &&
    typeof fsApi.openSync === 'function' &&
    typeof fsApi.readSync === 'function'
  ) {
    let fd = -1
    try {
      const st = fsApi.statSync({ path: uri })
      if (!st || !st.size || st.size <= 0) {
        diag.push('ss:u')
      } else {
        fd = fsApi.openSync({ path: uri, flag: fsApi.O_RDONLY })
        if (typeof fd !== 'number' || fd < 0) {
          diag.push('os:' + fd)
        } else {
          const rr = readFdFull(fd, st.size, fsApi)
          if (rr.text) return { text: rr.text, error: '' }
          diag.push(rr.code || 'ru0')
        }
      }
    } catch (e) {
      diag.push('se')
    } finally {
      safeClose(fd, fsApi)
    }
  }

  // Strategy 5: Chunked openAssetsSync without stat
  if (typeof fsApi.openAssetsSync === 'function' && typeof fsApi.readSync === 'function') {
    let fd = -1
    try {
      fd = fsApi.openAssetsSync({ path: relPath, flag: fsApi.O_RDONLY })
      if (typeof fd !== 'number' || fd < 0) {
        diag.push('st:' + fd)
      } else {
        const chunks = []
        let totalLen = 0
        while (totalLen < STREAM_MAX_BYTES) {
          const chunk = new ArrayBuffer(STREAM_CHUNK_SIZE)
          const n = fsApi.readSync({ fd, buffer: chunk })
          if (typeof n !== 'number' || n <= 0) break
          const take = Math.min(n, STREAM_CHUNK_SIZE, STREAM_MAX_BYTES - totalLen)
          chunks.push(new Uint8Array(chunk, 0, take))
          totalLen += take
        }
        if (totalLen > 0) {
          const merged = new Uint8Array(totalLen)
          let offset = 0
          for (let i = 0; i < chunks.length; i++) {
            merged.set(chunks[i], offset)
            offset += chunks[i].length
          }
          const decoded = decodeUtf8(merged.buffer, totalLen)
          if (decoded) return { text: decoded, error: '' }
        }
        diag.push('st:0')
      }
    } catch (e) {
      diag.push('st:e')
    } finally {
      safeClose(fd, fsApi)
    }
  }

  return { text: null, error: diag.join('|') || 'nofs' }
}
