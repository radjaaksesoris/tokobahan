import { afterEach, describe, expect, it, vi } from 'vitest'
import type { User } from '@supabase/supabase-js'
import type { Profile } from '@/types'

const mocks = vi.hoisted(() => ({
  storage: new Map<string, unknown>(),
  getSession: vi.fn(),
  onAuthStateChange: vi.fn(),
}))

vi.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: mocks.getSession,
      onAuthStateChange: mocks.onAuthStateChange,
    },
  },
}))

vi.mock('@/lib/offlineCache', () => ({
  readOfflineCache: (key: string) => mocks.storage.get(key) ?? null,
  writeOfflineCache: (key: string, value: unknown) => mocks.storage.set(key, value),
  removeOfflineCache: (key: string) => mocks.storage.delete(key),
}))

import { useAuthStore } from './useAuthStore'

afterEach(() => {
  vi.unstubAllGlobals()
  mocks.storage.clear()
  mocks.getSession.mockReset()
  mocks.onAuthStateChange.mockReset()
})

describe('auth startup', () => {
  it('opens from a valid cached admin profile without waiting for the network session check', async () => {
    vi.stubGlobal('window', {
      setTimeout: globalThis.setTimeout,
      clearTimeout: globalThis.clearTimeout,
    })
    vi.stubGlobal('navigator', { onLine: true })

    const user = { id: 'admin-1' } as User
    const profile = { id: user.id, role: 'admin', full_name: 'Admin' } as Profile
    mocks.storage.set('auth-session', {
      user,
      expiresAt: (Date.now() + 60_000) / 1000,
      offlineExpiresAt: (Date.now() + 60_000) / 1000,
    })
    mocks.storage.set(`profile:${user.id}`, profile)

    let resolveSession: (value: unknown) => void = () => undefined
    mocks.getSession.mockImplementation(() => new Promise((resolve) => {
      resolveSession = resolve
    }))

    const initialization = useAuthStore.getState().initialize()

    expect(useAuthStore.getState()).toMatchObject({
      user: { id: user.id },
      profile: { role: 'admin' },
      loading: false,
    })

    resolveSession({ data: { session: null } })
    await initialization
  })
})
