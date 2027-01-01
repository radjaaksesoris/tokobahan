import { useEffect, useState } from 'react'

export const RECEIPT_PAPER_SIZE_EVENT = 'tokobahan:receipt-paper-size-change'

const RECEIPT_PAPER_SIZE_KEY = 'tokobahan.receiptPaperSize'

export type ReceiptPaperSize = '58' | '80'

export const RECEIPT_PAPER_SIZES: Array<{
  id: ReceiptPaperSize
  label: string
  widthMm: number
  description: string
}> = [
  {
    id: '58',
    label: '58 mm',
    widthMm: 58,
    description: 'Printer thermal kecil. Default — tetap dipakai sampai Anda menggantinya di perangkat ini.',
  },
  {
    id: '80',
    label: '80 mm',
    widthMm: 80,
    description: 'Printer thermal besar. Struk lebih lega dan nominal lebih mudah dibaca.',
  },
]

export const DEFAULT_RECEIPT_PAPER_SIZE: ReceiptPaperSize = '58'

export function normalizeReceiptPaperSize(value: string | null | undefined): ReceiptPaperSize {
  return value === '80' ? '80' : DEFAULT_RECEIPT_PAPER_SIZE
}

export function getReceiptPaperSize(): ReceiptPaperSize {
  if (typeof window === 'undefined') return DEFAULT_RECEIPT_PAPER_SIZE
  try {
    return normalizeReceiptPaperSize(window.localStorage.getItem(RECEIPT_PAPER_SIZE_KEY))
  } catch {
    return DEFAULT_RECEIPT_PAPER_SIZE
  }
}

export function setReceiptPaperSize(size: ReceiptPaperSize) {
  if (typeof window === 'undefined') {
    throw new Error('Pengaturan ukuran struk tidak tersedia')
  }
  window.localStorage.setItem(RECEIPT_PAPER_SIZE_KEY, size)
  applyReceiptPaperSize(size)
  window.dispatchEvent(new Event(RECEIPT_PAPER_SIZE_EVENT))
}

export function applyReceiptPaperSize(size: ReceiptPaperSize = getReceiptPaperSize()) {
  if (typeof document === 'undefined') return
  document.documentElement.dataset.receiptPaperSize = size
  document.documentElement.style.setProperty('--receipt-paper-width', `${size}mm`)
}

export function useReceiptPaperSize(): ReceiptPaperSize {
  const [size, setSize] = useState<ReceiptPaperSize>(getReceiptPaperSize)

  useEffect(() => {
    const sync = () => setSize(getReceiptPaperSize())
    window.addEventListener(RECEIPT_PAPER_SIZE_EVENT, sync)
    return () => window.removeEventListener(RECEIPT_PAPER_SIZE_EVENT, sync)
  }, [])

  return size
}
