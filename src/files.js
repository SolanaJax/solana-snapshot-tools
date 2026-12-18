import { isAddress } from '@solana/kit'

const OWNER_NAMES = ['owner', 'wallet', 'address', 'holder', 'recipient', 'account']
const CSV_SPECIAL = /[",\n\r]/

const escapeCell = (value) => {
  const text = String(value ?? '')

  return CSV_SPECIAL.test(text) ? `"${ text.replace(/"/g, '""') }"` : text
}

export const toCsv = ({ columns, rows }) => [columns, ...rows]
  .map((row) => row.map(escapeCell).join(','))
  .join('\n') + '\n'

export const toJson = ({ columns, rows }) => {
  const objects = rows.map((row) => {
    const entries = columns.map((column, i) => [column, row[i]])

    return Object.fromEntries(entries)
  })

  return JSON.stringify(objects, null, 2)
}

export const download = (name, text, type) => {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const link = Object.assign(document.createElement('a'), { href: url, download: name })

  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

const parseCsvLine = (line, delimiter) => {
  const cells = []
  let cell = ''
  let quoted = false

  for (let i = 0; i < line.length; i += 1) {
    const char = line[i]

    if (quoted && char === '"' && line[i + 1] === '"') {
      cell += '"'
      i += 1
    } else if (char === '"') {
      quoted = !quoted
    } else if (char === delimiter && !quoted) {
      cells.push(cell.trim())
      cell = ''
    } else {
      cell += char
    }
  }

  return [...cells, cell.trim()]
}

const splitLine = (line) => {
  const delimiter = [',', '\t', ';'].find((separator) => line.includes(separator))

  return delimiter ? parseCsvLine(line, delimiter) : line.trim().split(/\s+/)
}

const unnamedColumns = (width) => Array.from({ length: width }, (_, i) => {
  if (i === 0) return 'owner'

  if (width === 2) return 'amount'

  return `column ${ i + 1 }`
})

const fromCells = (cellRows) => {
  const [first = []] = cellRows
  const hasHeader = first.length > 0 && !isAddress(first[0])
  const width = cellRows.reduce((max, row) => Math.max(max, row.length), 0)
  const names = hasHeader ? first.map((name) => name.trim()) : unnamedColumns(width)
  const rows = hasHeader ? cellRows.slice(1) : cellRows

  if (new Set(names).size !== names.length) {
    throw new Error('Give each column a different name.')
  }

  return { names, records: rows }
}

const fromJson = (data) => {
  if (!Array.isArray(data)) throw new Error('A JSON list must be an array of addresses or rows.')

  if (data.every((item) => typeof item === 'string')) {
    return { names: ['owner'], records: data.map((item) => [item]) }
  }

  const names = [...new Set(data.flatMap((item) => Object.keys(item ?? {})))]

  return {
    names,
    records: data.map((item) => names.map((name) => String(item?.[name] ?? '')))
  }
}

const exactNumber = (_, value, context) => {
  const decimal = typeof value === 'number' && /^\d+(\.\d+)?$/.test(context?.source)

  return decimal ? context.source : value
}

const looksLikeJson = (text) => /^[[{]/.test(text.trim())

export const parseList = (text) => {
  const table = looksLikeJson(text)
    ? fromJson(JSON.parse(text, exactNumber))
    : fromCells(text.split(/\r?\n/).filter((line) => line.trim()).map(splitLine))

  const { names, records } = table
  const isOwner = (name) => OWNER_NAMES.includes(name.toLowerCase())
  const ownerIndex = Math.max(names.findIndex(isOwner), 0)
  const columns = names.filter((_, i) => i !== ownerIndex)
  const rows = []
  const invalid = []

  records.forEach((record) => {
    const owner = (record[ownerIndex] ?? '').trim()

    if (isAddress(owner)) {
      const entries = names
        .map((name, i) => [name, record[i] ?? ''])
        .filter((_, i) => i !== ownerIndex)

      rows.push({ owner, values: Object.fromEntries(entries) })
    } else {
      invalid.push(owner)
    }
  })

  return { columns, rows, invalid }
}
