import fs from 'node:fs'
import path from 'node:path'
import { TokenBucket } from './limits.js'
import { onFile } from './trouble.js'

const REJECTIONS_PER_SECOND = 0.2
const REJECTION_BURST = 20

export const silentAudit = Object.freeze({ includeContent: false, record() {}, rejected() {} })

export function createAuditLog({ file, includeContent = false, now = Date.now, onError = () => {} }) {
  onFile('write the audit log', file, 'Name a file you can write with --audit-log, or set SHARESIES_HOME to a folder of yours', () => {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
    fs.appendFileSync(file, '', { mode: 0o600 })
  })
  const rejections = new TokenBucket(REJECTIONS_PER_SECOND, REJECTION_BURST, now)
  let suppressed = 0
  let failed = false

  function record(event, fields = {}) {
    try {
      fs.appendFileSync(file, JSON.stringify({ at: new Date(now()).toISOString(), event, ...fields }) + '\n')
    } catch (err) {
      if (failed) return
      failed = true
      onError(err)
    }
  }

  return {
    file,
    includeContent,
    record,
    rejected(fields) {
      if (!rejections.take()) {
        suppressed += 1
        return
      }
      record('rejected', suppressed ? { ...fields, suppressedBefore: suppressed } : fields)
      suppressed = 0
    }
  }
}
