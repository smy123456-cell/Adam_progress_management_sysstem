import { useEffect, useState } from 'react'

/**
 * 共享秒级时钟：所有订阅者共用一个 setInterval，避免每个倒计时各开一个定时器。
 * enabled=false 时不订阅（例如只有 ≤3 天的进度条才需要倒计时）。
 */
const subscribers = new Set<(now: number) => void>()
let timer: number | undefined

function tick() {
  const now = Date.now()
  subscribers.forEach((fn) => fn(now))
}

export function useNow(enabled = true, intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (!enabled) return
    subscribers.add(setNow)
    setNow(Date.now())
    if (timer === undefined) {
      timer = window.setInterval(tick, intervalMs)
    }
    return () => {
      subscribers.delete(setNow)
      if (subscribers.size === 0 && timer !== undefined) {
        window.clearInterval(timer)
        timer = undefined
      }
    }
  }, [enabled, intervalMs])

  return now
}
