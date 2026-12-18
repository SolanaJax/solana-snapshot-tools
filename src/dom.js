export const $ = (selector) => document.querySelector(selector)

export const count = (value) => value.toLocaleString('en-US')

export const short = (value) => `${ value.slice(0, 4) }...${ value.slice(-4) }`

export const el = (tag, { className, text, href } = {}, children = []) => {
  const node = document.createElement(tag)

  if (className) node.className = className

  if (text !== undefined) node.textContent = text

  if (href) {
    node.href = href
    node.target = '_blank'
    node.rel = 'noopener noreferrer'
  }

  node.append(...children)

  return node
}

export const button = (text, onClick) => {
  const node = el('button', { text })

  node.type = 'button'
  node.addEventListener('click', onClick)

  return node
}

export const option = (value, text) => {
  const node = el('option', { text })

  node.value = value

  return node
}

export const infoTable = (rows) => {
  const body = rows.map(([label, value, className]) => el('tr', {}, [
    el('th', { text: label }),
    el('td', { className }, [value])
  ]))

  return el('table', {}, [el('tbody', {}, body)])
}

export const setStatus = (selector, text, kind = '') => {
  const node = $(selector)

  node.textContent = text
  node.className = `status ${ kind }`
}

export const busy = async (container, task) => {
  const inputs = container.querySelectorAll('button, input, select, textarea')
  const controls = [...inputs].filter((control) => !control.disabled)

  controls.forEach((control) => {
    control.disabled = true
  })

  try {
    return await task()
  } finally {
    controls.forEach((control) => {
      control.disabled = false
    })
  }
}

export const stored = (name) => {
  try {
    return localStorage.getItem(name)
  } catch {
    return null
  }
}

export const store = (name, value) => {
  try {
    if (value) localStorage.setItem(name, value)
    else localStorage.removeItem(name)

    return true
  } catch {
    return false
  }
}
