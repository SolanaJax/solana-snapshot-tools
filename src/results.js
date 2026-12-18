import { isAddress } from '@solana/kit'
import { $, button, count, el } from './dom.js'
import { download, toCsv, toJson } from './files.js'
import { excluder } from './holders.js'

const PREVIEW_ROWS = 100
const ADDRESS_COLUMNS = ['owner', 'mint', 'signature']

const cellClass = (column) => (ADDRESS_COLUMNS.includes(column) ? 'address' : '')

const tableNode = ({ columns, rows }) => {
  const head = el('tr', {}, columns.map((column) => el('th', { text: column })))

  const body = rows.slice(0, PREVIEW_ROWS).map((row) => el('tr', {}, row.map((cell, i) => {
    return el('td', { className: cellClass(columns[i]), text: String(cell) })
  })))

  return el('div', { className: 'table-wrap' }, [
    el('table', {}, [el('thead', {}, [head]), el('tbody', {}, body)])
  ])
}

export const renderTable = (container, table) => {
  const more = table.rows.length > PREVIEW_ROWS
  const note = more ? `Showing the first ${ PREVIEW_ROWS } rows. Downloads have all of them.` : ''

  container.replaceChildren(el('p', { className: 'hint', text: note }), tableNode(table))
}

export const downloadButtons = (table, name) => [
  button('Download CSV', () => download(`${ name }.csv`, toCsv(table), 'text/csv')),
  button('Download JSON', () => download(`${ name }.json`, toJson(table), 'application/json'))
]

export const renderResult = (container, { table, name, summary, actions = [] }) => {
  const status = el('p', { className: 'status', text: '' })
  const preview = el('div')

  const copy = async () => {
    const text = table.rows.map((row) => row[0]).join('\n')

    try {
      await navigator.clipboard.writeText(text)
      status.textContent = `Copied ${ count(table.rows.length) } addresses.`
    } catch {
      status.textContent = 'Could not copy addresses. Check clipboard access or download the list.'
    }
  }

  container.replaceChildren(
    el('p', { text: summary }),
    el('div', { className: 'row' }, [
      ...downloadButtons(table, name),
      button('Copy addresses', copy),
      ...actions
    ]),
    status,
    preview
  )

  renderTable(preview, table)
  container.hidden = false
}

export const exclusionNote = (invalid) => invalid
  ? ` ${ invalid } of the addresses to leave out are not valid.`
  : ''

export const readExclusions = (prefix) => {
  const words = $(`#${ prefix }-exclude`).value.split(/[\s,;]+/).filter(Boolean)
  const addresses = words.filter((word) => isAddress(word))

  return {
    isExcluded: excluder({ programs: $(`#${ prefix }-programs`).checked, addresses }),
    invalid: words.length - addresses.length
  }
}
