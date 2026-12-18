import {
  appendTransactionMessageInstructions,
  compileTransaction,
  createTransactionMessage,
  estimateAndSetResourceLimitsFactory,
  estimateResourceLimitsFactory,
  fillTransactionMessageProvisoryResourceLimits,
  getBase64EncodedWireTransaction,
  getCompiledTransactionMessageDecoder,
  getSignatureFromTransaction,
  getTransactionMessageSize,
  getTransactionMessageSizeLimit,
  isSolanaError,
  pipe,
  SOLANA_ERROR__TRANSACTION__FAILED_WHEN_SIMULATING_TO_ESTIMATE_RESOURCE_LIMITS,
  setTransactionMessageComputeUnitPrice,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash
} from '@solana/kit'
import {
  findAssociatedTokenPda,
  getCreateAssociatedTokenIdempotentInstruction,
  getTransferCheckedInstruction,
  TOKEN_PROGRAM_ADDRESS
} from '@solana-program/token-2022'
import { MICRO_LAMPORTS_PER_CU } from '../config.js'
import { failureText } from './errors.js'
import { formatUnits } from './units.js'

const MAX_PER_TRANSACTION = 8
export const TRANSACTIONS_PER_APPROVAL = 10
const GROUP_SIZE = MAX_PER_TRANSACTION * TRANSACTIONS_PER_APPROVAL
const MAX_TRIES = 3
const POLL_MS = 2000
const ACCOUNTS_PER_CALL = 100
const PARALLEL_CALLS = 5
const BASE_FEE = 5000n
const COMPUTE_PER_TRANSFER = 30_000n

// Some wallets add their own instructions before signing, so batches leave room for them.
const SIZE_HEADROOM = 120

const TOKEN_ACCOUNT_SIZE = 165
const TOKEN_2022_ACCOUNT_SIZE = 170

const ACCOUNT_EXTENSION_BYTES = {
  transferFeeConfig: 12,
  transferHook: 5,
  pausableConfig: 4
}

