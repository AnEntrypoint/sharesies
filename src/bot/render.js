export const MAX_TEXT = 4000
const MAX_COMMITS = 5
const UNSEEN = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g

const word = (value, max = 200) => (typeof value === 'string' || typeof value === 'number' ? String(value).split('\n')[0].slice(0, max) : '')

function push(body) {
  if (!Array.isArray(body.commits)) return ''
  const lines = body.commits.slice(0, MAX_COMMITS).map((c) => '- ' + word(c?.id, 7) + ' ' + word(c?.message))
  if (body.commits.length > MAX_COMMITS) lines.push('- and ' + (body.commits.length - MAX_COMMITS) + ' more')
  return [word(body.pusher?.name) + ' pushed ' + body.commits.length + ' commits to ' + word(body.repository?.full_name) + ' (' + word(body.ref) + ')', ...lines].join('\n')
}

const issue = (body) => (body.issue ? word(body.sender?.login) + ' ' + word(body.action, 40) + ' issue #' + word(body.issue.number, 12) + ' in ' + word(body.repository?.full_name) + ': ' + word(body.issue.title) : '')

export function render(body, event = '') {
  if (!body || typeof body !== 'object') return ''
  const made = event === 'push' ? push(body) : event === 'issues' ? issue(body) : typeof body.text === 'string' ? body.text : ''
  return [...made.replace(/\r\n?/g, '\n').replace(UNSEEN, '').trim()].slice(0, MAX_TEXT).join('')
}
