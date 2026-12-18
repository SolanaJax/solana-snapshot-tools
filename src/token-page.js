import { address, isAddress } from '@solana/kit'
import { TOKEN_PROGRAM_ADDRESS } from '@solana-program/token-2022'
import { $, busy, button, count, infoTable, setStatus } from './dom.js'
import { errorText } from './errors.js'
import { tokenTable } from './holders.js'
import { exclusionNote, readExclusions, renderResult } from './results.js'
import { loadMint, loadTokenHolders } from './tokens.js'
import { formatUnits, parseDecimal } from './units.js'

const state = { mint: null, holders: [] }

const amount = (value, decimals) => formatUnits(value, decimals, { grouping: true })

export const programLabel = (program) => program === TOKEN_PROGRAM_ADDRESS
  ? 'Classic SPL'
  : 'Token-2022'

export const tokenLabel = (mint) => mint.symbol || mint.name || mint.address

const fractionOf = (text) => {
  const [base, exponent = '0'] = text.split('e')
  const digits = base.split('.')[1]?.length ?? 0
  const scale = digits - Number(exponent)
  const value = parseDecimal(base, digits)

  if (value === null) return null

  return {
    numerator: value * 10n ** BigInt(Math.max(-scale, 0)),
    denominator: 10n ** BigInt(Math.max(scale, 0))
  }
}

const readLimit = (selector, minimum) => {
  const text = $(selector).value.trim()
  const { decimals, price } = state.mint

  if (!text) return { value: null }

  const usd = $('#token-unit').value === 'usd'
  const input = (usd ? text.replace(/\$/g, '') : text).replace(/[,\s_]/g, '')

  if (!/^[\d.]+$/.test(input)) return { error: true }

  const limit = fractionOf(input)
  const unit = fractionOf(String(usd ? price : 1))

  if (!limit || !unit?.numerator) return { error: true }

  const numerator = limit.numerator * unit.denominator * 10n ** BigInt(decimals)
  const denominator = limit.denominator * unit.numerator
  const roundUp = minimum && numerator % denominator !== 0n

  return { value: numerator / denominator + (roundUp ? 1n : 0n) }
}

const renderInfo = () => {
  const { mint, holders } = state
  const price = mint.price
    ? `$${ mint.price.toLocaleString('en-US', { maximumFractionDigits: 8 }) }`
    : 'Unknown'

  $('#token-info').replaceChildren(infoTable([
    ['Token', mint.name ? `${ mint.name } (${ mint.symbol ?? '' })` : mint.address],
    ['Address', mint.address, 'address'],
    ['Program', programLabel(mint.program)],
    ['Supply', amount(mint.supply, mint.decimals)],
    ['Price', price],
    ['Wallets holding it', count(holders.length)]
  ]))

  $('#token-info').hidden = false
  $('#token-unit').querySelector('[value="usd"]').disabled = !mint.price

  if (!mint.price) $('#token-unit').value = 'tokens'
}

const render = (app) => {
  const { mint, holders } = state
  const min = readLimit('#token-min', true)
  const max = readLimit('#token-max', false)
  const topText = $('#token-top').value
  const top = topText ? Number(topText) : null
  const invalidTop = top !== null && (!Number.isInteger(top) || top < 1)

  if (min.error || max.error || invalidTop) {
    const message = invalidTop
      ? 'Enter a whole number above 0 for the biggest holders.'
      : 'Min and max must be numbers.'

    $('#token-result').hidden = true

    return setStatus('#token-status', message, 'error')
  }

  setStatus('#token-status', '')

  const { isExcluded, invalid } = readExclusions('token')
  const filters = { isExcluded, min: min.value, max: max.value, top }
  const table = tokenTable(holders, filters, mint.decimals)
  const held = `${ amount(table.total, mint.decimals) } ${ tokenLabel(mint) }`

  renderResult($('#token-result'), {
    table,
    name: `${ tokenLabel(mint).toLowerCase().replace(/[^a-z0-9]+/g, '-') }-holders`,
    summary: `${ count(table.rows.length) } wallets holding ${ held }.${ exclusionNote(invalid) }`,
    actions: [button('Use for airdrop', () => app.useList(table, `${ tokenLabel(mint) } holders`))]
  })
}

const load = async (app, text) => {
  if (!app.client) return setStatus('#token-status', app.noHelius, 'error')

  Object.assign(state, { mint: null, holders: [] })
  $('#token-info').hidden = true
  $('#token-options').hidden = true
  $('#token-result').hidden = true

  if (!isAddress(text)) return setStatus('#token-status', 'This is not a Solana address.', 'error')

  await busy($('#tab-token'), async () => {
    try {
      setStatus('#token-status', 'Loading the token...')

      const mint = await loadMint(app.client.rpc, app.helius, address(text))

      const holders = await loadTokenHolders(app.helius, mint.address, (accounts) => {
        setStatus('#token-status', `Loading token accounts: ${ count(accounts) }...`)
      })

      Object.assign(state, { mint, holders })
      setStatus('#token-status', '')
    } catch (error) {
      setStatus('#token-status', errorText(error), 'error')
    }
  })

  if (!state.mint) return

  renderInfo()
  $('#token-options').hidden = false
  render(app)
}

export const setupTokenPage = (app) => {
  $('#token-form').addEventListener('submit', (event) => {
    event.preventDefault()
    load(app, $('#token-mint').value.trim())
  })

  $('#token-options').addEventListener('input', () => {
    if (state.mint) render(app)
  })
}
