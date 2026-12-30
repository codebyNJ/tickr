const MAX_SAMPLES = 10

function median(values: number[]) {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

// Keeps the last 10 round-trip times.
// Latency = median round trip. Jitter = median difference between one round trip and the next.
// Medians are used so a single slow reply does not look like a bad connection.
export class LatencyMeter {
  private samples: number[] = []

  reset() {
    this.samples = []
  }

  add(roundTrip: number) {
    this.samples = [...this.samples, roundTrip].slice(-MAX_SAMPLES)
    const differences = this.samples.slice(1).map((value, i) => Math.abs(value - this.samples[i]))
    return { latency: median(this.samples), jitter: median(differences) }
  }
}
