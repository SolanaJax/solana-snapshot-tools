const ERRORS = [
  [/reject|denied|cancel|declin/i, 'You cancelled in your wallet.'],
  [
    /insufficient lamports|debit an account|prior credit/i,
    'Not enough SOL in your wallet for fees.'
  ],
  [/failed to fetch|networkerror|load failed/i, 'Could not reach Helius. Check your connection.']
]

const messagesOf = (error) => {
  const messages = []

  for (let current = error; current; current = current.cause) {
    messages.push(current.message ?? '', ...(current.context?.logs ?? []))
  }

  return messages
}

export const errorText = (error) => {
  const all = messagesOf(error).join(' ')
  const match = ERRORS.find(([pattern]) => pattern.test(all))

  return match ? match[1] : error?.message || 'Something went wrong.'
}

export const failureText = (error) => {
  const messages = messagesOf(error).filter(Boolean)
  const programError = messages.findLast((line) => /error|failed|invalid/i.test(line))

  return programError ?? messages[0] ?? 'Simulation failed.'
}
