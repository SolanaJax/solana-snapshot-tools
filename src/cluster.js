import { createClient } from '@solana/kit'
import { solanaRpc } from '@solana/kit-plugin-rpc'
import { walletSigner } from '@solana/kit-plugin-wallet'
import { MICRO_LAMPORTS_PER_CU } from '../config.js'

export const CLUSTERS = {
  mainnet: {
    label: 'Mainnet',
    chain: 'solana:mainnet',
    helius: 'https://mainnet.helius-rpc.com/',
    explorer: ''
  },
  devnet: {
    label: 'Devnet (test network)',
    chain: 'solana:devnet',
    helius: 'https://devnet.helius-rpc.com/',
    explorer: '?cluster=devnet'
  }
}

export const heliusUrl = (cluster, key) => {
  return `${ CLUSTERS[cluster].helius }?api-key=${ encodeURIComponent(key) }`
}

export const explorerUrl = (cluster, path) => {
  return `https://explorer.solana.com/${ path }${ CLUSTERS[cluster].explorer }`
}

export const createWalletClient = (cluster, rpcUrl) => createClient()
  .use(walletSigner({ chain: CLUSTERS[cluster].chain }))
  .use(solanaRpc({
    rpcUrl,
    transactionConfig: { version: 0, microLamportsPerComputeUnit: MICRO_LAMPORTS_PER_CU }
  }))
