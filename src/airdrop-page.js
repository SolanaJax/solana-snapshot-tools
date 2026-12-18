import { address, isAddress, isOffCurveAddress } from '@solana/kit'
import {
  TOKEN_2022_PROGRAM_ADDRESS,
  TOKEN_PROGRAM_ADDRESS
} from '@solana-program/token-2022'
import {
  ataOf,
  blockedReason,
  createJob,
  estimateCost,
  progressOf,
  resultTable,
  retryFailed,
  runJob,
  tokenBalance,
  TRANSACTIONS_PER_APPROVAL
} from './airdrop.js'
import {
  computeAmounts,
  MULTIPLIER_DECIMALS,
  parseMultiplier,
  parseValue,
  prepareList
} from './amounts.js'
import { CLUSTERS } from './cluster.js'
import {
  $,
  busy,
  button,
  count,
  el,
  infoTable,
  option,
  setStatus,
  short,
  store,
  stored
} from './dom.js'
import { errorText } from './errors.js'
import { parseList } from './files.js'
import { downloadButtons, renderTable } from './results.js'
import { programLabel, tokenLabel } from './token-page.js'
import { loadMint } from './tokens.js'
import { formatUnits, toBaseUnits } from './units.js'

const JOB_KEY = 'airdropJob'
const SOL_DECIMALS = 9
const NO_WALLET = 'Connect a wallet first.'
const CHECKING = 'Checking token accounts and balances...'
const SAVE_ERROR = 'Could not save progress. Free up browser storage before continuing.'

const readJob = () => {
  try {
    const job = JSON.parse(stored(JOB_KEY))

    return job?.version === 1 ? job : null
  } catch {
    return null
  }
}

const state = {
  list: null,
  listVersion: 0,
  reviewVersion: 0,
  mint: null,
  rules: [],
  review: null,
  job: readJob(),
  running: false,
  stopping: false,
  saveFailed: false
}

const tokens = (amount, mint) => {
  const value = formatUnits(amount, mint.decimals, { grouping: true })

  return `${ value } ${ tokenLabel(mint) }`
}

const sol = (lamports) => `${ formatUnits(lamports, SOL_DECIMALS, { grouping: true }) } SOL`

const saveJob = () => {
  try {
    const value = state.job ? JSON.stringify(state.job) : null

    state.saveFailed = !store(JOB_KEY, value)
  } catch {
    state.saveFailed = true
  }
}

const saveProgress = () => {
  saveJob()

  if (state.saveFailed) throw new Error(SAVE_ERROR)
}

const hideReview = () => {
  state.reviewVersion += 1
  state.review = null
  $('#drop-review').hidden = true

  if ($('#drop-token-status').textContent === CHECKING) setStatus('#drop-token-status', '')
}

const fromTable = ({ columns, rows }) => {
  const names = columns.slice(1)

  return {
    columns: names,
    invalid: [],
    rows: rows.map(([owner, ...cells]) => ({
      owner,
      values: Object.fromEntries(names.map((name, i) => [name, String(cells[i])]))
    }))
  }
}

const listNotes = (list, invalid) => [
  invalid.length && `${ count(invalid.length) } rows skipped because the address is invalid.`,
  list.duplicates && `${ count(list.duplicates) } repeated addresses merged into one row each.`,
  list.alreadySent && `${ count(list.alreadySent) } rows marked "sent" left out.`
].filter(Boolean)

const setList = (parsed, label) => {
  const list = prepareList(parsed)
  const found = `${ count(list.recipients.length) } wallets from ${ label }.`
  const how = list.numeric.includes('amount') ? 'column' : 'split'

  state.listVersion += 1
  state.list = list
  state.rules = []
  hideReview()

  $('#drop-how').value = how
  $('#drop-weight').value = ''
  renderAmountFields()

  if (how === 'column') $('#drop-column').value = 'amount'

  const message = [found, ...listNotes(list, parsed.invalid)].join(' ')

  setStatus('#list-status', message, list.recipients.length ? 'done' : 'error')
}

