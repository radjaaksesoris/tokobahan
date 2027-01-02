import { memo, useCallback, useEffect, useState, useMemo, useRef, type KeyboardEvent, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'
import { getPriceForUnit, useCartStore } from '@/store/useCartStore'
import { useAuthStore } from '@/store/useAuthStore'
import type { Product, UnitType } from '@/types'
import { parseProductPrices, UNIT_LABELS } from '@/types'
import { formatCurrency, formatCurrencyInput, parseCurrencyInput, toTitleCase } from '@/lib/utils'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { Card, CardContent } from '@/components/ui/Card'
import {
  Search,
  ArrowLeft,
  Plus,
  Minus,
  Trash2,
  ShoppingCart,
  CheckCircle2,
  CircleAlert,
  Package,
  X,
  Delete,
} from 'lucide-react'
import { LoadingDots } from '@/components/ui/LoadingDots'
import { toast } from 'sonner'
import {
  readOperationalSnapshot,
  OPERATIONAL_SNAPSHOT_CHANGE_EVENT,
} from '@/lib/offlineOperationalSnapshot'
import { readOperationalTable } from '@/lib/offlineOperationalRepository'
import { saveOfflineCheckout } from '@/lib/offlineCheckout'
import { createOfflineInvoice } from '@/lib/offlineInvoice'
import { formatAvailableStockInUnit, formatMixedStockQuantity, getAvailableQuantityInUnit, getStockConversion, getStockUnitsForSale, getUnitConversion, getUnitCost } from '@/lib/productUnits'
import { PAYMENT_METHOD_LABELS, type PaymentMethod } from '@/lib/paymentMethods'
import { invokeReceiptPrint } from '@/lib/receiptPrint'
import { useReceiptPaperSize } from '@/lib/receiptPaperSize'
import { ReceiptPaymentMethod } from '@/components/ReceiptPaymentMethod'

const CUSTOMER_NAME_HISTORY_KEY = 'pos-customer-name-history'

function sortCatalogProducts(products: Product[]) {
  return [...products].sort((a, b) =>
    Number(a.stock <= 0) - Number(b.stock <= 0) ||
    a.name.localeCompare(b.name, 'id') ||
    a.id.localeCompare(b.id),
  )
}

interface ReceiptData {
  invoiceNo: string
  createdAt: string
  paymentMethod: PaymentMethod
  customerName: string | null
  amountPaid: number
  cashReceived: number | null
  change: number
  total: number
  items: {
    name: string
    unit: string
    quantity: number
    unitPrice: number
    lineTotal: number
  }[]
}

function getProductSaleUnits(product: Product): UnitType[] {
  return product.prices?.length
    ? product.prices.map((price) => price.unit)
    : [product.stock_unit || 'satuan']
}

export default function POS() {
  const navigate = useNavigate()
  const receiptPaperSize = useReceiptPaperSize()
  const receiptPaperSizeHint = `${receiptPaperSize} mm`
  const [products, setProducts] = useState<Product[]>([])
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [checkoutLoading, setCheckoutLoading] = useState(false)
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null)
  const [selectedUnit, setSelectedUnit] = useState<UnitType>('satuan')
  const [qty, setQty] = useState(1)
  const [qtyInput, setQtyInput] = useState('1')
  const [salePriceInput, setSalePriceInput] = useState('')
  const [salePriceEditing, setSalePriceEditing] = useState(false)
  const [salePriceError, setSalePriceError] = useState('')
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash')
  const [showCart, setShowCart] = useState(false)
  const initialLoadComplete = useRef(false)
  const searchFilterRef = useRef<HTMLDivElement>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const checkoutButtonRef = useRef<HTMLButtonElement>(null)
  const keypadPanelRef = useRef<HTMLDivElement>(null)
  const [activeProductIndex, setActiveProductIndex] = useState(-1)
  const [showPaymentModal, setShowPaymentModal] = useState(false)
  const [cashReceived, setCashReceived] = useState('')
  const [customerName, setCustomerName] = useState('')
  const [customerNameHistory, setCustomerNameHistory] = useState<string[]>(() => {
    try {
      const saved = window.localStorage.getItem(CUSTOMER_NAME_HISTORY_KEY)
      const parsed: unknown = saved ? JSON.parse(saved) : []
      return Array.isArray(parsed)
        ? [...new Set(parsed.filter((name): name is string => typeof name === 'string' && name.trim().length > 0))]
        : []
    } catch (error) {
      console.warn('Gagal memuat riwayat nama pelanggan:', error)
      return []
    }
  })
  const removeCustomerNameFromHistory = (name: string) => {
    const nextHistory = customerNameHistory.filter(
      (savedName) => savedName.toLocaleLowerCase() !== name.toLocaleLowerCase(),
    )
    try {
      window.localStorage.setItem(CUSTOMER_NAME_HISTORY_KEY, JSON.stringify(nextHistory))
    } catch (error) {
      toast.error(`Gagal menghapus nama dari riwayat: ${error instanceof Error ? error.message : 'Kesalahan tidak diketahui'}`)
      return
    }
    setCustomerNameHistory(nextHistory)
  }
  const saveCustomerNameToHistory = (name: string) => {
    const normalizedName = name.trim()
    if (!normalizedName) return

    const nextHistory = [
      normalizedName,
      ...customerNameHistory.filter((savedName) => savedName.toLocaleLowerCase() !== normalizedName.toLocaleLowerCase()),
    ]
    try {
      window.localStorage.setItem(CUSTOMER_NAME_HISTORY_KEY, JSON.stringify(nextHistory))
      setCustomerNameHistory(nextHistory)
    } catch (error) {
      toast.error(`Transaksi tersimpan, tetapi riwayat nama gagal disimpan: ${error instanceof Error ? error.message : 'Kesalahan tidak diketahui'}`)
    }
  }
  const qtyInputRef = useRef<HTMLInputElement>(null)
  const addItemButtonRef = useRef<HTMLButtonElement>(null)
  const paymentInputRef = useRef<HTMLInputElement>(null)
  const finishPaymentButtonRef = useRef<HTMLButtonElement>(null)
  const [showKeypadPanel, setShowKeypadPanel] = useState(false)
  const [receipt, setReceipt] = useState<ReceiptData | null>(null)
  const [receiptAutoPrint, setReceiptAutoPrint] = useState(false)
  const [showReceiptPreview, setShowReceiptPreview] = useState(true)

  const { items, addItem, updateQuantity, removeItem, clearCart, getTotals, refreshProducts } = useCartStore()
  const profile = useAuthStore((s) => s.profile)
  const totals = getTotals()
  const reservedBaseUnitsByProduct = useMemo(() => {
    const reserved = new Map<string, number>()
    for (const item of items) {
      reserved.set(
        item.product.id,
        (reserved.get(item.product.id) || 0) + item.quantity * item.conversion,
      )
    }
    return reserved
  }, [items])
  const getAvailableStockBaseUnits = useCallback((product: Product) => {
    const reservedBaseUnits = reservedBaseUnitsByProduct.get(product.id) || 0
    return Math.max(0, Number(product.stock) * getStockConversion(product) - reservedBaseUnits)
  }, [reservedBaseUnitsByProduct])
  const getAvailableStock = useCallback((product: Product, unit: UnitType = product.stock_unit) => {
    const availableBaseUnits = getAvailableStockBaseUnits(product)
    return getAvailableQuantityInUnit(product, unit, availableBaseUnits)
  }, [getAvailableStockBaseUnits])
  const selectedUnitCost = selectedProduct
    ? getUnitCost(selectedProduct, selectedUnit)
    : null

  function createReceipt(invoiceNo: string): ReceiptData {
    const amountPaid = paymentMethod === 'cash' || paymentMethod === 'credit'
      ? Number(cashReceived) || 0
      : totals.subtotal
    return {
      invoiceNo,
      createdAt: new Date().toISOString(),
      paymentMethod,
      customerName: customerName.trim() || null,
      amountPaid,
      cashReceived: paymentMethod === 'cash' ? Number(cashReceived) || 0 : null,
      change: paymentMethod === 'cash' ? Math.max(0, amountPaid - totals.subtotal) : 0,
      total: totals.subtotal,
      items: items.map((item) => ({
        name: item.product.name,
        unit: UNIT_LABELS[item.unit] || item.unit,
        quantity: item.quantity,
        unitPrice: item.unit_price,
        lineTotal: item.line_total,
      })),
    }
  }

  useEffect(() => {
    const controller = new AbortController()
    const refreshWhenVisible = () => {
      if (document.visibilityState === 'visible') void loadProducts()
    }
    void loadProducts(controller.signal)
    window.addEventListener(OPERATIONAL_SNAPSHOT_CHANGE_EVENT, refreshWhenVisible)
    window.addEventListener('focus', refreshWhenVisible)
    document.addEventListener('visibilitychange', refreshWhenVisible)
    return () => {
      controller.abort()
      window.removeEventListener(OPERATIONAL_SNAPSHOT_CHANGE_EVENT, refreshWhenVisible)
      window.removeEventListener('focus', refreshWhenVisible)
      document.removeEventListener('visibilitychange', refreshWhenVisible)
    }
  }, [])

  useEffect(() => {
    if (!showKeypadPanel) return

    function closeKeypadOnOutsideClick(event: PointerEvent) {
      const target = event.target as Node
      if (searchFilterRef.current?.contains(target) || keypadPanelRef.current?.contains(target)) return
      setShowKeypadPanel(false)
    }

    document.addEventListener('pointerdown', closeKeypadOnOutsideClick)
    return () => document.removeEventListener('pointerdown', closeKeypadOnOutsideClick)
  }, [showKeypadPanel])

  useEffect(() => {
    if (items.length === 0 && !showPaymentModal) {
      setCustomerName('')
      setCashReceived('')
    }
  }, [items.length, showPaymentModal])

  function openSearchKeypad() {
    if (window.matchMedia('(max-width: 1023px)').matches) {
      setShowKeypadPanel(true)
    }
  }

  useEffect(() => {
    if (!selectedProduct) return
    const focusTimer = window.setTimeout(() => {
      qtyInputRef.current?.focus()
      qtyInputRef.current?.select()
    }, 0)
    return () => window.clearTimeout(focusTimer)
  }, [selectedProduct])

  useEffect(() => {
    if (!showPaymentModal) return
    const focusTimer = window.setTimeout(() => {
      if (window.matchMedia('(min-width: 1024px)').matches) {
        paymentInputRef.current?.focus()
        paymentInputRef.current?.select()
      }
    }, 0)
    return () => window.clearTimeout(focusTimer)
  }, [showPaymentModal])

  async function loadProducts(signal?: AbortSignal) {
    if (!initialLoadComplete.current) setLoading(true)
    try {
      const snapshot = await readOperationalSnapshot()
      if (signal?.aborted) return
      if (!snapshot) {
        toast.error('Data lokal belum disiapkan. Buka Pengaturan untuk mengambil data awal sebelum bertransaksi.')
        setProducts([])
        initialLoadComplete.current = true
        setLoading(false)
        return
      }

      const localProducts = await readOperationalTable<Product>('products', snapshot)
      if (signal?.aborted) return
      const rows = localProducts
        .filter((product) => product.is_active)
        .map((product) => ({
          ...product,
          prices: parseProductPrices(product.prices),
        }))
      if (signal?.aborted) return
      const sortedRows = sortCatalogProducts(rows)
      setProducts(sortedRows)
      setSelectedProduct((current) => current
        ? sortedRows.find((product) => product.id === current.id) ?? current
        : current)
      refreshProducts(sortedRows)
      initialLoadComplete.current = true
      setLoading(false)
    } catch (error) {
      if (signal?.aborted) return
    toast.error(`Gagal membaca katalog lokal: ${error instanceof Error ? error.message : 'Kesalahan tidak diketahui'}`)
      setProducts([])
      setLoading(false)
      initialLoadComplete.current = true
      return
    }
  }

  const filtered = useMemo(() => {
    const q = search.trim().toLocaleLowerCase()
    if (!q) return products
    return products.filter(
      (p) =>
        p.name.toLocaleLowerCase().includes(q) ||
        p.sku?.toLocaleLowerCase().includes(q) ||
        p.barcode?.toLocaleLowerCase().includes(q)
    )
  }, [products, search])

  function clearSearch() {
    setSearch('')
    setActiveProductIndex(-1)
  }

  function handleSearchKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Tab') {
      event.preventDefault()
      checkoutButtonRef.current?.focus()
      return
    }
    if (filtered.length === 0) return

    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActiveProductIndex((current) => (current + 1) % filtered.length)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActiveProductIndex((current) => (current <= 0 ? filtered.length - 1 : current - 1))
    } else if (event.key === 'Enter' && activeProductIndex >= 0) {
      event.preventDefault()
      const selectedProduct = filtered[activeProductIndex]
      if (selectedProduct) openAdd(selectedProduct)
    } else if (event.key === 'Escape') {
      setActiveProductIndex(-1)
    }
  }

  const openAdd = useCallback((product: Product) => {
    if (product.stock_unit_mode !== 'integer-base') {
      toast.error(`Normalisasi stok ${product.name} terlebih dahulu di Pengaturan > Stok`)
      return
    }
    const firstAvailableUnit = getProductSaleUnits(product)
      .find((unit) => getAvailableStock(product, unit) > 0)
    if (!firstAvailableUnit) {
      toast.error(`${product.name} habis`)
      return
    }
    setSelectedProduct(product)
    setShowKeypadPanel(false)
    setSelectedUnit(firstAvailableUnit)
    setQty(1)
    setQtyInput('1')
    setSalePriceInput(String(getPriceForUnit(product, firstAvailableUnit).price))
    setSalePriceError('')
  }, [getAvailableStock])

  function confirmAdd() {
    if (!selectedProduct) return
    const availableStock = getAvailableStock(selectedProduct, selectedUnit)
    const quantity = Math.min(availableStock, Math.max(1, Number(qtyInput) || 1))
    const salePrice = Number(salePriceInput)
    const lineCost = getUnitCost(selectedProduct, selectedUnit) * quantity
    const lineTotal = Math.round((salePrice * quantity + Number.EPSILON) * 100) / 100
    if (!Number.isFinite(salePrice) || lineTotal <= lineCost) {
      toast.error(`Total harga jual harus lebih besar dari HPP saat ini (${formatCurrency(lineCost)})`)
      return
    }
    setQty(quantity)
    setQtyInput(String(quantity))
    if (availableStock <= 0) {
      toast.error(`${selectedProduct.name} habis`)
      setSelectedProduct(null)
      return
    }
    if (quantity <= 0) {
      toast.error(`Stok ${selectedProduct.name} habis`)
      return
    }
    addItem(selectedProduct, selectedUnit, quantity, salePrice)
    setSelectedProduct(null)
    setSearch('')
    setActiveProductIndex(-1)
    window.requestAnimationFrame(() => {
      searchInputRef.current?.focus()
    })
  }

  function handleCheckout() {
    if (paymentMethod === 'cash' || paymentMethod === 'credit') {
      setCashReceived('')
      setShowPaymentModal(true)
      return
    }
    processCheckout()
  }

  function closePaymentModal() {
    setShowPaymentModal(false)
    setCustomerName('')
    setCashReceived('')
  }

  async function processCheckout() {
    if (items.length === 0) return
    setCheckoutLoading(true)

    try {
      const requestedStockByProduct = new Map<string, number>()
      items.forEach((item) => {
        requestedStockByProduct.set(
          item.product.id,
          (requestedStockByProduct.get(item.product.id) || 0) + getStockUnitsForSale(item.product, item.unit, item.quantity),
        )
      })
      const insufficientStock = items.find((item) => (requestedStockByProduct.get(item.product.id) || 0) > Number(item.product.stock))
      if (insufficientStock) {
        const availableInSelectedUnit = getAvailableQuantityInUnit(
          insufficientStock.product,
          insufficientStock.unit,
          Number(insufficientStock.product.stock) * getStockConversion(insufficientStock.product),
        )
        toast.error(
          availableInSelectedUnit <= 0
            ? `${insufficientStock.product.name} habis`
            : `Stok ${insufficientStock.product.name} hanya tersisa ${availableInSelectedUnit} ${UNIT_LABELS[insufficientStock.unit] || insufficientStock.unit}`
        )
        return
      }

      if (!await readOperationalSnapshot()) {
        throw new Error('Data lokal belum disiapkan. Buka Pengaturan untuk mengambil data awal sebelum bertransaksi.')
      }
      const invoiceNo = await createOfflineInvoice()
      await saveOfflineCheckout({
        invoiceNo,
        items,
        paymentMethod,
        customerName: customerName.trim() || null,
        amountPaid: paymentMethod === 'credit' ? Number(cashReceived) || 0 : totals.subtotal,
        cashReceived: paymentMethod === 'cash' ? Number(cashReceived) || 0 : null,
        cashierId: profile?.id || null,
      })
      saveCustomerNameToHistory(customerName)
      toast.success(`Transaksi ${invoiceNo} tersimpan di perangkat`)
      setReceiptAutoPrint(!showReceiptPreview)
      setReceipt(createReceipt(invoiceNo))
      clearCart()
      setShowPaymentModal(false)
      setCashReceived('')
      setCustomerName('')
      setShowCart(false)
      await loadProducts()
    } catch (error) {
      toast.error(`Transaksi lokal gagal disimpan: ${error instanceof Error ? error.message : 'Kesalahan tidak diketahui'}`)
    } finally {
      setCheckoutLoading(false)
    }
  }

  return (
    <div className="mobile-page-background mx-auto flex min-h-[calc(100dvh-5rem)] h-[calc(100dvh-5rem)] max-w-[1440px] flex-row gap-3 pt-2 lg:min-h-[calc(100dvh-4rem)] lg:h-[calc(100dvh-4rem)] lg:gap-4 lg:pt-0">
      <h1 className="sr-only">Kasir</h1>
      {/* Product list */}
      <div className="flex flex-1 flex-col min-h-0">
        <div className="mb-1 flex justify-end lg:hidden">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => navigate('/dashboard')}
            className="min-h-9 shrink-0 px-2.5 text-xs font-semibold lg:min-h-10 lg:px-3"
            aria-label="Kembali ke Dashboard"
            title="Kembali ke Dashboard"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span className="hidden sm:inline">Dashboard</span>
          </Button>
        </div>
        <div className="mb-2 flex gap-2 lg:mb-3">
          <div ref={searchFilterRef} className="relative flex-1">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              ref={searchInputRef}
              aria-label="Cari produk, SKU, atau barcode"
              placeholder="Cari produk / SKU / barcode..."
              className="border-border bg-surface pl-9 pr-10 text-ink placeholder:text-muted-foreground focus:border-accent focus:ring-accent/30"
              value={search}
              onClick={openSearchKeypad}
              onChange={(e) => {
                setSearch(e.target.value)
                setActiveProductIndex(-1)
              }}
              onKeyDown={handleSearchKeyDown}
            />
            {search && (
              <button
                type="button"
                aria-label="Reset pencarian"
                onClick={clearSearch}
                className="absolute right-1 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-ink"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>

        <ProductCatalog
          products={filtered}
          loading={loading}
          activeProductIndex={activeProductIndex}
          getAvailableStock={getAvailableStock}
          onSelectProduct={openAdd}
        />
      </div>

      <Button
        variant="secondary"
        className="fixed inset-x-4 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-40 flex justify-center shadow-lg lg:hidden"
        onClick={() => setShowCart(true)}
      >
        <ShoppingCart className="h-5 w-5" />
        <span>Keranjang{items.length > 0 ? ` (${items.length})` : ''}</span>
        {items.length > 0 && (
          <span className="ml-auto font-semibold text-primary">{formatCurrency(totals.subtotal)}</span>
        )}
      </Button>

      {/* Cart - desktop */}
      <div ref={keypadPanelRef} className="pos-cart-panel flex w-[38%] max-w-sm min-h-0 flex-col rounded-2xl border border-border bg-surface text-ink shadow-card lg:w-[24rem] lg:max-w-[24rem] lg:shrink-0 lg:sticky lg:top-0 lg:h-full">
        {showKeypadPanel ? (
          <KeypadPanel
            value={search}
            onChange={(value) => {
              setSearch(value)
              setActiveProductIndex(-1)
            }}
            onClose={() => setShowKeypadPanel(false)}
          />
        ) : (
          <CartPanel
            items={items}
            totals={totals}
            paymentMethod={paymentMethod}
            setPaymentMethod={setPaymentMethod}
            customerName={customerName}
            setCustomerName={setCustomerName}
            customerNameHistory={customerNameHistory}
            onRemoveCustomerNameHistory={removeCustomerNameFromHistory}
            getAvailableStock={getAvailableStock}
            updateQuantity={updateQuantity}
            removeItem={removeItem}
            onCheckout={handleCheckout}
            loading={checkoutLoading}
            checkoutButtonRef={checkoutButtonRef}
          />
        )}
      </div>

      {/* Cart - mobile sheet */}
      {showCart && (
        <div className="fixed inset-0 z-50 flex flex-col bg-surface lg:hidden">
          <div className="flex h-14 items-center justify-between border-b px-4">
            <h3 className="font-semibold">Keranjang</h3>
            <Button type="button" variant="ghost" size="icon" aria-label="Tutup keranjang" onClick={() => setShowCart(false)}>
              <X className="h-5 w-5" />
            </Button>
          </div>
          <CartPanel
            items={items}
            totals={totals}
            paymentMethod={paymentMethod}
            setPaymentMethod={setPaymentMethod}
            customerName={customerName}
            setCustomerName={setCustomerName}
            customerNameHistory={customerNameHistory}
            onRemoveCustomerNameHistory={removeCustomerNameFromHistory}
            getAvailableStock={getAvailableStock}
            updateQuantity={updateQuantity}
            removeItem={removeItem}
            onCheckout={handleCheckout}
            loading={checkoutLoading}
            checkoutButtonRef={checkoutButtonRef}
          />
        </div>
      )}

      {/* Unit selector modal */}
      {selectedProduct && (
        <div className="modal-overlay">
          <Card className="w-full max-w-md rounded-t-2xl sm:rounded-2xl">
            <CardContent className="p-5">
              <div className="-mx-5 -mt-5 mb-4 flex items-center justify-between gap-3 rounded-t-2xl border-b-2 border-accent bg-surface px-5 py-4 text-ink">
                <div className="min-w-0 flex-1">
                  <h3 className="truncate text-lg font-semibold">{selectedProduct.name}</h3>
                  <p className="mt-1 text-sm text-muted-foreground">Pilih satuan & jumlah</p>
                </div>
                <div className="w-40 shrink-0 rounded-xl border border-primary/70 bg-surface/5 px-3 py-2 text-center">
                  <p className="text-[10px] text-muted-foreground">Sisa stok</p>
                  <p
                    className={`truncate text-sm font-bold ${
                      getAvailableStock(selectedProduct, selectedUnit) - (Number(qtyInput) || 0) <= 0
                        ? 'text-destructive'
                        : 'text-ink'
                    }`}
                    title={formatAvailableStockInUnit(
                      selectedProduct,
                      selectedUnit,
                      Math.max(0, getAvailableStockBaseUnits(selectedProduct) - (Number(qtyInput) || 0) * getUnitConversion(selectedProduct, selectedUnit)),
                    )}
                  >
                    {formatAvailableStockInUnit(
                      selectedProduct,
                      selectedUnit,
                      Math.max(0, getAvailableStockBaseUnits(selectedProduct) - (Number(qtyInput) || 0) * getUnitConversion(selectedProduct, selectedUnit)),
                    )}
                  </p>
                </div>
              </div>

              <div className="mb-4">
                <div className="grid min-w-0 auto-cols-fr grid-flow-col gap-2 [&>button]:min-w-0 [&>button]:truncate">
                  {getProductSaleUnits(selectedProduct).map((unit) => {
                    const hasStock = getAvailableStock(selectedProduct, unit) > 0
                    return (
                      <button
                        key={unit}
                        disabled={!hasStock}
                        aria-label={hasStock ? UNIT_LABELS[unit] || unit : `${UNIT_LABELS[unit] || unit} habis`}
                        title={!hasStock ? `${UNIT_LABELS[unit] || unit} habis` : undefined}
                        onClick={() => {
                          const nextQuantity = Math.min(
                            Math.max(1, Number(qtyInput) || 1),
                            getAvailableStock(selectedProduct, unit),
                          )
                          setSelectedUnit(unit)
                          setQty(nextQuantity)
                          setQtyInput(String(nextQuantity))
                          setSalePriceInput(String(getPriceForUnit(selectedProduct, unit).price))
                          setSalePriceError('')
                        }}
                        className={`w-full rounded-lg border px-2 py-2.5 text-sm font-medium transition disabled:cursor-not-allowed ${
                          !hasStock
                            ? 'border-border bg-muted/50 text-muted-foreground opacity-70'
                            : selectedUnit === unit
                              ? 'border-accent bg-accent text-ink'
                              : 'border-border bg-muted/50 text-muted-foreground hover:bg-muted hover:text-ink'
                        }`}
                      >
                        {hasStock ? UNIT_LABELS[unit] || unit : 'Habis'}
                      </button>
                    )
                  })}
                </div>
              </div>

              <div className="mb-4 flex items-center justify-center gap-4">
                <Button
                  variant="outline"
                  size="icon"
                  onClick={() => {
                    const next = Math.max(1, qty - 1)
                    setQty(next)
                    setQtyInput(String(next))
                  }}
                >
                  <Minus className="h-4 w-4" />
                </Button>
                <Input
                  ref={qtyInputRef}
                  type="text"
                  value={qtyInput}
                  inputMode="none"
                  onChange={(e) => {
                    const digits = e.target.value.replace(/\D/g, '')
                    if (!digits) {
                      setQtyInput('')
                      return
                    }
                    const next = Math.min(getAvailableStock(selectedProduct, selectedUnit), Math.max(1, Number(digits)))
                    setQty(next)
                    setQtyInput(String(next))
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      confirmAdd()
                    } else if (e.key === 'Tab' && !e.shiftKey) {
                      e.preventDefault()
                      addItemButtonRef.current?.focus()
                    }
                  }}
                  className="w-20 text-center text-lg font-bold"
                />
                <Button variant="outline" size="icon" onClick={() => {
                  const next = Math.min(getAvailableStock(selectedProduct, selectedUnit), qty + 1)
                  setQty(next)
                  setQtyInput(String(next))
                }}
                disabled={qty >= getAvailableStock(selectedProduct, selectedUnit)}>
                  <Plus className="h-4 w-4" />
                </Button>
              </div>

              <div className="mb-4 grid grid-cols-2 gap-2">
                <div className="rounded-lg border border-border bg-muted/60 p-3 text-center text-ink">
                  <p className="text-xs text-muted-foreground">HPP</p>
                  <p className="text-lg font-bold text-ink">
                    {selectedUnitCost === null
                      ? 'Tidak tersedia'
                      : `${formatCurrency(selectedUnitCost)} / ${UNIT_LABELS[selectedUnit] || selectedUnit}`}
                  </p>
                </div>
                <div className="rounded-lg border border-border bg-muted/60 p-3 text-center text-ink">
                  <label htmlFor="sale-price" className="mb-1 block text-xs text-muted-foreground">Harga Jual</label>
                  <Input
                    id="sale-price"
                    type="text"
                    inputMode="numeric"
                    value={salePriceEditing ? salePriceInput : formatCurrencyInput(Number(salePriceInput))}
                    onFocus={(event) => {
                      setSalePriceEditing(true)
                      event.currentTarget.select()
                    }}
                    onBlur={() => setSalePriceEditing(false)}
                    onChange={(event) => {
                      const nextValue = String(parseCurrencyInput(event.target.value))
                      const nextError = !nextValue || Number(nextValue) <= (selectedUnitCost ?? selectedProduct.cost_price)
                      setSalePriceInput(nextValue)
                      setSalePriceError(nextError ? 'invalid' : '')
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault()
                        confirmAdd()
                      }
                    }}
                    className={`h-9 border-surface bg-surface px-2 text-center text-lg font-bold text-ink ${
                      salePriceError ? 'border-red-500 focus:border-red-500 focus:ring-red-500/20' : ''
                    }`}
                    aria-label="Harga jual"
                    aria-invalid={Boolean(salePriceError)}
                  />
                </div>
              </div>

              <div className="mb-4 rounded-lg border border-border bg-primary/5 p-3 text-center text-ink">
                <p className="text-xs text-muted-foreground">Total</p>
                <p className="text-xl font-bold text-primary">
                  {formatCurrency((Number(salePriceInput) || 0) * (Number(qtyInput) || 0))}
                </p>
              </div>

              <div className="flex gap-2">
                <Button variant="outline" className="flex-1" onClick={() => setSelectedProduct(null)}>
                  Batal
                </Button>
                <Button
                  ref={addItemButtonRef}
                  className="flex-1 border border-accent bg-accent text-ink hover:bg-accent/90 active:bg-accent focus:outline-none focus:ring-2 focus:ring-accent focus:ring-offset-2 focus-visible:ring-accent focus-visible:ring-offset-2"
                  onClick={confirmAdd}
                  disabled={getAvailableStock(selectedProduct, selectedUnit) <= 0 || Boolean(salePriceError)}
                >
                  Tambah
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      )}
      {showPaymentModal && (
        <div className="modal-overlay">
          <Card className="w-full max-w-md rounded-t-2xl sm:rounded-2xl">
            <CardContent className="p-5">
              <div className="mb-4">
                <p className="text-xs font-bold uppercase tracking-[0.16em] text-primary">
                  {paymentMethod === 'credit' ? 'Penjualan kredit' : 'Pembayaran tunai'}
                </p>
                <h3 className="mt-1 text-xl font-semibold text-ink">Selesaikan transaksi</h3>
              </div>
              <div className="overflow-hidden rounded-2xl border border-stone-200 bg-muted/50">
                <div className="flex items-center justify-between border-b border-stone-200 bg-primary/5 px-4 py-3">
                  <span className="text-sm font-medium text-muted-foreground">Total transaksi</span>
                  <span className="text-xl font-bold text-primary">{formatCurrency(totals.subtotal)}</span>
                </div>
                {(paymentMethod === 'credit' || customerName.trim()) && <div className="border-b border-stone-200 px-4 py-3">
                  <label htmlFor="credit-customer-name" className="mb-1 block text-xs font-medium text-muted-foreground">Nama pelanggan</label>
                  <Input
                    id="credit-customer-name"
                    value={customerName}
                    readOnly
                    aria-label="Nama pelanggan kredit"
                    className="bg-white"
                  />
                </div>}
                <div className="flex items-center justify-between border-b border-stone-200 px-4 py-3">
                  <span className="text-sm font-medium text-muted-foreground">{paymentMethod === 'credit' ? 'Bayar sekarang' : 'Uang diterima'}</span>
                  <span className="text-xl font-bold text-ink lg:hidden">{formatCurrency(Number(cashReceived) || 0)}</span>
                  <Input
                    ref={paymentInputRef}
                    value={cashReceived ? formatCurrency(Number(cashReceived)) : ''}
                    inputMode="numeric"
                    onChange={(event) => setCashReceived(event.target.value.replace(/\D/g, ''))}
                    onFocus={(event) => event.currentTarget.select()}
                    onKeyDown={(event) => {
                      if (event.key === 'Tab') {
                        event.preventDefault()
                        finishPaymentButtonRef.current?.focus()
                      }
                    }}
                    className="hidden h-9 w-36 text-right text-xl font-bold lg:block"
                    aria-label={paymentMethod === 'credit' ? 'Bayar sekarang' : 'Uang diterima'}
                  />
                </div>
                {paymentMethod === 'cash' && (
                  <div className="flex gap-2 border-b border-stone-200 px-4 py-2" aria-label="Tambah nominal uang diterima">
                    {[20000, 50000, 100000].map((amount) => (
                      <Button
                        key={amount}
                        type="button"
                        size="sm"
                        className="h-8 min-w-0 flex-1 px-2 text-xs tabular-nums"
                        onClick={() => setCashReceived((current) => String((Number(current) || 0) + amount))}
                      >
                        {formatCurrency(amount).replace(/^Rp\s*/, '')}
                      </Button>
                    ))}
                  </div>
                )}
                <div className={`flex items-center justify-between px-4 py-3 ${
                  Number(cashReceived) >= totals.subtotal ? 'bg-emerald-50' : 'bg-white'
                }`}>
                  <span className="text-sm font-medium text-muted-foreground">{paymentMethod === 'credit' ? 'Sisa hutang' : 'Kembalian'}</span>
                  <span className={`text-xl font-bold ${
                    Number(cashReceived) >= totals.subtotal ? 'text-emerald-700' : 'text-muted-foreground'
                  }`}>
                    {formatCurrency(paymentMethod === 'credit'
                      ? Math.max(0, totals.subtotal - (Number(cashReceived) || 0))
                      : Math.max(0, (Number(cashReceived) || 0) - totals.subtotal))}
                  </span>
                </div>
              </div>
              <div className="lg:hidden">
                <NumericKeypad
                  value={cashReceived}
                  title="Nominal pembayaran"
                  onChange={setCashReceived}
                  onClose={closePaymentModal}
                />
              </div>
              <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-xl border border-border bg-surface px-3 py-3 transition-colors hover:border-primary/40 hover:bg-primary/5">
                <input
                  type="checkbox"
                  checked={showReceiptPreview}
                  onChange={(event) => setShowReceiptPreview(event.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
                />
                <span>
                  <span className="block text-sm font-semibold text-ink">Tampilkan preview struk</span>
                  <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
                    Periksa tampilan struk {receiptPaperSizeHint} sebelum mencetak.
                  </span>
                </span>
              </label>
              <div className="mt-3 flex gap-2">
                <Button variant="outline" className="flex-1" onClick={closePaymentModal}>
                  Batal
                </Button>
                <Button
                  ref={finishPaymentButtonRef}
                  className="flex-1 focus:outline-none focus:ring-2 focus:ring-accent focus:ring-offset-2"
                  disabled={
                    checkoutLoading ||
                    (paymentMethod === 'credit'
                      ? (!customerName.trim() || Number(cashReceived) > totals.subtotal)
                      : Number(cashReceived) < totals.subtotal)
                  }
                  onClick={processCheckout}
                >
                  {checkoutLoading ? <LoadingDots className="text-current" dotClassName="h-1.5 w-1.5" /> : 'Selesaikan'}
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      )}
      {receipt && (
        <ReceiptPreview
          receipt={receipt}
          autoPrint={receiptAutoPrint}
          onClose={() => {
            setReceipt(null)
            setPaymentMethod('cash')
          }}
          onPrinted={() => {
            setReceipt(null)
            setPaymentMethod('cash')
          }}
        />
      )}
      </div>
  )
}

