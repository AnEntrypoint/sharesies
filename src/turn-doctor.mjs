import { checkTurn } from './doctor.js'
import { turnSetting } from './turn.js'

const [file, password] = process.argv.slice(2)
const own = turnSetting({ turnConfig: file, env: {} })
const [, found] = await checkTurn({ own: password === undefined ? own : { ...own, password }, timeoutMs: Number(process.env.GATHER_MS ?? 8000) })
process.stdout.write(JSON.stringify(found), () => process.exit(0))
