import { parseDecimal, rescale } from './units.js'

export const VALUE_DECIMALS = 12
export const MULTIPLIER_DECIMALS = 4

const ONE = 10n ** BigInt(VALUE_DECIMALS)
const MULTIPLIER_ONE = 10n ** BigInt(MULTIPLIER_DECIMALS)

const toValue = (text) => parseDecimal(text, VALUE_DECIMALS, { truncate: true })

const isFilled = (text) => String(text ?? '').trim() !== ''

const isNumericColumn = (rows, column) => {
  const filled = rows.map((row) => row.values[column]).filter(isFilled)

  return filled.length > 0 && filled.every((text) => toValue(text) !== null)
}

const wasSent = (row) => String(row.values.status ?? '').trim().toLowerCase() === 'sent'

const mergeRows = (rows, numeric) => {
  const merged = new Map()

  rows.forEach(({ owner, values }) => {
    const current = merged.get(owner) ?? Object.fromEntries(numeric.map((column) => [column, 0n]))

    numeric.forEach((column) => {
      current[column] += toValue(values[column]) ?? 0n
    })

    merged.set(owner, current)
  })

  return [...merged].map(([owner, values]) => ({ owner, values }))
}

export const prepareList = ({ columns, rows }) => {
  const pending = rows.filter((row) => !wasSent(row))
  const numeric = columns.filter((column) => isNumericColumn(pending, column))
  const recipients = mergeRows(pending, numeric)

  return {
    recipients,
    numeric,
    alreadySent: rows.length - pending.length,
    duplicates: pending.length - recipients.length
  }
}

export const parseValue = toValue

export const parseMultiplier = (text) => parseDecimal(text, MULTIPLIER_DECIMALS)

const ruleTimes = (rule, values, stack) => {
  const limits = Object.entries(rule.mins).filter(([, min]) => min > 0n)

  if (!limits.length) return 0n

  const least = limits
    .map(([column, min]) => (values[column] ?? 0n) / min)
    .reduce((a, b) => (b < a ? b : a))

  const once = least > 0n ? 1n : 0n

  return stack ? least : once
}

export const multiplierOf = (rules, values, stack) => {
  const bonus = rules.reduce((sum, rule) => {
    return sum + ruleTimes(rule, values, stack) * (rule.multiplier - MULTIPLIER_ONE)
  }, 0n)

  const total = MULTIPLIER_ONE + bonus

  return total > 0n ? total : 0n
}

const weightOf = (recipient, weightBy, rules, stack) => {
  const base = weightBy ? recipient.values[weightBy] ?? 0n : ONE
  const multiplier = multiplierOf(rules, recipient.values, stack)

  return { base, multiplier, weight: base * multiplier }
}

const splitAmounts = (weighted, total) => {
  const sum = weighted.reduce((acc, item) => acc + item.weight, 0n)

  return weighted.map((item) => ({ ...item, amount: sum > 0n ? total * item.weight / sum : 0n }))
}

const eachAmounts = (weighted, each) => weighted.map((item) => ({
  ...item,
  amount: each * item.weight / (ONE * MULTIPLIER_ONE)
}))

export const computeAmounts = (settings) => {
  const { recipients, decimals, how, column, weightBy, amount, rules, stack } = settings

  if (how === 'column') {
    return recipients.map((recipient) => ({
      owner: recipient.owner,
      multiplier: MULTIPLIER_ONE,
      amount: rescale(recipient.values[column] ?? 0n, VALUE_DECIMALS, decimals)
    }))
  }

  const weighted = recipients.map((recipient) => ({
    owner: recipient.owner,
    ...weightOf(recipient, weightBy, rules, stack)
  }))

  const amounts = how === 'split' ? splitAmounts(weighted, amount) : eachAmounts(weighted, amount)

  return amounts.map(({ owner, multiplier, amount: value }) => ({
    owner,
    multiplier,
    amount: value
  }))
}
