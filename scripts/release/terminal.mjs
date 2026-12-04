export const APP = `let held = ''
console.log('APP_READY')
process.stdin.on('data', (data) => {
  const lines = (held + data).split(/[\\r\\n]+/)
  held = lines.pop()
  for (const line of lines) {
    const [word, a, b] = line.trim().split(' ')
    if (word === 'quit') process.exit(0)
    if (word) console.log(word.toUpperCase() + '_' + (Number(a) + Number(b)))
  }
})
`

export function screenText(raw) {
  return raw
    .replace(/\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g, '')
    .replace(/\x1b\[(\d*)C/g, (_, n) => ' '.repeat(Number(n || 1)))
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/\r/g, '')
}

export const quoted = (arg) => (/[\s"]/.test(arg) ? '"' + arg.replace(/"/g, '\\"') + '"' : arg)
