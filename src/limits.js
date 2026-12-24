import { MAX_INPUT_BYTES } from './rtc-protocol.js'

export const LIMITS = Object.freeze({
  maxClients: 16,
  maxViewClients: 12,
  maxRtcPeers: 32,
  maxProvenWaiting: 8,
  maxClaimWaitingPerSigner: 2,
  claimsPerSecond: 20,
  claimBurst: 40,
  newSealersPerSecond: 10,
  newSealerBurst: 40,
  rtcConnectTimeoutMs: 15000,
  rtcAuthTimeoutMs: 5000,
  rtcCooldownMs: 30000,
  rtcTurnWaitMs: 150000,
  rtcStallsBeforeBan: 3,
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
  refusalsBeforeKick: 100,
  maxBacklogBytes: 16 * 1024 * 1024,
  openTimeoutMs: 10000
})

export const DEFAULT_EXPIRY_MS = 4 * 60 * 60 * 1000
export const MAX_EXPIRY_MS = 7 * 24 * 60 * 60 * 1000

const UNIT_MS = { s: 1000, m: 60000, h: 3600000, d: 86400000 }

export function parseDuration(text) {
  const match = /^(\d+)([smhd])$/.exec(String(text))
  if (!match) throw new Error(`invalid duration "${text}": use for example 30m, 2h or 1d`)
  return checkExpiry(Number(match[1]) * UNIT_MS[match[2]])
}

export function checkExpiry(ms) {
  if (!Number.isFinite(ms) || ms <= 0 || ms > MAX_EXPIRY_MS) throw new Error('a session must expire within 7 days')
  return ms
}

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
