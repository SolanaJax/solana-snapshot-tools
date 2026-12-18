import { isOffCurveAddress } from '@solana/kit'
import { formatUnits } from './units.js'

const byTotal = (a, b) => b.total - a.total || a.owner.localeCompare(b.owner)

const byAmount = (a, b) => {
  if (a.amount === b.amount) return a.owner.localeCompare(b.owner)

  return b.amount > a.amount ? 1 : -1
}

export const excluder = ({ programs, addresses }) => {
  const listed = new Set(addresses)
  const offCurve = new Map()

  const isProgramOwned = (owner) => {
    if (!offCurve.has(owner)) offCurve.set(owner, isOffCurveAddress(owner))

    return offCurve.get(owner)
  }

  return (owner) => listed.has(owner) || (programs && isProgramOwned(owner))
}

export const uniqueLabels = (labels) => {
  const seen = new Set(['owner', 'total'])

  return labels.map((label) => {
    let name = label
    let suffix = 2

    while (seen.has(name)) {
      name = `${ label } (${ suffix })`
      suffix += 1
    }

    seen.add(name)

    return name
  })
}

const countHolders = (sets, isExcluded) => {
  const rows = new Map()

  sets.forEach((set, index) => {
    for (const { owner } of set.nfts) {
      if (isExcluded(owner)) continue

      const row = rows.get(owner) ?? { owner, counts: sets.map(() => 0), total: 0 }

      row.counts[index] += 1
      row.total += 1
      rows.set(owner, row)
    }
  })

  return [...rows.values()]
}

const keptHolders = (sets, { isExcluded, minCount }) => countHolders(sets, isExcluded)
  .filter((row) => row.total >= minCount)
  .sort(byTotal)

const holdersTable = (sets, filters) => {
  const labels = uniqueLabels(sets.map((set) => set.label))
  const withTotal = sets.length > 1

  const rows = keptHolders(sets, filters).map((row) => [
    row.owner,
    ...row.counts,
    ...(withTotal ? [row.total] : [])
  ])

  return { columns: ['owner', ...labels, ...(withTotal ? ['total'] : [])], rows }
}

const raffleTable = (sets, filters) => {
  const labels = uniqueLabels(sets.map((set) => set.label))
  const kept = new Set(keptHolders(sets, filters).map((row) => row.owner))

  const rows = sets.flatMap((set, index) => set.nfts
    .filter((nft) => kept.has(nft.owner))
    .map((nft) => [nft.owner, nft.mint, labels[index]]))

  return { columns: ['owner', 'mint', 'collection'], rows }
}

const hashlistTable = (sets) => {
  const labels = uniqueLabels(sets.map((set) => set.label))
  const rows = sets.flatMap((set, index) => set.nfts.map((nft) => [nft.mint, labels[index]]))

  return { columns: ['mint', 'collection'], rows }
}

export const NFT_VIEWS = {
  holders: { label: 'One row per wallet, with NFT counts', table: holdersTable },
  raffle: { label: 'One row per NFT (a wallet with 3 NFTs is listed 3 times)', table: raffleTable },
  hashlist: { label: 'Mint list (hashlist)', table: hashlistTable }
}

export const tokenTable = (holders, { isExcluded, min, max, top }, decimals) => {
  const inRange = ({ owner, amount }) => {
    const aboveMin = min === null || amount >= min
    const belowMax = max === null || amount <= max

    return !isExcluded(owner) && aboveMin && belowMax
  }

  const kept = holders.filter(inRange).sort(byAmount)
  const limited = top ? kept.slice(0, top) : kept

  return {
    columns: ['owner', 'balance'],
    rows: limited.map(({ owner, amount }) => [owner, formatUnits(amount, decimals)]),
    total: limited.reduce((sum, { amount }) => sum + amount, 0n)
  }
}