const renderRules = () => {
  const numeric = state.list?.numeric ?? []

  const field = (label, value, onInput) => {
    const input = el('input')

    input.value = value
    input.inputMode = 'decimal'

    input.addEventListener('input', () => {
      onInput(input.value.trim())
      hideReview()
    })

    return el('label', { text: label }, [input])
  }

  const remove = (index) => {
    state.rules.splice(index, 1)
    renderRules()
    hideReview()
  }

  const rows = state.rules.map((rule, index) => {
    const minimum = (column) => {
      const update = (value) => {
        rule.mins[column] = value
      }

      return field(`Min ${ column }`, rule.mins[column] ?? '', update)
    }

    const updateMultiplier = (value) => {
      rule.multiplier = value
    }

    const fields = [
      ...numeric.map(minimum),
      field('Multiplier', rule.multiplier, updateMultiplier),
      button('Remove', () => remove(index))
    ]

    return el('div', { className: 'rule' }, fields)
  })

  $('#drop-rules').replaceChildren(...rows)
}

const fillSelect = (select, entries) => {
  const current = select.value

  select.replaceChildren(...entries.map(([value, text]) => option(value, text)))

  if (entries.some(([value]) => value === current)) select.value = current
}

const renderAmountFields = () => {
  const numeric = state.list?.numeric ?? []
  const columns = numeric.map((column) => [column, column])

  $('#drop-how').querySelector('[value="column"]').disabled = !numeric.length

  if (!numeric.length && $('#drop-how').value === 'column') $('#drop-how').value = 'split'

  fillSelect($('#drop-weight'), [['', 'Each wallet the same'], ...columns])
  fillSelect($('#drop-column'), columns)

  const how = $('#drop-how').value
  const weightBy = $('#drop-weight').value
  const fromColumn = how === 'column'

  const each = weightBy ? `Amount for each 1 of ${ weightBy }` : 'Amount for each wallet'
  const label = how === 'split' ? 'Total to send' : each

  $('#drop-amount-label').textContent = label
  $('#drop-amount-field').hidden = fromColumn
  $('#drop-weight-field').hidden = fromColumn
  $('#drop-column-field').hidden = !fromColumn
  $('#drop-rules-field').hidden = fromColumn || !numeric.length
  renderRules()
}

const walletBalance = async (app, mint) => {
  const owner = app.connected()?.account.address

  if (!owner) return null

  const ata = await ataOf(mint, owner)

  return tokenBalance(app.client.rpc, ata)
}

const resetToken = () => {
  state.mint = null
  hideReview()
  setStatus('#drop-token-status', '')
}

const useToken = async (app, text) => {
  resetToken()

  if (!app.client) return setStatus('#drop-token-status', app.noHelius, 'error')

  if (!isAddress(text)) {
    return setStatus('#drop-token-status', 'This is not a Solana address.', 'error')
  }

  await busy($('#drop-token-form'), async () => {
    try {
      setStatus('#drop-token-status', 'Loading the token...')

      const mint = await loadMint(app.client.rpc, app.helius, address(text))
      const blocked = blockedReason(mint)

      if (blocked) return setStatus('#drop-token-status', blocked, 'error')

      const balance = await walletBalance(app, mint)
      const have = balance === null ? '' : ` You have ${ tokens(balance, mint) }.`
      const details = `${ programLabel(mint.program) }, ${ mint.decimals } decimals.`

      state.mint = mint
      setStatus('#drop-token-status', `${ tokenLabel(mint) }: ${ details }${ have }`, 'done')
    } catch (error) {
      setStatus('#drop-token-status', errorText(error), 'error')
    }
  })
}

const tokenNames = async (app, mints) => {
  try {
    const assets = await app.helius.call('getAssetBatch', { ids: mints })

    const entries = assets.filter(Boolean).map((asset) => [
      asset.id,
      asset.content?.metadata?.symbol
    ])

    return new Map(entries)
  } catch {
    return new Map()
  }
}

const isNftLike = (info) => info.tokenAmount.decimals === 0 && info.tokenAmount.amount === '1'

const loadWalletTokens = async (app) => {
  const owner = app.connected()?.account.address
  const select = $('#drop-wallet-tokens')

  select.hidden = true

  if (!owner) return

  const programs = [TOKEN_PROGRAM_ADDRESS, TOKEN_2022_PROGRAM_ADDRESS]

  const accountsFor = (programId) => app.client.rpc
    .getTokenAccountsByOwner(owner, { programId }, { encoding: 'jsonParsed' })
    .send()

  const lists = await Promise.all(programs.map(accountsFor))

  const hasBalance = (info) => info.tokenAmount.amount !== '0' && !isNftLike(info)

  const held = lists
    .flatMap(({ value }) => value.map(({ account }) => account.data.parsed.info))
    .filter(hasBalance)

  if (!held.length) return

  const names = await tokenNames(app, held.map((info) => info.mint))

  if (owner !== app.connected()?.account.address) return

  const entries = held.map((info) => {
    const name = names.get(info.mint) || short(info.mint)

    return option(info.mint, `${ name }: ${ info.tokenAmount.uiAmountString }`)
  })

  select.replaceChildren(option('', 'Tokens in your wallet'), ...entries)
  select.hidden = false
}