const BLOCKED_EXTENSIONS = {
  nonTransferable: 'This token can\'t be transferred (non-transferable).',
  transferHook: 'Tokens with a transfer hook aren\'t supported.'
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const chunk = (items, size) => Array.from(
  { length: Math.ceil(items.length / size) },
  (_, i) => items.slice(i * size, (i + 1) * size)
)

const inBatches = async (items, size, task) => {
  const results = []

  for (const batch of chunk(items, size)) results.push(...await Promise.all(batch.map(task)))

  return results
}

const stringify = (value) => JSON.stringify(
  value,
  (_, item) => typeof item === 'bigint' ? item.toString() : item
)

export const blockedReason = (mint) => {
  const blocked = mint.extensions.find((name) => BLOCKED_EXTENSIONS[name])

  return blocked ? BLOCKED_EXTENSIONS[blocked] : null
}

const tokenAccountSize = (mint) => {
  if (mint.program === TOKEN_PROGRAM_ADDRESS) return TOKEN_ACCOUNT_SIZE

  return mint.extensions.reduce(
    (size, name) => size + (ACCOUNT_EXTENSION_BYTES[name] ?? 0),
    TOKEN_2022_ACCOUNT_SIZE
  )
}

export const ataOf = async (mint, owner) => {
  const [ata] = await findAssociatedTokenPda({
    owner,
    mint: mint.address,
    tokenProgram: mint.program
  })

  return ata
}

const accountsExist = async (rpc, addresses) => {
  const fetchPage = async (page) => {
    const options = { encoding: 'base64', dataSlice: { offset: 0, length: 0 } }
    const { value } = await rpc.getMultipleAccounts(page, options).send()

    return value.map(Boolean)
  }

  const pages = await inBatches(chunk(addresses, ACCOUNTS_PER_CALL), PARALLEL_CALLS, fetchPage)

  return pages.flat()
}

const priorityFeePerTransaction = () => {
  const units = COMPUTE_PER_TRANSFER * BigInt(MAX_PER_TRANSACTION)

  return BigInt(MICRO_LAMPORTS_PER_CU) * units / 1_000_000n
}

const costOf = (exists, rent) => {
  const newAccounts = exists.filter((found) => !found).length
  const transactions = Math.ceil(exists.length / MAX_PER_TRANSACTION)
  const fees = BigInt(transactions) * (BASE_FEE + priorityFeePerTransaction())

  return { newAccounts, transactions, lamports: BigInt(newAccounts) * rent + fees }
}

export const estimateCost = async (rpc, mint, amounts) => {
  const atas = await Promise.all(amounts.map(({ owner }) => ataOf(mint, owner)))
  const exists = await accountsExist(rpc, atas)
  const rent = await rpc.getMinimumBalanceForRentExemption(BigInt(tokenAccountSize(mint))).send()

  return costOf(exists, rent)
}

export const createJob = ({ cluster, sender, mint, amounts }) => ({
  version: 1,
  cluster,
  sender,
  createdAt: Date.now(),
  mint: {
    address: mint.address,
    program: mint.program,
    decimals: mint.decimals,
    symbol: mint.symbol,
    extensions: mint.extensions
  },
  recipients: amounts.map(({ owner, amount }) => ({
    owner,
    amount: amount.toString(),
    status: amount > 0n ? 'waiting' : 'skipped',
    error: amount > 0n ? '' : 'Amount is 0',
    tx: null,
    tries: 0
  })),
  txs: []
})

export const progressOf = (job) => {
  const counts = { waiting: 0, pending: 0, sent: 0, failed: 0, skipped: 0 }

  job.recipients.forEach((recipient) => {
    counts[recipient.status] += 1
  })

  return counts
}

export const retryFailed = (job) => {
  job.recipients
    .filter((recipient) => recipient.status === 'failed')
    .forEach((recipient) => {
      Object.assign(recipient, { status: 'waiting', error: '', tx: null, tries: 0 })
    })
}

export const resultTable = (job) => ({
  columns: ['owner', 'amount', 'status', 'signature', 'error'],
  rows: job.recipients.map((recipient) => [
    recipient.owner,
    formatUnits(BigInt(recipient.amount), job.mint.decimals),
    recipient.status,
    recipient.tx === null ? '' : job.txs[recipient.tx].signature,
    recipient.error
  ])
})

const instructionsFor = (context, recipient, ata, exists) => {
  const { signer, mint, source } = context
  const program = { programAddress: mint.program }

  const create = getCreateAssociatedTokenIdempotentInstruction({
    payer: signer,
    ata,
    owner: recipient.owner,
    mint: mint.address,
    tokenProgram: mint.program
  })

  const transfer = getTransferCheckedInstruction({
    source,
    mint: mint.address,
    destination: ata,
    authority: signer,
    amount: BigInt(recipient.amount),
    decimals: mint.decimals
  }, program)

  return exists ? [transfer] : [create, transfer]
}

const buildMessage = (context, blockhash, items) => pipe(
  createTransactionMessage({ version: 0 }),
  (message) => setTransactionMessageFeePayerSigner(context.signer, message),
  (message) => setTransactionMessageLifetimeUsingBlockhash(blockhash, message),
  (message) => setTransactionMessageComputeUnitPrice(MICRO_LAMPORTS_PER_CU, message),
  (message) => fillTransactionMessageProvisoryResourceLimits(message),
  (message) => appendTransactionMessageInstructions(
    items.flatMap((item) => item.instructions),
    message
  )
)

const fitsSize = (message) => {
  const limit = getTransactionMessageSizeLimit(message) - SIZE_HEADROOM

  return getTransactionMessageSize(message) <= limit
}

const pack = (context, blockhash, items) => {
  const batches = []
  let current = []

  items.forEach((item) => {
    const next = [...current, item]
    const fits = next.length <= MAX_PER_TRANSACTION
      && fitsSize(buildMessage(context, blockhash, next))

    if (fits || !current.length) {
      current = next
    } else {
      batches.push(current)
      current = [item]
    }
  })

  return current.length ? [...batches, current] : batches
}

const prepare = async (context, blockhash, items) => {
  try {
    const message = await context.estimate(buildMessage(context, blockhash, items))

    return { ready: [{ items, message }], failed: [] }
  } catch (error) {
    const simulationFailed = isSolanaError(
      error,
      SOLANA_ERROR__TRANSACTION__FAILED_WHEN_SIMULATING_TO_ESTIMATE_RESOURCE_LIMITS
    )

    if (!simulationFailed) throw error

    if (items.length === 1) return { ready: [], failed: [{ item: items[0], error }] }

    const singles = await Promise.all(items.map((item) => prepare(context, blockhash, [item])))

    return {
      ready: singles.flatMap((single) => single.ready),
      failed: singles.flatMap((single) => single.failed)
    }
  }
}

export const tokenBalance = async (rpc, account) => {
  try {
    const { value } = await rpc.getTokenAccountBalance(account).send()

    return BigInt(value.amount)
  } catch (error) {
    if (/could not find account|account not found/i.test(error.message)) return 0n

    throw error
  }
}

const checkBalances = async (context, group, exists) => {
  const { rpc, signer, mint, source, rent } = context
  const needed = group.reduce((sum, recipient) => sum + BigInt(recipient.amount), 0n)
  const { lamports } = costOf(exists, rent)

  const [tokens, { value: sol }] = await Promise.all([
    tokenBalance(rpc, source),
    rpc.getBalance(signer.address).send()
  ])

  if (tokens < needed) {
    const have = formatUnits(tokens, mint.decimals, { grouping: true })
    const need = formatUnits(needed, mint.decimals, { grouping: true })

    throw new Error(
      `Not enough tokens left in your wallet: the next batch needs ${ need }, you have ${ have }.`
    )
  }

  if (sol < lamports) {
    const cost = formatUnits(lamports, 9)

    throw new Error(`Not enough SOL for fees and new token accounts: need about ${ cost } SOL.`)
  }
}

const markFailed = (failed) => failed.forEach(({ item, error }) => {
  Object.assign(item.recipient, { status: 'failed', error: failureText(error) })
})

const blockhashOf = (transaction) => getCompiledTransactionMessageDecoder()
  .decode(transaction.messageBytes)
  .lifetimeToken

const broadcast = (context, wire) => context.rpc
  .sendTransaction(wire, { encoding: 'base64', skipPreflight: true, maxRetries: 0n })
  .send()
  .catch(() => null)

const sendGroup = async (context, group) => {
  const { rpc, signer, job, save } = context
  const atas = await Promise.all(group.map((recipient) => ataOf(job.mint, recipient.owner)))
  const exists = await accountsExist(rpc, atas)

  await checkBalances(context, group, exists)

  const items = group.map((recipient, i) => ({
    recipient,
    instructions: instructionsFor(context, recipient, atas[i], exists[i])
  }))

  const { value: blockhash } = await rpc.getLatestBlockhash({ commitment: 'confirmed' }).send()
  const batches = pack(context, blockhash, items)
  const prepared = await Promise.all(batches.map((batch) => prepare(context, blockhash, batch)))
  const ready = prepared.flatMap((result) => result.ready)
  const failed = prepared.flatMap((result) => result.failed)

  if (!ready.length && group.length > 1) throw new Error(failureText(failed[0].error))

  markFailed(failed)
  save()

  if (!ready.length) return

  if (!signer.modifyAndSignTransactions) {
    throw new Error(
      'This wallet can\'t sign transactions without sending them, which the airdrop needs.'
    )
  }

  for (const batch of chunk(ready, TRANSACTIONS_PER_APPROVAL)) {
    if (context.shouldStop()) return

    const transactions = batch.map(({ message }) => compileTransaction(message))
    const signed = await signer.modifyAndSignTransactions(transactions)

    if (context.shouldStop()) return

    if (signed.length !== batch.length) {
      throw new Error('The wallet returned a different number of transactions.')
    }

    const wires = signed.map((transaction, i) => {
      const index = job.txs.length
      const signature = getSignatureFromTransaction(transaction)
      const wire = getBase64EncodedWireTransaction(transaction)

      job.txs.push({ signature, blockhash: blockhashOf(transaction), status: 'pending' })
      context.wires.set(signature, wire)

      batch[i].items.forEach(({ recipient }) => {
        Object.assign(recipient, { status: 'pending', tx: index })
      })

      return wire
    })

    save()
    await Promise.all(wires.map((wire) => broadcast(context, wire)))
  }
}

const finish = (job, index, status, error = '') => {
  const tx = job.txs[index]
  const recipients = job.recipients.filter((recipient) => recipient.tx === index)

  tx.status = status

  recipients.forEach((recipient) => {
    if (status === 'expired') {
      recipient.tries += 1

      const gaveUp = recipient.tries >= MAX_TRIES

      Object.assign(recipient, {
        status: gaveUp ? 'failed' : 'waiting',
        error: gaveUp ? `Not confirmed after ${ MAX_TRIES } tries.` : '',
        tx: gaveUp ? index : null
      })
    } else {
      Object.assign(recipient, { status, error })
    }
  })
}

const statusesOf = async (rpc, signatures) => {
  const options = { searchTransactionHistory: true }
  const { value } = await rpc.getSignatureStatuses(signatures, options).send()

  if (value.length !== signatures.length) {
    throw new Error('Missing transaction statuses. Check again before sending.')
  }

  return value
}

const isLanded = (status) => ['confirmed', 'finalized'].includes(status.confirmationStatus)

const settleOne = async (context, index, status) => {
  const { rpc, job } = context
  const tx = job.txs[index]

  if (status) {
    if (status.confirmationStatus === 'processed') return

    if (!isLanded(status)) throw new Error('Could not confirm the transaction status.')

    const error = status.err ? `Transaction failed: ${ stringify(status.err) }` : ''

    return finish(job, index, error ? 'failed' : 'sent', error)
  }

  const options = { commitment: 'confirmed' }
  const { value: valid } = await rpc.isBlockhashValid(tx.blockhash, options).send()

  if (valid) return

  const [late] = await statusesOf(rpc, [tx.signature])

  if (late) return settleOne(context, index, late)

  finish(job, index, 'expired')
}

const settle = async (context) => {
  const { job, save, onUpdate } = context

  for (;;) {
    const pending = job.txs
      .map((tx, index) => ({ tx, index }))
      .filter(({ tx }) => tx.status === 'pending')

    if (!pending.length) break

    const statuses = await statusesOf(context.rpc, pending.map(({ tx }) => tx.signature))

    await Promise.all(pending.map(({ index }, i) => settleOne(context, index, statuses[i])))
    save()
    onUpdate()

    const open = pending.filter(({ tx }) => tx.status === 'pending')

    if (!open.length) break

    await Promise.all(open
      .map(({ tx }) => context.wires.get(tx.signature))
      .filter(Boolean)
      .map((wire) => broadcast(context, wire)))

    await sleep(POLL_MS)
  }

  context.wires.clear()
}

export const runJob = async ({ rpc, signer, job, save, onUpdate, shouldStop }) => {
  if (signer.address !== job.sender) {
    throw new Error(`Connect the wallet that started this airdrop: ${ job.sender }`)
  }

  const { mint } = job
  const source = await ataOf(mint, signer.address)
  const rent = await rpc.getMinimumBalanceForRentExemption(BigInt(tokenAccountSize(mint))).send()
  const estimate = estimateAndSetResourceLimitsFactory(estimateResourceLimitsFactory({ rpc }))
  const context = {
    rpc,
    signer,
    job,
    mint,
    source,
    rent,
    estimate,
    save,
    onUpdate,
    shouldStop,
    wires: new Map()
  }

  await settle(context)

  while (!shouldStop()) {
    const group = job.recipients
      .filter((recipient) => recipient.status === 'waiting')
      .slice(0, GROUP_SIZE)

    if (!group.length) return

    await sendGroup(context, group)
    onUpdate()
    await settle(context)
  }
}
