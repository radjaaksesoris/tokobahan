import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  DEFAULT_RECEIPT_PAPER_SIZE,
  RECEIPT_PAPER_SIZE_EVENT,
  applyReceiptPaperSize,
  getReceiptPaperSize,
  normalizeReceiptPaperSize,
  setReceiptPaperSize,
} from './receiptPaperSize'

function createStorage(): Storage {
  const values = new Map<string, string>()
  return {
    get length() {
      return values.size
    },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => Array.from(values.keys())[index] ?? null,
    removeItem: (key) => values.delete(key),
    setItem: (key, value) => {
      values.set(key, String(value))
    },
  }
}

function createDocumentElement() {
  const attributes = new Map<string, string>()
  const properties = new Map<string, string>()
  return {
    dataset: {} as Record<string, string>,
    style: {
      setProperty: (name: string, value: string) => properties.set(name, value),
      getPropertyValue: (name: string) => properties.get(name) ?? '',
      removeProperty: (name: string) => properties.delete(name),
    },
    removeAttribute: (name: string) => attributes.delete(name),
    setAttribute: (name: string, value: string) => attributes.set(name, value),
    getAttribute: (name: string) => attributes.get(name) ?? null,
  }
}

describe('receipt paper size', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', createStorage())
    vi.stubGlobal('document', { documentElement: createDocumentElement() })
    const listeners = new Map<string, Set<() => void>>()
    vi.stubGlobal('window', {
      localStorage: globalThis.localStorage,
      addEventListener: (type: string, listener: () => void) => {
        if (!listeners.has(type)) listeners.set(type, new Set())
        listeners.get(type)?.add(listener)
      },
      removeEventListener: (type: string, listener: () => void) => {
        listeners.get(type)?.delete(listener)
      },
      dispatchEvent: (event: Event) => {
        listeners.get(event.type)?.forEach((listener) => listener())
        return true
      },
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('defaults to 58 mm when nothing is stored', () => {
    expect(getReceiptPaperSize()).toBe('58')
    expect(DEFAULT_RECEIPT_PAPER_SIZE).toBe('58')
  })

  it('normalizes unknown values back to the 58 mm default', () => {
    expect(normalizeReceiptPaperSize('80')).toBe('80')
    expect(normalizeReceiptPaperSize('58')).toBe('58')
    expect(normalizeReceiptPaperSize('100')).toBe('58')
    expect(normalizeReceiptPaperSize(null)).toBe('58')
    expect(normalizeReceiptPaperSize(undefined)).toBe('58')
  })

  it('persists the choice, applies it to the document, and notifies listeners', () => {
    const listener = vi.fn()
    window.addEventListener(RECEIPT_PAPER_SIZE_EVENT, listener)

    setReceiptPaperSize('80')

    expect(localStorage.getItem('tokobahan.receiptPaperSize')).toBe('80')
    expect(getReceiptPaperSize()).toBe('80')
    expect(document.documentElement.dataset.receiptPaperSize).toBe('80')
    expect(document.documentElement.style.getPropertyValue('--receipt-paper-width')).toBe('80mm')
    expect(listener).toHaveBeenCalledTimes(1)

    window.removeEventListener(RECEIPT_PAPER_SIZE_EVENT, listener)
  })

  it('applyReceiptPaperSize reflects the stored choice on the document element', () => {
    localStorage.setItem('tokobahan.receiptPaperSize', '80')

    applyReceiptPaperSize()

    expect(document.documentElement.dataset.receiptPaperSize).toBe('80')
    expect(document.documentElement.style.getPropertyValue('--receipt-paper-width')).toBe('80mm')
  })
})