function ReceiptPreview({
  receipt,
  autoPrint = false,
  onClose,
  onPrinted,
}: {
  receipt: ReceiptData
  autoPrint?: boolean
  onClose: () => void
  onPrinted: () => void
}) {
  const printButtonRef = useRef<HTMLButtonElement>(null)
  const receiptPaperSize = useReceiptPaperSize()
  const autoPrintStartedRef = useRef(false)
  const [autoPrintFailed, setAutoPrintFailed] = useState(false)

  useEffect(() => {
    if (autoPrint) return
    const focusTimer = window.setTimeout(() => printButtonRef.current?.focus(), 0)
    return () => window.clearTimeout(focusTimer)
  }, [autoPrint])

  useEffect(() => {
    if (!autoPrint || autoPrintStartedRef.current) return
    autoPrintStartedRef.current = true
    let cancelled = false
    void (async () => {
      try {
        await invokeReceiptPrint(document.getElementById('receipt-print-root'))
        if (!cancelled) onPrinted()
      } catch (error) {
        if (cancelled) return
        toast.error(`Gagal mencetak struk: ${error instanceof Error ? error.message : 'Kesalahan tidak diketahui'}`)
        setAutoPrintFailed(true)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [autoPrint, onClose])

  async function printReceipt() {
    try {
      await invokeReceiptPrint(document.getElementById('receipt-print-root'))
      onPrinted()
    } catch (error) {
      toast.error(`Gagal mencetak struk: ${error instanceof Error ? error.message : 'Kesalahan tidak diketahui'}`)
    }
  }

  return (
    <>
      {(!autoPrint || autoPrintFailed) && (
        <div className="modal-overlay modal-overlay--raised print:hidden">
        <Card className="w-full max-w-md rounded-t-2xl sm:rounded-2xl">
          <CardContent className="space-y-4 p-5">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.18em] text-primary">
                {autoPrintFailed ? 'Cetak otomatis gagal' : `Preview struk ${receiptPaperSize} mm`}
              </p>
              <h3 className="mt-1 text-xl font-bold text-ink">
                {autoPrintFailed ? 'Struk siap dicoba kembali' : 'Siap dicetak'}
              </h3>
              <p className="mt-1 text-sm text-muted-foreground">{receipt.invoiceNo} · {formatCurrency(receipt.total)}</p>
            </div>
            <div className="receipt-preview-frame">
              <ReceiptDocument receipt={receipt} />
            </div>
            <div className="flex gap-2">
              <Button variant="outline" className="flex-1" onClick={onClose}>Nanti</Button>
              <Button
                ref={printButtonRef}
                className="flex-1 focus:outline-none focus:ring-2 focus:ring-accent focus:ring-offset-2"
                onClick={printReceipt}
              >
                Cetak struk
              </Button>
            </div>
          </CardContent>
        </Card>
        </div>
      )}
      {createPortal(
        <div id="receipt-print-root" aria-hidden="true">
          <ReceiptDocument receipt={receipt} />
        </div>,
        document.body
      )}
    </>
  )
}

function ReceiptDocument({ receipt }: { receipt: ReceiptData }) {
  return (
    <article className="receipt-document">
      <header className="receipt-header">
        <div className="receipt-brand">
          <img className="receipt-logo-screen" src={`${import.meta.env.BASE_URL}logo-radja.png`} alt="Logo RADJA Aksesoris" />
          <img className="receipt-logo-print" src={`${import.meta.env.BASE_URL}logo-radja-print.png`} alt="Logo RADJA Aksesoris" />
          <div className="receipt-brand-copy">
            <strong>RADJA AKSESORIS</strong>
            <span>Konveksi</span>
            <span className="receipt-brand-address">Jl. Cibolerang Barat No. 114</span>
            <span className="receipt-brand-address">Telp. 085169703315</span>
          </div>
        </div>
      </header>
      <div className="receipt-rule" />
      <div className="receipt-meta">
        <span>No. {receipt.invoiceNo}</span>
        <span>{new Date(receipt.createdAt).toLocaleString('id-ID')}</span>
      </div>
      {receipt.customerName && (
        <div className={`receipt-customer ${receipt.paymentMethod !== 'credit' ? 'receipt-customer-optional' : ''}`}>
          Pelanggan: <strong>{receipt.customerName}</strong>
        </div>
      )}
      <div className="receipt-rule" />
      <div className="receipt-items">
        {receipt.items.filter((item) => item.quantity > 0).map((item, index) => (
          <div key={`${item.name}-${index}`} className="receipt-item">
            <div>{index + 1}. {item.name}</div>
            <div className="receipt-item-detail">
              <span>{item.quantity} {item.unit} × {formatCurrency(item.unitPrice)}</span>
              <strong>{formatCurrency(item.lineTotal)}</strong>
            </div>
          </div>
        ))}
      </div>
      <div className="receipt-rule" />
      <div className="receipt-total receipt-total-highlight"><span>TOTAL</span><strong>{formatCurrency(receipt.total)}</strong></div>
      <ReceiptPaymentMethod method={receipt.paymentMethod} />
      {receipt.paymentMethod === 'cash' && (
        <>
          <div className="receipt-summary"><span>Uang diterima</span><span>{formatCurrency(receipt.cashReceived ?? receipt.amountPaid)}</span></div>
          <div className="receipt-summary receipt-change"><span>Kembalian</span><span>{formatCurrency(receipt.change)}</span></div>
        </>
      )}
      {receipt.paymentMethod === 'credit' && receipt.amountPaid > 0 && (
        <>
          <div className="receipt-summary"><span>Dibayar sebagian</span><span>{formatCurrency(receipt.amountPaid)}</span></div>
          <div className="receipt-summary receipt-summary-debt"><span>Sisa hutang</span><span>{formatCurrency(Math.max(0, receipt.total - receipt.amountPaid))}</span></div>
        </>
      )}
      <footer className="receipt-center receipt-footer">Terima kasih</footer>
    </article>
  )
}

function NumericKeypad({
  value,
  title,
  max,
  onChange,
  onClose,
}: {
  value: string
  title: string
  max?: number
  onChange: (value: string) => void
  onClose: () => void
}) {
  function append(digit: string) {
    const next = `${value}${digit}`.replace(/^0+(?=\d)/, '')
    if (!max || Number(next) <= max) onChange(next)
  }

  return (
    <div className="mt-4">
      <div className="mb-2 flex items-center justify-between">
        <p className="text-xs font-medium text-muted-foreground">{title}</p>
        <button type="button" className="text-xs font-medium text-primary" onClick={onClose}>
          Selesai
        </button>
      </div>
      <div className="grid grid-cols-3 gap-2">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9', '00', '0', '⌫'].map((key) => (
          <button
            key={key}
            type="button"
            onClick={() => key === '⌫' ? onChange(value.slice(0, -1)) : append(key)}
            className="h-11 rounded-xl border border-slate-200 bg-slate-50 text-lg font-semibold text-ink/85 transition-colors hover:bg-slate-100 active:bg-slate-200"
          >
            {key}
          </button>
        ))}
      </div>
    </div>
  )
}

