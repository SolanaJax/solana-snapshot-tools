import { isAddress } from '@solana/kit'
import { COLLECTIONS } from './collections.js'
import { $, busy, button, count, el, option, setStatus, short } from './dom.js'
import { errorText } from './errors.js'
import { NFT_VIEWS } from './holders.js'
import { findSource, loadNfts, SOURCES } from './nfts.js'
import { exclusionNote, readExclusions, renderResult } from './results.js'

const sets = []

const NO_NFTS = 'No NFTs found for this address on this network.'

const slug = (text) => text.toLowerCase()
  .replace(/[^a-z0-9]+/g, '-')
  .replace(/^-|-$/g, '') || 'nfts'

const isKnown = (address) => sets.some((set) => set.address === address)

const summaryOf = (view, table, left) => {
  const leftOut = left ? ` Left out ${ count(left) } addresses.` : ''

  const size = count(table.rows.length)

  if (view === 'hashlist') return `${ size } NFTs.`

  if (view === 'holders') return `${ size } wallets.${ leftOut }`

  const wallets = new Set(table.rows.map(([owner]) => owner))

  return `${ size } NFTs held by ${ count(wallets.size) } wallets.${ leftOut }`
}

const leftOutCount = (isExcluded) => {
  const owners = new Set(sets.flatMap((set) => set.nfts.map((nft) => nft.owner)))

  return [...owners].filter(isExcluded).length
}

const renderSets = (app) => {
  const remove = (set) => {
    sets.splice(sets.indexOf(set), 1)
    render(app)
  }

  const rows = sets.map((set) => {
    const type = SOURCES[set.kind].label.toLowerCase()
    const source = `${ set.label }: ${ type } ${ short(set.address) }`
    const text = `${ source }, ${ count(set.nfts.length) } NFTs`

    return el('div', { className: 'row' }, [
      el('span', { text }),
      button('Remove', () => remove(set))
    ])
  })

  $('#nft-sets').replaceChildren(el('h3', { text: 'Added' }), ...rows)
}

const render = (app) => {
  const empty = !sets.length

  $('#nft-sets').hidden = empty
  $('#nft-options').hidden = empty
  $('#nft-result').hidden = empty

  if (empty) return

  renderSets(app)

  const { isExcluded, invalid } = readExclusions('nft')
  const minCount = Math.max(1, Math.floor(Number($('#nft-min').value)) || 1)
  const view = $('#nft-view').value
  const table = NFT_VIEWS[view].table(sets, { isExcluded, minCount })
  const left = view === 'hashlist' ? 0 : leftOutCount(isExcluded)
  const useForAirdrop = button('Use for airdrop', () => app.useList(table, 'NFT holders'))

  renderResult($('#nft-result'), {
    table,
    name: `${ slug(sets.map((set) => set.label).join(' ')) }-${ view }`,
    summary: summaryOf(view, table, left) + exclusionNote(invalid),
    actions: view === 'holders' ? [useForAirdrop] : []
  })
}

const add = async (app, address, kind, name) => {
  const fail = (message) => setStatus('#nft-status', message, 'error')

  if (!app.helius) return fail(app.noHelius)

  if (!isAddress(address)) return fail('This is not a Solana address.')

  if (isKnown(address)) return fail('This one is already added.')

  await busy($('#tab-nft'), async () => {
    try {
      setStatus('#nft-status', 'Looking up the address...')

      const source = await findSource(app.helius, address, kind)

      if (!source) return fail(NO_NFTS)

      if (isKnown(source.address)) return fail('This collection is already added.')

      const nfts = await loadNfts(app.helius, source, (found) => {
        setStatus('#nft-status', `Loading NFTs: ${ count(found) }...`)
      })

      if (!nfts.length) return fail(NO_NFTS)

      const label = name || source.name || short(source.address)

      sets.push({ ...source, label, nfts })
      setStatus('#nft-status', `Added ${ label }: ${ count(nfts.length) } NFTs.`, 'done')
      $('#nft-address').value = ''
    } catch (error) {
      setStatus('#nft-status', errorText(error), 'error')
    }
  })

  render(app)
}

export const setupNftPage = (app) => {
  const presets = $('#nft-presets')
  const views = Object.entries(NFT_VIEWS).map(([value, { label }]) => option(value, label))

  $('#nft-view').replaceChildren(...views)
  presets.append(...COLLECTIONS.map((preset) => option(preset.address, preset.name)))
  presets.hidden = app.cluster !== 'mainnet'

  presets.addEventListener('change', () => {
    const preset = COLLECTIONS.find((item) => item.address === presets.value)

    presets.value = ''

    if (preset) add(app, preset.address, 'auto', preset.name)
  })

  $('#nft-form').addEventListener('submit', (event) => {
    event.preventDefault()
    add(app, $('#nft-address').value.trim(), $('#nft-kind').value, null)
  })

  $('#nft-options').addEventListener('input', () => render(app))
}
