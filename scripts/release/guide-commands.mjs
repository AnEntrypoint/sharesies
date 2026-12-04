const HEADING = '### A service set up by an administrator'
const PLACEHOLDER = /<[a-z][a-z ]*>/i
const AS_BOT = [[/sharesies-store/g, 'sharesies-bot'], [/ store --pair /g, ' bot --pair '], [/ store system-service\b/g, ' bot system-service'], [/--name "Shelf"/g, '--name "Build robot"']]

export function serviceBlocks(guide) {
  const section = guide.split(HEADING)[1]?.split(/\n#{2,3} /)[0]
  const blocks = [...(section ?? '').matchAll(/```bash\n([\s\S]*?)```/g)].map((found) => found[1].trim())
  if (!blocks.length) throw new Error('the guide has no commands under ' + HEADING)
  return blocks
}

export function filled(block, { kind, url, name, code }) {
  let text = kind === 'bot' ? AS_BOT.reduce((made, [from, to]) => made.replace(from, to), block) : block
  const values = { '<address of the release file>': url, '<name of the release file>': name, '<code>': code }
  for (const [placeholder, value] of Object.entries(values)) {
    if (value !== undefined) text = text.split(placeholder).join(value)
  }
  const left = text.match(PLACEHOLDER)
  if (left) throw new Error('a command still holds ' + left[0])
  return text
}
