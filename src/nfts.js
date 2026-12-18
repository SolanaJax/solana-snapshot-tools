const PAGE_SIZE = 1000
const SKIPPED_INTERFACES = ['FungibleAsset', 'FungibleToken', 'MplCoreCollection']

export const SOURCES = {
  collection: {
    label: 'Collection',
    method: 'getAssetsByGroup',
    params: (address) => ({ groupKey: 'collection', groupValue: address })
  },
  creator: {
    label: 'Creator',
    method: 'getAssetsByCreator',
    params: (address) => ({ creatorAddress: address, onlyVerified: true })
  }
}

const isNft = (asset) => !asset.burnt && !SKIPPED_INTERFACES.includes(asset.interface)

const nameOf = (asset) => String(asset?.content?.metadata?.name ?? '').trim() || null

const collectionOf = (asset) => asset?.grouping
  ?.find((group) => group.group_key === 'collection')
  ?.group_value

const verifiedCreatorOf = (asset) => asset?.creators?.find((creator) => creator.verified)?.address

const fetchPage = (helius, kind, address, page, limit) => {
  const { method, params } = SOURCES[kind]

  return helius.call(method, {
    ...params(address),
    page,
    limit,
    sortBy: { sortBy: 'id', sortDirection: 'asc' }
  })
}

const hasAssets = async (helius, kind, address) => {
  const result = await fetchPage(helius, kind, address, 1, 1)

  return (result?.items?.length ?? 0) > 0
}

const collectionSource = async (helius, address) => {
  const asset = await helius.getAsset(address)

  return { kind: 'collection', address, name: nameOf(asset) }
}

export const findSource = async (helius, address, kind = 'auto') => {
  if (kind !== 'auto') return { kind, address, name: null }

  const asset = await helius.getAsset(address)
  const parent = collectionOf(asset)

  if (asset?.interface === 'MplCoreCollection') {
    return { kind: 'collection', address, name: nameOf(asset) }
  }

  if (parent) return collectionSource(helius, parent)

  const candidates = [
    { kind: 'collection', address, name: nameOf(asset) },
    { kind: 'creator', address, name: null },
    { kind: 'creator', address: verifiedCreatorOf(asset), name: null }
  ].filter((candidate) => candidate.address)

  for (const candidate of candidates) {
    if (await hasAssets(helius, candidate.kind, candidate.address)) return candidate
  }

  return null
}

export const loadNfts = async (helius, source, onProgress) => {
  const nfts = []

  for (let page = 1; ; page += 1) {
    const result = await fetchPage(helius, source.kind, source.address, page, PAGE_SIZE)
    const assets = result?.items ?? []

    const found = assets
      .filter(isNft)
      .map((asset) => ({ mint: asset.id, owner: asset.ownership.owner }))

    nfts.push(...found)
    onProgress(nfts.length)

    if (assets.length < PAGE_SIZE) return nfts
  }
}
