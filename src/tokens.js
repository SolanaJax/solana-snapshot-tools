import { TOKEN_2022_PROGRAM_ADDRESS, TOKEN_PROGRAM_ADDRESS } from '@solana-program/token-2022'

const PAGE_SIZE = 1000
const PROGRAMS = [TOKEN_PROGRAM_ADDRESS, TOKEN_2022_PROGRAM_ADDRESS]

const metadataOf = (asset) => {
  const { metadata = {} } = asset?.content ?? {}
  const { symbol, price_info: price } = asset?.token_info ?? {}

  const usd = Number(price?.price_per_token)

  return {
    name: String(metadata.name ?? '').trim() || null,
    symbol: String(metadata.symbol ?? symbol ?? '').trim() || null,
    price: Number.isFinite(usd) && usd > 0 ? usd : null
  }
}

const optionalAsset = (helius, mint) => helius.getAsset(mint).catch(() => null)

export const loadMint = async (rpc, helius, mint) => {
  const [{ value: account }, asset] = await Promise.all([
    rpc.getAccountInfo(mint, { encoding: 'jsonParsed' }).send(),
    optionalAsset(helius, mint)
  ])

  const parsed = account?.data?.parsed
  const isMint = PROGRAMS.includes(account?.owner) && parsed?.type === 'mint'

  if (!isMint) throw new Error('This address is not a token mint on this network.')

  const { decimals, supply, extensions = [] } = parsed.info

  return {
    address: mint,
    program: account.owner,
    decimals,
    supply: BigInt(supply),
    extensions: extensions.map((item) => item.extension),
    ...metadataOf(asset)
  }
}

export const loadTokenHolders = async (helius, mint, onProgress) => {
  const balances = new Map()
  let cursor
  let accounts = 0

  for (;;) {
    const result = await helius.call('getTokenAccounts', {
      mint,
      limit: PAGE_SIZE,
      ...(cursor ? { cursor } : {})
    })

    const page = result?.token_accounts ?? []

    page.forEach(({ owner, amount }) => {
      const value = BigInt(amount ?? 0)

      if (value > 0n) balances.set(owner, (balances.get(owner) ?? 0n) + value)
    })

    accounts += page.length
    cursor = result?.cursor
    onProgress(accounts)

    if (!page.length || !cursor) break
  }

  return [...balances].map(([owner, amount]) => ({ owner, amount }))
}
