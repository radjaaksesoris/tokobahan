import { createClient } from '@supabase/supabase-js'
import type { Database } from '@/types/database'

const configuredUrl = import.meta.env.VITE_SUPABASE_URL?.trim() || ''
const configuredAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim() || ''

function isValidSupabaseUrl(value: string) {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && url.hostname.endsWith('.supabase.co')
  } catch {
    return false
  }
}

export const isSupabaseConfigured = Boolean(
  isValidSupabaseUrl(configuredUrl) && configuredAnonKey,
)

if (!isSupabaseConfigured) {
  console.warn('Supabase credentials missing. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY')
}

export const supabase = createClient<Database>(
  isSupabaseConfigured ? configuredUrl : 'https://supabase-not-configured.supabase.co',
  isSupabaseConfigured ? configuredAnonKey : 'supabase-not-configured',
  {
    global: {
      // Batasi setiap permintaan jaringan agar layar tidak menggantung
      // tanpa batas saat koneksi tersendat (login terlihat blank).
      fetch: (input, init) => {
        const controller = new AbortController()
        const timeoutId = window.setTimeout(() => controller.abort(), 20_000)
        const signal = init?.signal
        const abortFromCaller = () => controller.abort()
        if (signal) {
          if (signal.aborted) controller.abort()
          else signal.addEventListener('abort', abortFromCaller, { once: true })
        }
        return window
          .fetch(input, { ...init, signal: controller.signal })
          .finally(() => {
            window.clearTimeout(timeoutId)
            signal?.removeEventListener('abort', abortFromCaller)
          })
      },
    },
  },
)