const readRule = (rule, numeric) => {
  const filled = numeric.filter((column) => String(rule.mins[column] ?? '').trim())
  const mins = filled.map((column) => [column, parseValue(rule.mins[column])])
  const multiplier = parseMultiplier(rule.multiplier)
  const broken = multiplier === null || mins.some(([, min]) => min === null)

  return broken ? null : { mins: Object.fromEntries(mins), multiplier }
}

const readRules = () => {
  const rules = state.rules.map((rule) => readRule(rule, state.list.numeric))

  return rules.includes(null) ? null : rules
}

const readSettings = (mint) => {
  const how = $('#drop-how').value

  if (how === 'column') return { how, column: $('#drop-column').value, rules: [] }

  const amount = toBaseUnits($('#drop-amount').value, mint.decimals)
  const rules = readRules()

  if (!amount) return { error: `Enter an amount above 0 with at most ${ mint.decimals } decimals.` }

  if (!rules) {
    const limit = `multipliers: at most ${ MULTIPLIER_DECIMALS } decimals`

    return { error: `Rule minimums and multipliers must be numbers (${ limit }).` }
  }

  return {
    how,
    amount,
    rules,
    weightBy: $('#drop-weight').value || null,
    stack: $('#drop-stack').checked
  }
}

const reviewProblem = (app) => {
  if (!app.client) return app.noHelius

  if (state.job) return 'Finish or clear the current airdrop first.'

  if (!state.list?.recipients.length) return 'Load a list of wallets first.'

  if (!state.mint) return 'Choose the token to send first.'

  if (!app.connected()) return NO_WALLET

  return null
}

const reviewRows = (app, review) => {
  const { mint, sending, total, cost, balance, lamports } = review
  const approvals = Math.ceil(cost.transactions / TRANSACTIONS_PER_APPROVAL)
  const tooLow = balance < total

  return [
    ['Token', `${ tokenLabel(mint) } (${ mint.address })`],
    ['Network', CLUSTERS[app.cluster].label],
    ['Wallets getting tokens', count(sending.length)],
    ['Total to send', tokens(total, mint)],
    ['Your balance', tokens(balance, mint), tooLow ? 'error' : ''],
    ['New token accounts', `${ count(cost.newAccounts) }, you pay the rent for each`],
    ['Transactions', `${ count(cost.transactions) }, about ${ count(approvals) } wallet approvals`],
    [
      'Estimated cost',
      `${ sol(cost.lamports) } (you have ${ sol(lamports) })`,
      lamports < cost.lamports ? 'error' : ''
    ]
  ]
}

const reviewNotes = (review) => [
  review.skipped && `${ count(review.skipped) } program-owned addresses skipped.`,
  review.zero && `${ count(review.zero) } wallets would get 0 and are skipped.`,
  review.mint.extensions.includes('transferFeeConfig')
    && 'This token has a transfer fee, so wallets get the amount minus the fee.'
].filter(Boolean)

const previewTable = (review) => {
  const withRules = review.rules.length > 0

  return {
    columns: ['owner', 'amount', ...(withRules ? ['multiplier'] : [])],
    rows: review.sending.map(({ owner, amount, multiplier }) => [
      owner,
      formatUnits(amount, review.mint.decimals),
      ...(withRules ? [formatUnits(multiplier, MULTIPLIER_DECIMALS)] : [])
    ])
  }
}

const renderReview = (app, review) => {
  const enough = review.balance >= review.total && review.lamports >= review.cost.lamports
  const start = button('Start airdrop', () => startJob(app))
  const preview = el('div')
  const table = previewTable(review)

  start.className = 'primary'
  start.disabled = !enough

  $('#drop-review').replaceChildren(
    el('h3', { text: 'Review' }),
    infoTable(reviewRows(app, review)),
    ...reviewNotes(review).map((text) => el('p', { className: 'hint', text })),
    el('div', { className: 'row' }, [start, ...downloadButtons(table, 'airdrop-preview')]),
    preview
  )

  renderTable(preview, table)
  $('#drop-review').hidden = false
}

