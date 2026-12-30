// Whole numbers become decimals only here, right before they are shown.

const price = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const wholeNumber = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })

export const toPrice = (cents: number) => cents / 100
export const toQty = (units: number) => units / 10_000

export const formatPrice = (cents: number) => price.format(toPrice(cents))
export const formatQty = (units: number) => toQty(units).toFixed(4)
export const formatVolume = (units: number) => wholeNumber.format(toQty(units))
export const formatTime = (time: number) => new Date(time).toISOString().slice(11, 19)
export const formatDateTime = (time: number) => new Date(time).toISOString().slice(0, 19).replace('T', ' ')
