import { useEffect } from 'react'
import { marketClient } from '@/lib/marketClient'

export function useMarketConnection() {
  useEffect(() => {
    marketClient.start()
    return () => marketClient.stop()
  }, [])
}
