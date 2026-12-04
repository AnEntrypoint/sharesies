const PART = /^([1-9])\/([1-9])$/
const PIN = 'pin'
const LIBRARY = 'node_modules/wireweave/'

export const callsLibrary = (file, read) => file.startsWith(LIBRARY) || /(from |import\()'wireweave[/']/.test(read(file))

export function selected(rows, wanted, read) {
  if (wanted.length === 1 && wanted[0] === PIN) {
    const calling = rows.filter((row) => !row[6] && callsLibrary(row[1], read))
    if (!calling.length) throw new Error('no red check touches the library')
    return calling
  }
  const part = wanted.length === 1 ? PART.exec(wanted[0]) : null
  if (part) {
    const [index, count] = [Number(part[1]), Number(part[2])]
    if (index > count) throw new Error('there is no part ' + wanted[0])
    return rows.filter((row) => !row[6]).filter((row, at) => at % count === index - 1)
  }
  const chosen = rows.filter(([id, , , , , , needs]) => (wanted.length ? wanted.includes(id) || wanted.includes(needs) : !needs))
  const unknown = wanted.filter((name) => !chosen.some((row) => row[0] === name || row[6] === name))
  if (unknown.length) throw new Error('no red check is named ' + unknown.join(', '))
  return chosen
}