const review = async (app) => {
  hideReview()

  const version = state.reviewVersion
  const problem = reviewProblem(app)

  if (problem) return setStatus('#drop-token-status', problem, 'error')

  const { mint } = state
  const settings = readSettings(mint)

  if (settings.error) return setStatus('#drop-token-status', settings.error, 'error')

  const skipPrograms = $('#drop-skip-programs').checked
  const isSkipped = (recipient) => skipPrograms && isOffCurveAddress(recipient.owner)
  const recipients = state.list.recipients.filter((recipient) => !isSkipped(recipient))
  const amounts = computeAmounts({ recipients, decimals: mint.decimals, ...settings })
  const sending = amounts.filter(({ amount }) => amount > 0n)
  const total = sending.reduce((sum, { amount }) => sum + amount, 0n)

  if (!sending.length) {
    return setStatus('#drop-token-status', 'No wallet would get anything.', 'error')
  }

  await busy($('#drop-form'), async () => {
    try {
      setStatus('#drop-token-status', CHECKING)

      const owner = app.connected().account.address

      const [cost, balance, { value: lamports }] = await Promise.all([
        estimateCost(app.client.rpc, mint, sending),
        walletBalance(app, mint),
        app.client.rpc.getBalance(owner).send()
      ])

      if (version !== state.reviewVersion) return

      state.review = {
        owner,
        mint,
        amounts,
        sending,
        total,
        cost,
        balance,
        lamports,
        rules: settings.rules,
        skipped: state.list.recipients.length - recipients.length,
        zero: amounts.length - sending.length
      }

      setStatus('#drop-token-status', '')
      renderReview(app, state.review)
    } catch (error) {
      if (version === state.reviewVersion) {
        setStatus('#drop-token-status', errorText(error), 'error')
      }
    }
  })
}

const run = async (app, retry = false) => {
  const { job } = state
  const signer = app.connected()?.signer

  if (job.cluster !== app.cluster) {
    const network = CLUSTERS[job.cluster].label

    const message = `This airdrop was started on ${ network }. Switch the network to continue.`

    return setStatus('#job-status', message, 'error')
  }

  if (!app.client) return setStatus('#job-status', app.noHelius, 'error')

  if (!signer) return setStatus('#job-status', NO_WALLET, 'error')

  if (signer.address !== job.sender) {
    const message = `Connect the wallet that started this airdrop: ${ job.sender }`

    return setStatus('#job-status', message, 'error')
  }

  if (retry) retryFailed(job)

  state.running = true
  state.stopping = false
  renderJob(app)
  setStatus('#job-status', 'Sending. Approve each group in your wallet and keep this tab open.')

  try {
    saveProgress()

    await runJob({
      rpc: app.client.rpc,
      signer,
      job,
      save: saveProgress,
      onUpdate: () => renderJob(app),
      shouldStop: () => state.stopping || app.connected()?.account.address !== job.sender
    })

    const counts = progressOf(job)
    const open = counts.waiting + counts.pending

    const text = open
      ? 'Paused. Press Continue to go on.'
      : `Done: ${ count(counts.sent) } sent, ${ count(counts.failed) } failed.`

    setStatus('#job-status', text, open ? '' : 'done')
  } catch (error) {
    const counts = progressOf(job)
    const open = counts.waiting + counts.pending
    const hint = open ? ' Press Continue to try again.' : ''

    setStatus('#job-status', errorText(error) + hint, 'error')
  } finally {
    state.running = false
    saveJob()
    renderJob(app)
  }
}

const startJob = (app) => {
  const { mint, sending, total, amounts, owner } = state.review

  if (owner !== app.connected()?.account.address) {
    hideReview()

    return setStatus('#drop-token-status', 'Wallet changed. Review again.', 'error')
  }

  const network = CLUSTERS[app.cluster].label
  const destination = `${ count(sending.length) } wallets on ${ network }`
  const question = `Send ${ tokens(total, mint) } to ${ destination }? This can't be undone.`

  if (!confirm(question)) return

  state.job = createJob({ cluster: app.cluster, sender: owner, mint, amounts })
  hideReview()
  run(app)
}

