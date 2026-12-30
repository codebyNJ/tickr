// The user's order of the watchlist, remembered in the browser.

const STORAGE_KEY = 'tickr-watchlist'

export function loadOrder(): string[] {
  try {
    const order = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]')
    return Array.isArray(order) ? order : []
  } catch {
    return []
  }
}

export function saveOrder(order: string[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(order))
  } catch {
    // Storage can be blocked. The order then lasts until the page is closed.
  }
}

// Saved symbols come first, in the saved order. Unknown ones are dropped, new ones go to the end.
export function applyOrder(symbols: string[], order: string[]) {
  const known = [...new Set(order)].filter((symbol) => symbols.includes(symbol))
  return [...known, ...symbols.filter((symbol) => !known.includes(symbol))]
}

export function moveSymbol(symbols: string[], symbol: string, to: number) {
  const others = symbols.filter((other) => other !== symbol)
  return others.toSpliced(Math.max(0, to), 0, symbol)
}
