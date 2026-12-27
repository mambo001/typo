import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import type { Me } from '../../shared/protocol.ts'
import { api } from './api.ts'

interface MeContext {
  me: Me | null
  error: boolean
  rename: (name: string) => Promise<void>
}

const Ctx = createContext<MeContext | null>(null)

// Loads (or silently creates) the guest player for this browser.
export function MeProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null)
  const [error, setError] = useState(false)

  useEffect(() => {
    let cancelled = false
    api.me().then(
      (m) => !cancelled && setMe(m),
      () => !cancelled && setError(true),
    )
    return () => {
      cancelled = true
    }
  }, [])

  const rename = useCallback(async (name: string) => {
    setMe(await api.rename(name))
  }, [])

  return <Ctx.Provider value={{ me, error, rename }}>{children}</Ctx.Provider>
}

// oxlint-disable-next-line react/only-export-components
export function useMe(): MeContext {
  const ctx = useContext(Ctx)
  if (!ctx) throw new Error('useMe must be used inside MeProvider')
  return ctx
}