const clearJob = (app) => {
  const counts = progressOf(state.job)
  const open = counts.waiting + counts.pending
  const question = 'Clear this airdrop? Wallets still waiting won\'t get tokens. '
    + 'Download the result first if you need it.'

  if (open && !confirm(question)) return

  const previous = state.job

  state.job = null
  saveJob()

  if (state.saveFailed) {
    state.job = previous

    return setStatus('#job-status', 'Could not clear the saved airdrop.', 'error')
  }

  setStatus('#job-status', '')
  renderJob(app)
}

const jobActions = (app, counts) => {
  if (state.running) {
    return [button('Pause', () => {
      state.stopping = true
      setStatus('#job-status', 'Pausing after this group...')
    })]
  }

  return [
    counts.waiting + counts.pending > 0 && button('Continue', () => run(app)),
    counts.failed > 0 && button('Retry failed', () => run(app, true)),
    button('Clear', () => clearJob(app))
  ].filter(Boolean)
}

const renderJob = (app) => {
  const { job } = state

  $('#job').hidden = !job
  $('#drop-setup').hidden = Boolean(job)

  if (!job) return

  const counts = progressOf(job)
  const total = job.recipients.length - counts.skipped
  const progress = $('#job-progress')

  progress.max = Math.max(total, 1)
  progress.value = counts.sent + counts.failed

  $('#job-info').replaceChildren(
    infoTable([
      ['Token', `${ job.mint.symbol || '' } ${ job.mint.address }`.trim()],
      ['From', job.sender, 'address'],
      ['Network', CLUSTERS[job.cluster].label],
      ['Sent', `${ count(counts.sent) } of ${ count(total) } wallets`],
      ['Failed', count(counts.failed)],
      ['Waiting', count(counts.waiting + counts.pending)]
    ]),
    ...(state.saveFailed ? [el('p', { className: 'error', text: SAVE_ERROR })] : [])
  )

  $('#job-actions').replaceChildren(
    ...jobActions(app, counts),
    ...downloadButtons(resultTable(job), 'airdrop-result')
  )
}

const readList = async (source, label) => {
  state.listVersion += 1

  const version = state.listVersion

  state.list = null
  state.rules = []
  hideReview()
  renderAmountFields()

  try {
    const text = typeof source === 'string' ? source : await source.text()

    if (version !== state.listVersion) return

    setList(parseList(text), label)
  } catch (error) {
    if (version !== state.listVersion) return

    setStatus('#list-status', `Could not read ${ label }: ${ error.message }`, 'error')
  }
}

export const setupAirdropPage = (app) => {
  app.useList = (table, label) => {
    setList(fromTable(table), label)
    app.showTab('airdrop')
  }

  app.walletListeners.push(() => {
    hideReview()

    if (state.running && app.connected()?.account.address !== state.job.sender) {
      state.stopping = true
    }

    renderJob(app)
    loadWalletTokens(app).catch(() => null)
  })

  $('#list-file').addEventListener('change', () => {
    const [file] = $('#list-file').files

    if (!file) return

    $('#list-file').value = ''
    readList(file, file.name)
  })

  $('#list-use').addEventListener('click', () => {
    const text = $('#list-paste').value

    readList(text, 'the pasted list')
  })

  $('#drop-wallet-tokens').addEventListener('change', () => {
    const mint = $('#drop-wallet-tokens').value

    if (!mint) return

    $('#drop-mint').value = mint
    useToken(app, mint)
  })

  $('#drop-mint').addEventListener('input', () => {
    $('#drop-wallet-tokens').value = ''
    resetToken()
  })

  $('#drop-token-form').addEventListener('submit', (event) => {
    event.preventDefault()
    useToken(app, $('#drop-mint').value.trim())
  })

  $('#drop-add-rule').addEventListener('click', () => {
    state.rules.push({ mins: {}, multiplier: '2' })
    renderRules()
    hideReview()
  })

  $('#drop-form').addEventListener('change', (event) => {
    if (['drop-how', 'drop-weight'].includes(event.target.id)) renderAmountFields()
  })

  $('#drop-form').addEventListener('input', hideReview)

  $('#drop-form').addEventListener('submit', (event) => {
    event.preventDefault()
    review(app)
  })

  window.addEventListener('beforeunload', (event) => {
    if (state.running) event.preventDefault()
  })

  renderAmountFields()
  renderJob(app)
}
