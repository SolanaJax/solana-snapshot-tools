const U64_MAX = 2n ** 64n - 1n

export const parseDecimal = (text, decimals, { truncate = false } = {}) => {
  const clean = String(text ?? '').trim().replace(/[,_\s]/g, '')
  const [whole, fraction = '', ...rest] = clean.split('.')
  const digitsOnly = /^\d*$/.test(whole) && /^\d*$/.test(fraction)
  const valid = !rest.length && digitsOnly && (whole + fraction) !== ''

  if (!valid) return null

  if (fraction.length > decimals && !truncate) return null

  return BigInt((whole || '0') + fraction.slice(0, decimals).padEnd(decimals, '0'))
}

export const toBaseUnits = (text, decimals) => {
  const amount = parseDecimal(text, decimals)

  return amount !== null && amount <= U64_MAX ? amount : null
}

export const formatUnits = (amount, decimals, { grouping = false } = {}) => {
  const digits = amount.toString().padStart(decimals + 1, '0')
  const split = digits.length - decimals
  const whole = BigInt(digits.slice(0, split))
  const fraction = digits.slice(split).replace(/0+$/, '')
  const wholeText = grouping ? whole.toLocaleString('en-US') : whole.toString()

  return fraction ? `${ wholeText }.${ fraction }` : wholeText
}

export const rescale = (amount, from, to) => {
  if (to >= from) return amount * 10n ** BigInt(to - from)

  return amount / 10n ** BigInt(from - to)
}