function KeypadPanel({
  value,
  onChange,
  onClose,
}: {
  value: string
  onChange: (value: string) => void
  onClose: () => void
}) {
  return (
    <div className="keypad-panel flex h-full min-h-0 flex-col">
      <div className="flex items-center justify-between border-b border-border px-4 py-4">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-secondary">Input manual</p>
          <h3 className="mt-1 font-heading text-lg font-semibold text-ink">Keypad Kasir</h3>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-border px-3 text-xs font-semibold text-ink transition-colors hover:bg-muted"
          aria-label="Kembali ke transaksi"
        >
          <ShoppingCart className="h-4 w-4" aria-hidden="true" />
          Transaksi
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
        <div className="mt-4">
          <TextKeypad
            value={value}
            onChange={onChange}
            onClose={onClose}
          />
        </div>
      </div>
    </div>
  )
}

function TextKeypad({
  value,
  onChange,
  onClose,
}: {
  value: string
  onChange: (value: string) => void
  onClose: () => void
}) {
  const rows = [
    ['Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P'],
    ['A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L'],
    ['Z', 'X', 'C', 'V', 'B', 'N', 'M'],
  ]
  const numberRows = [['1', '2', '3'], ['4', '5', '6'], ['7', '8', '9']]

  return (
    <div className="mt-4 space-y-2">
      <div className="mx-auto grid max-w-[15rem] grid-cols-3 gap-1.5">
        {numberRows.flat().map((key) => (
          <button
            key={key}
            type="button"
            onClick={() => onChange(`${value}${key}`)}
            className="min-h-10 rounded-lg border border-accent/30 bg-accent/15 px-1 text-sm font-bold text-accent transition-colors hover:bg-accent/25 active:bg-accent active:text-ink"
          >
            {key}
          </button>
        ))}
        <button
          type="button"
          onClick={() => onChange(`${value}0`)}
          className="col-start-2 min-h-10 rounded-lg border border-accent/30 bg-accent/15 px-1 text-sm font-bold text-accent transition-colors hover:bg-accent/25 active:bg-accent active:text-ink"
        >
          0
        </button>
      </div>
      <div className="space-y-2 border-t border-border pt-3">
        {rows.map((row, rowIndex) => (
          <div key={rowIndex} className="flex justify-center gap-1.5">
            {row.map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => onChange(`${value}${key}`)}
                className="min-h-10 min-w-0 flex-1 rounded-lg border border-border bg-muted/60 px-1 text-sm font-semibold text-ink transition-colors hover:bg-muted active:bg-accent active:text-ink"
              >
                {key}
              </button>
            ))}
          </div>
        ))}
      </div>
      <div className="flex gap-1.5 pt-1">
        <button
          type="button"
          onClick={() => onChange(value.slice(0, -1))}
          className="inline-flex min-h-11 w-16 items-center justify-center rounded-lg border border-border bg-muted/60 text-ink transition-colors hover:bg-muted active:bg-accent active:text-ink"
          aria-label="Hapus karakter terakhir"
        >
          <Delete className="h-5 w-5" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={() => onChange(`${value} `)}
          className="min-h-11 flex-1 rounded-lg border border-white/10 bg-white/10 text-xs font-semibold text-stone-200 transition-colors hover:bg-white/20 active:bg-accent active:text-ink"
        >
          Spasi
        </button>
        <button
          type="button"
          onClick={() => onChange('')}
          className="min-h-11 w-16 rounded-lg border border-white/10 bg-white/10 text-xs font-semibold text-stone-200 transition-colors hover:bg-white/20 active:bg-accent active:text-ink"
        >
          Bersihkan
        </button>
        <button
          type="button"
          onClick={onClose}
          className="min-h-11 w-16 rounded-lg bg-accent text-xs font-bold text-ink transition-colors hover:bg-amber-300"
        >
          Selesai
        </button>
      </div>
    </div>
  )
}

