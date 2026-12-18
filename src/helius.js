const RETRIES = 4
const BIG_NUMBER_FIELDS =
  /"(amount|delegated_amount|supply|balance)"\s*:\s*(\d+)(?=\s*[,}])/g

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// JSON.parse rounds integers above 2^53, and raw token amounts often are, so they become strings.
const parseExact = (text) => JSON.parse(text.replace(BIG_NUMBER_FIELDS, '"$1":"$2"'))

export const createHelius = (url) => {
  const call = async (method, params) => {
    const request = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: method, method, params })
    }

    for (let attempt = 0; ; attempt += 1) {
      const response = await fetch(url, request)
      const busy = response.status === 429 || response.status >= 500

      if (busy && attempt < RETRIES) {
        await sleep(1000 * 2 ** attempt)
        continue
      }

      const badKey = response.status === 401 || response.status === 403

      if (badKey) throw new Error('Helius did not accept the API key. Check it in settings.')

      if (!response.ok) throw new Error(`Helius answered with error ${ response.status }.`)

      const body = parseExact(await response.text())

      if (body.error) throw new Error(`Helius: ${ body.error.message }`)

      return body.result
    }
  }

  const getAsset = async (id) => {
    try {
      return await call('getAsset', { id })
    } catch (error) {
      if (/not found|invalid/i.test(error.message)) return null

      throw error
    }
  }

  return { call, getAsset }
}
