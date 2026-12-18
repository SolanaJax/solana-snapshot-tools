import {
  createDefaultAuthorizationCache,
  createDefaultChainSelector,
  createDefaultWalletNotFoundHandler,
  registerMwa
} from '@solana-mobile/wallet-standard-mobile'
import { DEFAULT_CLUSTER, HELIUS_KEY } from '../config.js'
import { setupAirdropPage } from './airdrop-page.js'
import { CLUSTERS, createWalletClient, heliusUrl } from './cluster.js'
import { $, button, option, short, setStatus, store, stored } from './dom.js'
import { errorText } from './errors.js'
import { createHelius } from './helius.js'
import { setupNftPage } from './nft-page.js'
import { setupTokenPage } from './token-page.js'

const NO_HELIUS = 'Add a Helius API key in settings at the bottom first.'
const NO_WALLETS = 'No Solana wallet found. Install Phantom, Solflare or Backpack, '
  + 'or open this page in your wallet app. You only need a wallet for airdrops.'

const savedCluster = stored('cluster')
const cluster = CLUSTERS[savedCluster] ? savedCluster : DEFAULT_CLUSTER
const heliusKey = stored('heliusKey') || HELIUS_KEY

const app = {
  cluster,
  client: null,
  helius: null,
  noHelius: NO_HELIUS,
  connected: () => app.client?.wallet.getState().connected ?? null,
  walletListeners: [],
  showTab: () => {},
  useList: () => {}
}

const renderWallet = () => {
  const { wallets } = app.client.wallet.getState()
  const current = app.connected()

  const connect = (wallet) => app.client.wallet.connect(wallet)
    .catch((error) => setStatus('#wallet-status', errorText(error), 'error'))

  const buttons = current
    ? [button('Disconnect', () => app.client.wallet.disconnect())]
    : wallets.map((wallet) => button(`Connect ${ wallet.name }`, () => connect(wallet)))

  const disconnected = wallets.length ? '' : NO_WALLETS
  const status = current
    ? `Connected: ${ current.wallet.name }, ${ current.account.address }`
    : disconnected

  $('#wallets').replaceChildren(...buttons)
  setStatus('#wallet-status', status)
  app.walletListeners.forEach((listener) => {
    listener()
  })
}

const setupTabs = () => {
  const tabs = [...document.querySelectorAll('[data-tab]')]

  app.showTab = (name) => {
    tabs.forEach((tab) => {
      const selected = tab.dataset.tab === name

      tab.setAttribute('aria-selected', String(selected))
      $(`#tab-${ tab.dataset.tab }`).hidden = !selected
    })

    store('tab', name)
  }

  tabs.forEach((tab) => {
    tab.addEventListener('click', () => app.showTab(tab.dataset.tab))
  })

  const saved = stored('tab')
  const known = tabs.some((tab) => tab.dataset.tab === saved)

  app.showTab(known ? saved : 'nft')
}

const setupCluster = () => {
  const select = $('#cluster')
  const options = Object.entries(CLUSTERS).map(([value, { label }]) => option(value, label))

  select.replaceChildren(...options)
  select.value = cluster

  select.addEventListener('change', () => {
    const saved = store('cluster', select.value)

    select.value = cluster

    if (!saved) return setStatus('#wallet-status', 'Could not save the network.', 'error')

    location.reload()
  })
}

const setupSettings = () => {
  const saved = stored('heliusKey')
  const fallback = HELIUS_KEY ? 'Using the Helius key from config.js.' : 'No Helius key saved.'

  const save = (value) => {
    if (!store('heliusKey', value)) {
      return setStatus('#helius-current', 'Could not save the key in this browser.', 'error')
    }

    location.reload()
  }

  $('#helius-form').addEventListener('submit', (event) => {
    event.preventDefault()

    const value = $('#helius-key').value.trim()

    if (value) save(value)
  })

  $('#helius-reset').addEventListener('click', () => save(null))
  setStatus('#helius-current', saved ? `Using your Helius key ${ short(saved) }.` : fallback)
}

const start = async () => {
  registerMwa({
    appIdentity: { name: 'Solana Snapshot Tools', uri: location.origin, icon: 'icon.svg' },
    authorizationCache: createDefaultAuthorizationCache(),
    chains: Object.values(CLUSTERS).map(({ chain }) => chain),
    chainSelector: createDefaultChainSelector(),
    onWalletNotFound: createDefaultWalletNotFoundHandler()
  })

  setupCluster()
  setupSettings()
  setupTabs()

  if (heliusKey) {
    const url = heliusUrl(cluster, heliusKey)

    app.helius = createHelius(url)
    app.client = await createWalletClient(cluster, url)
  }

  setupNftPage(app)
  setupTokenPage(app)
  setupAirdropPage(app)

  if (!app.client) {
    setStatus('#wallet-status', NO_HELIUS)
    $('#settings').open = true

    return
  }

  app.client.wallet.subscribe(renderWallet)
  renderWallet()
}

start()