const ProductCatalog = memo(function ProductCatalog({
  products,
  loading,
  activeProductIndex,
  getAvailableStock,
  onSelectProduct,
}: {
  products: Product[]
  loading: boolean
  activeProductIndex: number
  getAvailableStock: (product: Product, unit?: UnitType) => number
  onSelectProduct: (product: Product) => void
}) {
  return (
    <div className="h-[35dvh] min-h-0 flex-none overflow-y-auto lg:h-auto lg:flex-1">
      {loading ? (
        <div className="flex h-40 items-center justify-center">
          <LoadingDots dotClassName="h-2 w-2" />
        </div>
      ) : products.length === 0 ? (
        <p className="py-12 text-center text-muted-foreground">Produk tidak ditemukan</p>
      ) : (
        <div className="grid grid-cols-1 gap-1 lg:grid-cols-2 lg:gap-1.5">
          {products.map((product, index) => {
            const availableStock = getAvailableStock(product)
            return (
              <button
                key={product.id}
                onClick={() => onSelectProduct(product)}
                className={`group flex min-h-12 items-center gap-1.5 rounded-xl border p-1.5 text-left transition-all duration-200 lg:min-h-14 lg:gap-2 lg:p-2 ${
                  activeProductIndex === index
                    ? 'border-primary bg-primary/10 ring-2 ring-primary/30 shadow-[0_0_0_1px_rgba(180,83,9,0.18)]'
                    : 'border-border bg-surface'
                } ${
                  availableStock <= 0
                    ? 'cursor-not-allowed opacity-60'
                    : 'hover:-translate-y-0.5 hover:border-primary/50 hover:bg-primary/5 hover:shadow-[0_12px_24px_rgba(180,83,9,0.12)] active:scale-[0.98]'
                }`}
              >
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-ink text-accent transition-colors group-hover:bg-ink/90 lg:h-9 lg:w-9">
                  <Package className="h-4 w-4 lg:h-[18px] lg:w-[18px]" aria-hidden="true" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className={`truncate text-xs font-medium lg:text-[13px] ${
                    activeProductIndex === index ? 'text-primary' : 'text-ink/90'
                  }`}>{product.name}</p>
                  <p className={`mt-0.5 text-[10px] ${
                    availableStock <= 0
                      ? 'font-semibold text-red-500'
                      : activeProductIndex === index
                        ? 'text-primary'
                        : 'text-muted-foreground'
                  }`}>
                    {availableStock <= 0
                      ? 'Barang habis'
                      : `Stok: ${formatMixedStockQuantity({ ...product, stock: availableStock })}`}
                  </p>
                </div>
                <p className="shrink-0 text-[11px] font-semibold text-primary lg:text-xs">
                  {formatCurrency(
                    product.prices?.find((price) => price.unit === 'satuan')?.price ?? product.cost_price
                  )}
                </p>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
})

function CartPanel({
  items,
  totals,
  paymentMethod,
  setPaymentMethod,
  customerName,
  setCustomerName,
  customerNameHistory,
  onRemoveCustomerNameHistory,
  getAvailableStock,
  updateQuantity,
  removeItem,
  onCheckout,
  loading,
  checkoutButtonRef,
}: {
  items: ReturnType<typeof useCartStore.getState>['items']
  totals: ReturnType<typeof useCartStore.getState>['getTotals'] extends () => infer R ? R : never
  paymentMethod: PaymentMethod
  setPaymentMethod: (method: PaymentMethod) => void
  customerName: string
  setCustomerName: (name: string) => void
  customerNameHistory: string[]
  onRemoveCustomerNameHistory: (name: string) => void
  getAvailableStock: (product: Product, unit?: UnitType) => number
  updateQuantity: (id: string, unit: UnitType, q: number) => void
  removeItem: (id: string, unit: UnitType) => void
  onCheckout: () => void
  loading: boolean
  checkoutButtonRef: RefObject<HTMLButtonElement | null>
}) {
  const [customerNameFocused, setCustomerNameFocused] = useState(false)
  const [activeCustomerIndex, setActiveCustomerIndex] = useState(-1)
  const [customerNameNeedsAttention, setCustomerNameNeedsAttention] = useState(false)
  const customerNameInputRef = useRef<HTMLInputElement>(null)
  const customerSuggestions = customerNameHistory
    .filter((name) => name.toLowerCase().includes(customerName.trim().toLowerCase()))
    .slice(0, 8)

  function showCheckoutNotice(title: string, message: string) {
    toast.custom((toastId) => (
      <div
        role="alert"
        className="relative flex w-full max-w-md items-start gap-3 overflow-hidden rounded-2xl border border-white/10 bg-ink p-4 text-white shadow-[0_18px_48px_rgba(17,24,26,0.28)]"
      >
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent text-ink shadow-inner">
          <CircleAlert className="h-5 w-5" aria-hidden="true" />
        </span>
        <span className="min-w-0 flex-1 pr-5">
          <span className="block font-semibold leading-tight">{title}</span>
          <span className="mt-1 block text-sm leading-snug text-white/75">{message}</span>
        </span>
        <button
          type="button"
          className="absolute right-2 top-2 flex h-8 w-8 items-center justify-center rounded-lg text-white/60 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          aria-label="Tutup pemberitahuan"
          onClick={() => toast.dismiss(toastId)}
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
        <span className="absolute inset-x-0 bottom-0 h-1 bg-accent" aria-hidden="true" />
      </div>
    ), { duration: 4500 })
  }

  function handleCheckoutClick() {
    if (items.length === 0) {
      showCheckoutNotice('Keranjang masih kosong', 'Tambahkan item terlebih dahulu untuk melanjutkan pembayaran.')
      return
    }
    if (paymentMethod === 'credit' && !customerName.trim()) {
      setCustomerNameNeedsAttention(true)
      showCheckoutNotice('Nama pelanggan diperlukan', 'Isi nama pelanggan untuk melanjutkan transaksi kredit.')
      customerNameInputRef.current?.focus()
      return
    }
    onCheckout()
  }

  useEffect(() => {
    if (paymentMethod === 'credit') customerNameInputRef.current?.focus()
  }, [paymentMethod])

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="mx-2 mt-2 flex items-center justify-between rounded-xl border border-accent/80 bg-accent px-3 py-2 text-ink shadow-sm">
        <h3 className="flex items-center gap-2 font-heading text-lg font-semibold" aria-label={`Keranjang (${items.length})`}>
          <ShoppingCart className="h-5 w-5" aria-hidden="true" />
          <span>{items.length}</span>
        </h3>
        <p className="text-right text-2xl font-bold leading-none tracking-tight tabular-nums sm:text-3xl" aria-label={`Nominal pembayaran ${formatCurrency(totals.subtotal)}`}>
          {formatCurrency(totals.subtotal)}
        </p>
      </div>

      <div className="pos-cart-items-scrollbar min-h-0 flex-1 overflow-y-auto p-3 space-y-2">
        {items.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-center text-muted-foreground">
            <ShoppingCart className="h-10 w-10 opacity-60" aria-hidden="true" />
            <p className="text-sm">Keranjang kosong</p>
          </div>
        ) : (
          items.map((item) => (
            <div
              key={`${item.product.id}-${item.unit}`}
              className="rounded-lg border border-border bg-muted/40 px-2.5 py-2"
            >
              <div className="flex justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-[13px] font-bold leading-tight text-ink">{item.product.name}</p>
                  <p className="mt-0.5 text-[11px] leading-tight text-muted-foreground">
                    {UNIT_LABELS[item.unit]} × {formatCurrency(item.unit_price)}
                  </p>
                </div>
                <button
                  onClick={() => removeItem(item.product.id, item.unit)}
                  className="shrink-0 p-1 text-muted-foreground hover:text-destructive"
                  aria-label={`Hapus ${item.product.name} dari keranjang`}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="mt-1.5 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1">
                  <button
                    className="rounded-md border border-border bg-surface p-1.5 text-ink disabled:cursor-not-allowed disabled:opacity-40"
                    onClick={() => updateQuantity(item.product.id, item.unit, item.quantity - 1)}
                    aria-label={`Kurangi jumlah ${item.product.name}`}
                  >
                    <Minus className="h-3 w-3" />
                  </button>
                  <span className="w-7 text-center text-xs font-medium tabular-nums">{item.quantity}</span>
                  <button
                    className="rounded-md border border-border bg-surface p-1.5 text-ink"
                    onClick={() => updateQuantity(item.product.id, item.unit, item.quantity + 1)}
                    disabled={item.quantity >= getAvailableStock(item.product, item.unit) + item.quantity}
                    title={item.quantity >= getAvailableStock(item.product, item.unit) + item.quantity ? 'Jumlah sudah mencapai stok' : 'Tambah jumlah'}
                    aria-label={`Tambah jumlah ${item.product.name}`}
                  >
                    <Plus className="h-3 w-3" />
                  </button>
                </div>
                <p className="text-right text-[13px] font-semibold leading-tight text-primary">
                  {formatCurrency(item.line_total)}
                </p>
              </div>
            </div>
          ))
        )}
      </div>

      <div className={`space-y-3 border-t border-border p-4 ${items.length === 0 ? 'mt-auto' : ''}`}>
        <div className="space-y-1 text-sm">
          <div className="flex justify-between">
            <span className="text-muted-foreground">Subtotal</span>
            <span className="font-medium text-ink">{formatCurrency(totals.subtotal)}</span>
          </div>
        </div>

        <div className="flex gap-1.5">
          {(['cash', 'credit', 'transfer', 'qris'] as const).map((m) => (
            <button
              key={m}
              onClick={() => {
                setPaymentMethod(m)
                setCustomerNameNeedsAttention(m === 'credit' && !customerName.trim())
                if (m === paymentMethod && m === 'credit') customerNameInputRef.current?.focus()
              }}
              className={`flex-1 rounded-lg border py-2 text-xs font-medium capitalize ${
              paymentMethod === m
                  ? 'border-accent bg-accent text-ink'
                  : 'border-border bg-muted/40 text-muted-foreground hover:border-primary/40 hover:text-ink'
              }`}
            >
              {PAYMENT_METHOD_LABELS[m]}
            </button>
          ))}
        </div>

        <div className="relative">
            <Input
              ref={customerNameInputRef}
              value={customerName}
              onChange={(event) => {
                const nextName = toTitleCase(event.target.value)
                setCustomerName(nextName)
                setCustomerNameNeedsAttention(paymentMethod === 'credit' && !nextName.trim())
                setActiveCustomerIndex(-1)
              }}
              onFocus={() => setCustomerNameFocused(true)}
              onBlur={() => window.setTimeout(() => setCustomerNameFocused(false), 150)}
              placeholder={paymentMethod === 'credit' ? 'Nama pelanggan (wajib)' : 'Nama pelanggan (opsional)'}
              aria-label={paymentMethod === 'credit' ? 'Nama pelanggan untuk transaksi kredit' : 'Nama pelanggan'}
              aria-invalid={customerNameNeedsAttention}
              onKeyDown={(event) => {
                if (event.key === 'Tab') {
                  event.preventDefault()
                  checkoutButtonRef.current?.focus()
                }
                if (event.key === 'ArrowDown' && customerSuggestions.length > 0) {
                  event.preventDefault()
                  setActiveCustomerIndex((current) => (current + 1) % customerSuggestions.length)
                }
                if (event.key === 'ArrowUp' && customerSuggestions.length > 0) {
                  event.preventDefault()
                  setActiveCustomerIndex((current) => (current <= 0 ? customerSuggestions.length - 1 : current - 1))
                }
                if (event.key === 'Enter' && activeCustomerIndex >= 0) {
                  event.preventDefault()
                  const customer = customerSuggestions[activeCustomerIndex]
                  if (customer) {
                    setCustomerName(customer)
                    setActiveCustomerIndex(-1)
                    checkoutButtonRef.current?.focus()
                  }
                }
              }}
              className={`border-border bg-surface text-ink placeholder:text-muted-foreground focus:border-accent focus:ring-accent/20 ${
                customerNameNeedsAttention
                  ? 'border-accent focus:border-accent focus:ring-accent/40 motion-safe:animate-pulse'
                  : ''
              }`}
            />
            {customerNameFocused && customerNameHistory.length > 0 && (
              <div className="absolute inset-x-0 bottom-full z-20 mb-1 max-h-48 overflow-y-auto rounded-xl border border-border bg-surface p-1 shadow-lg">
                {customerSuggestions.map((name, index) => (
                  <div
                    key={name}
                    className={`flex w-full items-center rounded-lg text-sm text-ink transition-colors ${
                      activeCustomerIndex === index ? 'bg-muted' : 'hover:bg-muted/60'
                    }`}
                  >
                    <button
                      type="button"
                      className="min-w-0 flex-1 px-3 py-2 text-left"
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => {
                        setCustomerName(name)
                        setCustomerNameFocused(false)
                        checkoutButtonRef.current?.focus()
                      }}
                    >
                      {name}
                    </button>
                    <button
                      type="button"
                      className="mr-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-ink/5 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                      aria-label={`Hapus ${name} dari riwayat nama`}
                      title={`Hapus ${name} dari riwayat`}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => onRemoveCustomerNameHistory(name)}
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>
            )}
        </div>

        <Button
          ref={checkoutButtonRef}
          className="w-full bg-accent text-ink hover:bg-accent/90 active:bg-accent disabled:bg-accent disabled:text-ink disabled:opacity-100 focus:outline-none focus:ring-2 focus:ring-accent focus:ring-offset-2 focus-visible:bg-accent focus-visible:ring-accent focus-visible:ring-offset-2"
          size="lg"
          disabled={loading}
          onClick={handleCheckoutClick}
        >
          {loading ? (
            <LoadingDots className="text-current" dotClassName="h-1.5 w-1.5" />
          ) : (
            <>
              {items.length === 0
                ? <X className="h-5 w-5" aria-hidden="true" />
                : <CheckCircle2 className="h-5 w-5" aria-hidden="true" />}
              Bayar {formatCurrency(totals.subtotal)}
            </>
          )}
        </Button>
      </div>
    </div>
  )
}
