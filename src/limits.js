import { MAX_INPUT_BYTES } from './rtc-protocol.js'

export const LIMITS = Object.freeze({
  maxClients: 16,
  maxRtcPeers: 32,
  rtcAuthTimeoutMs: 10000,
  rtcAuthFrames: 4,
  maxInputBytes: MAX_INPUT_BYTES,
  inputBytesPerSecond: 32 * 1024,
  inputBurstBytes: 256 * 1024,
  inputMessagesPerSecond: 100,
  inputBurstMessages: 400,
  resizesPerSecond: 4,
  resizeBurst: 20,
  resizeRetryMs: 300,
  minCols: 10,
  maxCols: 500,
  minRows: 4,
  maxRows: 200,
  refusalsBeforeKick: 100
})

export class TokenBucket {
  constructor(perSecond, burst, now) {
    this.perSecond = perSecond
    this.burst = burst
    this.now = now
    this.tokens = burst
    this.at = now()
  }

  take(amount = 1) {
    const at = this.now()
    this.tokens = Math.min(this.burst, this.tokens + (Math.max(0, at - this.at) / 1000) * this.perSecond)
    this.at = at
    if (this.tokens < amount) return false
    this.tokens -= amount
    return true
  }
}

export function clampSize(width, height, limits = LIMITS) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) return null
  const within = (v, min, max) => Math.min(max, Math.max(min, v))
  return { width: within(width, limits.minCols, limits.maxCols), height: within(height, limits.minRows, limits.maxRows) }
}
