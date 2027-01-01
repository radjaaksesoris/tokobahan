import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { Select } from '@/components/ui/Select'
import { formatCurrency, formatNumber, toTitleCase } from '@/lib/utils'
import { format } from 'date-fns'
import { id as localeId } from 'date-fns/locale'
import { Calendar, ChevronLeft, ChevronRight, CreditCard, Eye, Plus, Printer, Search, X } from 'lucide-react'
import { LoadingDots } from '@/components/ui/LoadingDots'
import { readOperationalSnapshot, updateOperationalSnapshot } from '@/lib/offlineOperationalSnapshot'
import { readOperationalTable } from '@/lib/offlineOperationalRepository'
import { toast } from 'sonner'
import { invokeReceiptPrint } from '@/lib/receiptPrint'
import { useReceiptPaperSize } from '@/lib/receiptPaperSize'
import { useAuthStore } from '@/store/useAuthStore'
import { getPaymentMethodLabel } from '@/lib/paymentMethods'
import { ReceiptPaymentMethod } from '@/components/ReceiptPaymentMethod'
import { getStockUnitCostForSale, getStockUnitsFromConversion, roundStockQuantity } from '@/lib/productUnits'
import { editOfflineSale, type SaleEditItemInput } from '@/lib/offlineSaleEdit'
import { assertCreditSaleCanChangePaymentMethod } from '@/lib/creditPayment'
import { PAYMENT_METHOD_LABELS, type PaymentMethod } from '@/lib/paymentMethods'
import { parseProductPrices, UNIT_LABELS, type Product } from '@/types'

interface SaleRow {
  id: string
  invoice_no: string
  total_amount: number
  total_cost: number
  total_profit: number
  payment_method: string
  cashier_id: string | null
  customer_id: string | null
  customer_name?: string | null
  amount_paid: number
  cash_received?: number | null
  created_at: string
}

interface HistoryRow extends SaleRow {
  history_at: string
  history_key: string
  history_type: 'sale' | 'customer-debt-payment'
  debt_payment_amount?: number
}

interface SaleItemRow {
  id: string
  product_id: string
  product_name: string
  unit: string
  quantity: number
  conversion: number
  returned_quantity: number
  returned_amount: number
  unit_price: number
  line_total: number
}

interface SaleItemWithReturns extends Omit<SaleItemRow, 'returned_quantity'> {
  sale_returns: Array<{ quantity: number; refund_amount: number }> | null
}

interface ReprintData {
  invoiceNo: string
  createdAt: string
  paymentMethod: string
  customerName: string | null
  total: number
  amountPaid: number
  cashReceived: number | null
  items: Array<{ name: string; unit: string; quantity: number; unitPrice: number; lineTotal: number }>
}

interface SaleEditDraft extends Omit<SaleEditItemInput, 'quantity' | 'unitPrice'> {
  quantity: string
  unitPrice: string
}

interface ReturnedSaleItem {
  id: string
  productName: string
  quantity: number
  unit: string
  refundAmount: number
}

const PAGE_SIZE = 20
type PageCursor = { history_at: string; history_key: string } | null

const jakartaDateFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Jakarta',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

function jakartaDateKey(value: string) {
  const parts = jakartaDateFormatter.formatToParts(new Date(value))
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value
  return `${get('year')}-${get('month')}-${get('day')}`
}

function formatJakartaDate(value: string, pattern: string) {
  const [year, month, day] = jakartaDateKey(value).split('-').map(Number)
  const timeParts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jakarta',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(value))
  const hour = Number(timeParts.find((part) => part.type === 'hour')?.value || 0)
  const minute = Number(timeParts.find((part) => part.type === 'minute')?.value || 0)
  return format(new Date(year, month - 1, day, hour, minute), pattern, { locale: localeId })
}

function TransactionTableSkeleton() {
  return (
    <div className="overflow-hidden rounded-xl border border-stone-200 bg-surface" role="status" aria-label="Memuat riwayat transaksi">
      <span className="sr-only">Memuat riwayat transaksi...</span>
      <div className="divide-y divide-stone-100">
        {Array.from({ length: 8 }, (_, index) => (
          <div key={index} className="grid grid-cols-[2.25rem_1.1fr_1fr_1fr_1fr_2.25rem] items-center gap-2 px-2 py-3 lg:grid-cols-[3rem_1.2fr_1.4fr_1fr_1fr_3rem] lg:px-4">
            {Array.from({ length: 6 }, (_, cell) => (
              <div
                key={cell}
                className={`h-3 rounded-full bg-muted/80 ${cell === 0 || cell === 5 ? 'mx-auto w-5' : 'w-full'}`}
              />
            ))}
          </div>
        ))}
      </div>
      <div className="flex justify-between border-t border-stone-100 p-4">
        <div className="h-8 w-24 rounded-lg bg-muted" />
        <div className="h-4 w-20 rounded-full bg-muted" />
        <div className="h-8 w-24 rounded-lg bg-muted" />
      </div>
    </div>
  )
}

export default function TransactionHistory() {
  const profile = useAuthStore((state) => state.profile)
  const [sales, setSales] = useState<HistoryRow[]>([])
  const [search, setSearch] = useState('')
  const [date, setDate] = useState('')
  const [page, setPage] = useState(0)
  const [cursorHistory, setCursorHistory] = useState<PageCursor[]>([null])
  const [loading, setLoading] = useState(true)
  const [hasLoaded, setHasLoaded] = useState(false)
  const [hasNextPage, setHasNextPage] = useState(false)
  const [selectedSale, setSelectedSale] = useState<SaleRow | null>(null)
  const [items, setItems] = useState<SaleItemRow[]>([])
  const [itemsLoading, setItemsLoading] = useState(false)
  const [returningItem, setReturningItem] = useState<SaleItemRow | null>(null)
  const [returnQuantity, setReturnQuantity] = useState('')
  const [returnReason, setReturnReason] = useState('')
  const [returnSaving, setReturnSaving] = useState(false)
  const [cachedAt, setCachedAt] = useState<number | null>(null)
  const [reprint, setReprint] = useState<ReprintData | null>(null)
  const receiptPaperSize = useReceiptPaperSize()
  const [paymentMethodSaving, setPaymentMethodSaving] = useState(false)
  const [creditCustomerName, setCreditCustomerName] = useState('')
  const [editingSale, setEditingSale] = useState(false)
  const [editHasReturns, setEditHasReturns] = useState(false)
  const [editSaving, setEditSaving] = useState(false)
  const [editProducts, setEditProducts] = useState<Product[]>([])
  const [editItems, setEditItems] = useState<SaleEditDraft[]>([])
  const [editReturnedItems, setEditReturnedItems] = useState<ReturnedSaleItem[]>([])
  const [editPaymentMethod, setEditPaymentMethod] = useState<PaymentMethod>('cash')
  const [editCustomerName, setEditCustomerName] = useState('')
  const loadRequestId = useRef(0)
  const dateInputRef = useRef<HTMLInputElement>(null)
  const returnBackdropPointerDown = useRef(false)

  useEffect(() => {
    const timer = window.setTimeout(loadSales, 250)
    return () => window.clearTimeout(timer)
  }, [date, page, search])

  async function loadSales() {
    const requestId = ++loadRequestId.current
    const term = search.trim().toLocaleLowerCase()
    const cursor = cursorHistory[page]
    setLoading(true)
    try {
      const snapshot = await readOperationalSnapshot()
      if (!snapshot) throw new Error('Data lokal belum disiapkan. Buka Pengaturan untuk mengambil data awal.')
      const [localSales, customers, customerDebtPayments] = await Promise.all([
        readOperationalTable<SaleRow>('sales', snapshot),
        readOperationalTable<{ id: string; name: string }>('customers', snapshot),
        readOperationalTable<{ id: string; sale_id: string; amount: number; paid_at: string }>('customer_debt_payments', snapshot),
      ])
      if (requestId !== loadRequestId.current) return
      const customerNames = new Map(customers.map((customer) => [customer.id, customer.name]))
      const customerName = (sale: SaleRow) =>
        sale.customer_id ? customerNames.get(sale.customer_id) || null : null
      const saleById = new Map(localSales.map((sale) => [sale.id, sale]))
      const matchesDate = (value: string) =>
        !date || jakartaDateKey(value) === date
      const matchesSearch = (sale: SaleRow, name: string | null, paymentLabel = '') =>
        !term ||
        sale.invoice_no.toLocaleLowerCase().includes(term) ||
        name?.toLocaleLowerCase().includes(term) ||
        paymentLabel.includes(term) ||
        sale.payment_method.toLocaleLowerCase().includes(term) ||
        getPaymentMethodLabel(sale.payment_method).toLocaleLowerCase().includes(term)
      const saleRows: HistoryRow[] = localSales
        .map((sale) => ({
          ...sale,
          customer_name: customerName(sale),
        }))
        .filter((sale) => matchesDate(sale.created_at) && matchesSearch(sale, sale.customer_name || null))
        .map((sale) => ({
          ...sale,
          history_at: sale.created_at,
          history_key: `sale:${sale.id}`,
          history_type: 'sale' as const,
        }))
      const paymentRows: HistoryRow[] = customerDebtPayments
        .filter((payment) => matchesDate(payment.paid_at))
        .map((payment) => {
          const sale = saleById.get(payment.sale_id)
          const name = sale ? customerName(sale) : null
          const linkedSale: SaleRow = sale || {
            id: payment.sale_id,
            invoice_no: '-',
            total_amount: 0,
            total_cost: 0,
            total_profit: 0,
            payment_method: 'credit',
            cashier_id: null,
            customer_id: null,
            customer_name: null,
            amount_paid: 0,
            created_at: payment.paid_at,
          }
          return {
            ...linkedSale,
            customer_name: name,
            history_at: payment.paid_at,
            history_key: `payment:${payment.id}`,
            history_type: 'customer-debt-payment' as const,
            debt_payment_amount: Number(payment.amount),
          }
        })
        .filter((payment) =>
          matchesSearch(payment, payment.customer_name || null, 'pelunasan hutang'),
        )
      const filtered = [...saleRows, ...paymentRows]
        .sort((a, b) =>
          b.history_at.localeCompare(a.history_at) || b.history_key.localeCompare(a.history_key),
        )
      const afterCursor = cursor
        ? filtered.filter((sale) =>
          sale.history_at < cursor.history_at ||
          sale.history_at === cursor.history_at && sale.history_key < cursor.history_key,
        )
        : filtered
      const visibleRows = afterCursor.slice(0, PAGE_SIZE)
      setSales(visibleRows)
      setHasNextPage(afterCursor.length > PAGE_SIZE)
      setCachedAt(Date.now())
      setHasLoaded(true)
      setLoading(false)
      return
    } catch (error) {
      if (requestId !== loadRequestId.current) return
      toast.error(`Gagal membaca riwayat lokal: ${error instanceof Error ? error.message : 'Kesalahan tidak diketahui'}`)
      setSales([])
      setHasNextPage(false)
      setHasLoaded(true)
      setLoading(false)
      return
    }
  }

  async function openDetails(sale: SaleRow) {
    setSelectedSale(sale)
    setItemsLoading(true)
    try {
      const snapshot = await readOperationalSnapshot()
      if (!snapshot) throw new Error('Data lokal belum disiapkan. Buka Pengaturan untuk mengambil data awal.')
      const [saleItems, saleReturns] = await Promise.all([
        readOperationalTable<SaleItemWithReturns & { sale_id: string; product_id: string; conversion: number }>('sale_items', snapshot),
        readOperationalTable<{
          sale_item_id: string
          quantity: number
          refund_amount: number
        }>('sale_returns', snapshot),
      ])
      const rows = saleItems.filter((item) => item.sale_id === sale.id)
      const returnsByItemId = new Map<string, typeof saleReturns>()
      for (const returned of saleReturns) {
        const current = returnsByItemId.get(returned.sale_item_id) || []
        current.push(returned)
        returnsByItemId.set(returned.sale_item_id, current)
      }
      setItems(rows.map((item) => {
        const returns = returnsByItemId.get(item.id) || []
        return {
          id: item.id,
          product_id: item.product_id,
          product_name: item.product_name,
          unit: item.unit,
          quantity: Number(item.quantity),
          conversion: Number(item.conversion),
          returned_quantity: returns.reduce((sum, returned) => sum + Number(returned.quantity), 0),
          returned_amount: returns.reduce((sum, returned) => sum + Number(returned.refund_amount), 0),
          unit_price: Number(item.unit_price),
          line_total: Number(item.line_total),
        }
      }))
      setItemsLoading(false)
      return
    } catch (error) {
      toast.error(`Gagal membaca rincian transaksi lokal: ${error instanceof Error ? error.message : 'Kesalahan tidak diketahui'}`)
      setItems([])
      setItemsLoading(false)
      return
    }
  }

  async function submitReturn() {
    if (!returningItem) return
    let localSnapshot
    try {
      localSnapshot = await readOperationalSnapshot()
    } catch (error) {
      toast.error(`Gagal memeriksa penyimpanan lokal: ${error instanceof Error ? error.message : 'Kesalahan tidak diketahui'}`)
      return
    }
    if (!localSnapshot) {
      toast.error('Data lokal belum disiapkan. Buka Pengaturan untuk mengambil data awal.')
      return
    }
    const quantity = roundStockQuantity(Number(returnQuantity))
    if (!Number.isFinite(quantity) || quantity <= 0 || !returnReason.trim()) {
      toast.error('Jumlah dan alasan retur wajib diisi')
      return
    }
    setReturnSaving(true)
    {
      try {
        await updateOperationalSnapshot((snapshot) => {
          const item = snapshot.tables.sale_items.find((row) => row.id === returningItem.id)
          if (!item) throw new Error('Barang transaksi tidak ditemukan di penyimpanan lokal')
          const sale = snapshot.tables.sales.find((row) => row.id === item.sale_id)
          const product = snapshot.tables.products.find((row) => row.id === item.product_id)
          if (!sale || !product) throw new Error('Transaksi atau produk tidak ditemukan di penyimpanan lokal')
          if (product.stock_unit_mode !== 'integer-base') {
            throw new Error(`Normalisasi stok ${product.name} terlebih dahulu di Pengaturan > Stok`)
          }
          const priorReturns = snapshot.tables.sale_returns.filter((row) => row.sale_item_id === item.id)
          const alreadyReturned = priorReturns.reduce((sum, row) => sum + Number(row.quantity), 0)
          const itemQuantity = Number(item.quantity)
          if (alreadyReturned + quantity > itemQuantity) {
            throw new Error('Jumlah retur melebihi jumlah terjual')
          }

          const roundMoney = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100
          const refund = roundMoney((quantity / itemQuantity) * Number(item.line_total))
          const conversion = Number(item.conversion)
          if (!Number.isFinite(conversion) || conversion <= 0) {
            throw new Error('Konversi satuan pada barang transaksi tidak valid')
          }
          const stockQuantity = getStockUnitsFromConversion(product, conversion, quantity)
          if (!Number.isFinite(stockQuantity) || stockQuantity <= 0) {
            throw new Error('Jumlah stok retur terlalu kecil untuk dicatat dengan presisi stok saat ini')
          }
          const priorPayments = snapshot.tables.customer_debt_payments
            .filter((payment) => payment.sale_id === sale.id)
            .reduce((sum, payment) => sum + Number(payment.amount), 0)
          const outstanding = Math.max(
            Number(sale.total_amount) - Number(sale.amount_paid) - priorPayments,
            0,
          )
          const cashRefund = sale.payment_method === 'credit'
            ? Math.max(refund - outstanding, 0)
            : refund
          const now = new Date().toISOString()
          const returnId = crypto.randomUUID()
          const restoredUnitCost = getStockUnitCostForSale(
            product,
            conversion,
            Number(item.line_cost) / itemQuantity,
          )

          return {
            snapshot: {
              ...snapshot,
              tables: {
                ...snapshot.tables,
                sale_returns: [...snapshot.tables.sale_returns, {
                  id: returnId,
                  sale_id: sale.id,
                  sale_item_id: item.id,
                  quantity,
                  refund_amount: refund,
                  cash_refund_amount: cashRefund,
                  reason: returnReason.trim(),
                  returned_by: profile?.id || null,
                  created_at: now,
                }],
                product_stock_batches: [...snapshot.tables.product_stock_batches, {
                  id: crypto.randomUUID(),
                  product_id: product.id,
                  quantity_received: stockQuantity,
                  quantity_remaining: stockQuantity,
                  unit_cost: restoredUnitCost,
                  vendor_id: null,
                  payment_status: 'lunas',
                  due_date: null,
                  received_at: now,
                  created_at: now,
                }],
                products: snapshot.tables.products.map((row) => row.id === product.id
                  ? { ...row, stock: roundStockQuantity(Number(row.stock) + stockQuantity), updated_at: now }
                  : row),
                sales: snapshot.tables.sales.map((row) => row.id === sale.id
                  ? {
                      ...row,
                      total_amount: Number(row.total_amount) - refund,
                      total_cost: Number(row.total_cost) - roundMoney((quantity / itemQuantity) * Number(item.line_cost)),
                      total_profit: Number(row.total_profit) - roundMoney((quantity / itemQuantity) * Number(item.line_profit)),
                    }
                  : row),
              },
            },
            result: undefined,
          }
        })
        toast.success('Retur berhasil diproses')
        setReturningItem(null)
        setSelectedSale(null)
        await loadSales()
      } catch (error) {
        toast.error(`Retur lokal gagal diproses: ${error instanceof Error ? error.message : 'Kesalahan tidak diketahui'}`)
      }
      setReturnSaving(false)
      return
    }
  }

  async function reprintSale() {
    if (!selectedSale || itemsLoading || items.length === 0) return
    let customerName: string | null = null
    if (selectedSale.customer_id) {
      try {
        const customers = await readOperationalTable<{ id: string; name: string }>('customers')
        customerName = customers.find((customer) => customer.id === selectedSale.customer_id)?.name || null
      } catch (error) {
        toast.error(`Gagal membaca pelanggan transaksi: ${error instanceof Error ? error.message : 'Kesalahan tidak diketahui'}`)
        return
      }
    }

    const receipt = {
      invoiceNo: selectedSale.invoice_no,
      createdAt: selectedSale.created_at,
      paymentMethod: selectedSale.payment_method,
      customerName,
      total: Number(selectedSale.total_amount),
      amountPaid: Number(selectedSale.amount_paid) || 0,
      cashReceived: selectedSale.cash_received == null ? null : Number(selectedSale.cash_received),
      items: items
        .map((item) => ({
        name: item.product_name,
        unit: item.unit,
        quantity: Math.max(0, Number(item.quantity) - item.returned_quantity),
        unitPrice: Number(item.unit_price),
        lineTotal: Math.max(0, Number(item.line_total) - item.returned_amount),
        }))
        .filter((item) => item.quantity > 0),
    }
    setReprint(receipt)
  }

  function printReprint() {
    try {
      invokeReceiptPrint(document.getElementById('receipt-print-root'))
      setReprint(null)
    } catch (error) {
      toast.error(`Gagal mencetak struk: ${error instanceof Error ? error.message : 'Kesalahan tidak diketahui'}`)
    }
  }

  async function startEditingSale() {
    if (!selectedSale || itemsLoading || items.length === 0) return
    try {
      const snapshot = await readOperationalSnapshot()
      if (!snapshot) throw new Error('Data lokal belum disiapkan. Buka Pengaturan untuk mengambil data awal.')
      const [products, customers] = await Promise.all([
        readOperationalTable<Product>('products', snapshot),
        readOperationalTable<{ id: string; name: string }>('customers', snapshot),
      ])
      const itemIds = new Set(items.map((item) => item.id))
      const hasReturns = snapshot.tables.sale_returns.some((row) =>
        row.sale_id === selectedSale.id || itemIds.has(String(row.sale_item_id)),
      )
      if (snapshot.tables.customer_debt_payments.some((row) => row.sale_id === selectedSale.id)) {
        throw new Error('Transaksi yang sudah memiliki cicilan hutang tidak dapat diedit')
      }
      const paymentMethod = selectedSale.payment_method.toLowerCase() as PaymentMethod
      const returnedQuantities = new Map<string, number>()
      if (hasReturns) {
        for (const saleReturn of snapshot.tables.sale_returns) {
          if (saleReturn.sale_id !== selectedSale.id && !itemIds.has(String(saleReturn.sale_item_id))) continue
          const itemId = String(saleReturn.sale_item_id || '')
          if (!itemIds.has(itemId)) {
            throw new Error('Data retur transaksi tidak terhubung ke barang yang valid')
          }
          returnedQuantities.set(
            itemId,
            (returnedQuantities.get(itemId) || 0) + Number(saleReturn.quantity),
          )
        }
      }
      const editableItems = items.flatMap((item) => {
        const remainingQuantity = Number(item.quantity) - (returnedQuantities.get(item.id) || 0)
        return remainingQuantity > 0
          ? [{ ...item, quantity: remainingQuantity }]
          : []
      })
      setEditReturnedItems(items.flatMap((item) => {
        const returnedQuantity = returnedQuantities.get(item.id) || 0
        return returnedQuantity > 0
          ? [{
              id: item.id,
              productName: item.product_name,
              quantity: returnedQuantity,
              unit: item.unit,
              refundAmount: item.returned_amount,
            }]
          : []
      }))
      setEditProducts(products)
      setEditHasReturns(hasReturns)
      setEditItems(editableItems.map((item) => ({
        sourceItemId: item.id,
        productId: item.product_id,
        unit: item.unit,
        quantity: String(item.quantity),
        unitPrice: String(item.unit_price),
      })))
      setEditPaymentMethod(Object.hasOwn(PAYMENT_METHOD_LABELS, paymentMethod) ? paymentMethod : 'cash')
      setEditCustomerName(customers.find((customer) => customer.id === selectedSale.customer_id)?.name || '')
      setEditingSale(true)
    } catch (error) {
      toast.error(`Gagal menyiapkan edit transaksi: ${error instanceof Error ? error.message : 'Kesalahan tidak diketahui'}`)
    }
  }

  function addEditItem() {
    setEditItems((current) => [...current, {
      sourceItemId: null,
      productId: '',
      unit: '',
      quantity: '',
      unitPrice: '',
    }])
  }

  function updateEditItem(index: number, changes: Partial<SaleEditDraft>) {
    setEditItems((current) => current.map((item, itemIndex) => itemIndex === index
      ? { ...item, ...changes }
      : item))
  }

  function changeEditProduct(index: number, productId: string) {
    if (!productId) {
      updateEditItem(index, { productId: '', unit: '', quantity: '', unitPrice: '' })
      return
    }
    const product = editProducts.find((entry) => entry.id === productId)
    if (!product) return
    const prices = parseProductPrices(product.prices)
    const price = prices.find((entry) => entry.unit === product.stock_unit) || prices[0]
    if (!price) {
      toast.error(`Produk ${product.name} belum memiliki satuan harga`)
      return
    }
    updateEditItem(index, { productId, unit: price.unit, unitPrice: String(price.price) })
  }

  async function saveSaleEdit() {
    if (!selectedSale) return
    if (editItems.some((item) =>
      !item.productId ||
      !item.unit ||
      !Number.isFinite(Number(item.quantity)) ||
      Number(item.quantity) <= 0 ||
      !Number.isFinite(Number(item.unitPrice)) ||
      Number(item.unitPrice) <= 0,
    )) {
      toast.error('Pilih barang dan lengkapi satuan, jumlah, serta harga terlebih dahulu')
      return
    }
    setEditSaving(true)
    try {
      await editOfflineSale({
        saleId: selectedSale.id,
        items: editItems.map((item) => ({
          ...item,
          quantity: roundStockQuantity(Number(item.quantity)),
          unitPrice: Number(item.unitPrice),
        })),
        paymentMethod: editPaymentMethod,
        customerName: editCustomerName,
      })
      toast.success('Transaksi berhasil diperbarui dan stok disesuaikan')
      setEditingSale(false)
      setSelectedSale(null)
      await loadSales()
    } catch (error) {
      toast.error(`Gagal mengedit transaksi: ${error instanceof Error ? error.message : 'Kesalahan tidak diketahui'}`)
    } finally {
      setEditSaving(false)
    }
  }

  async function changePaymentMethod(method: PaymentMethod) {
    if (!selectedSale || selectedSale.payment_method.toLowerCase() === method) return
    const customerName = creditCustomerName.trim()
    if (method === 'credit' && !customerName) {
      toast.error('Nama pelanggan wajib diisi untuk mengubah menjadi kredit')
      return
    }
    setPaymentMethodSaving(true)
    try {
      if (!await readOperationalSnapshot()) {
        throw new Error('Data lokal belum disiapkan. Buka Pengaturan untuk mengambil data awal.')
      }
      {
        let localCustomerId: string | null = null
        await updateOperationalSnapshot((snapshot) => {
          const sale = snapshot.tables.sales.find((row) => row.id === selectedSale.id)
          if (!sale) throw new Error('Transaksi tidak ditemukan di penyimpanan lokal')
          if (method !== 'credit') {
            assertCreditSaleCanChangePaymentMethod(sale, snapshot.tables.customer_debt_payments)
          }
          let customerId: string | null = null
          let customers = snapshot.tables.customers

          if (method === 'credit') {
            const normalizedName = customerName.toLocaleLowerCase()
            let customer = customers.find((row) =>
              String(row.normalized_name || String(row.name).trim().toLocaleLowerCase()) === normalizedName,
            )
            if (!customer) {
              customer = {
                id: crypto.randomUUID(),
                name: customerName,
                normalized_name: normalizedName,
                created_at: new Date().toISOString(),
              }
              customers = [...customers, customer]
            } else {
              customers = customers.map((row) => row.id === customer?.id
                ? { ...row, name: customerName }
                : row)
            }
            customerId = String(customer.id)
            localCustomerId = customerId
          }

          return {
            snapshot: {
              ...snapshot,
              tables: {
                ...snapshot.tables,
                customers,
                sales: snapshot.tables.sales.map((row) => row.id === sale.id
                  ? {
                      ...row,
                      payment_method: method,
                      customer_id: method === 'credit' ? customerId : null,
                      amount_paid: method === 'credit' ? 0 : Number(row.total_amount),
                      cash_received: null,
                    }
                  : row),
              },
            },
            result: undefined,
          }
        })
        const updatedSale = {
          ...selectedSale,
          payment_method: method,
          customer_id: method === 'credit' ? localCustomerId : null,
          amount_paid: method === 'credit' ? 0 : Number(selectedSale.total_amount),
          cash_received: null,
        }
        setSelectedSale(updatedSale)
        setSales((current) => current.map((sale) =>
          sale.id === updatedSale.id ? { ...sale, ...updatedSale } : sale,
        ))
        setCreditCustomerName('')
        toast.success(`Metode pembayaran diubah menjadi ${PAYMENT_METHOD_LABELS[method]}`)
        setPaymentMethodSaving(false)
        return
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Gagal mengubah metode pembayaran lokal')
      setPaymentMethodSaving(false)
      return
    }
  }

  function openDatePicker() {
    const dateInput = dateInputRef.current
    if (!dateInput) return
    if (typeof dateInput.showPicker === 'function') dateInput.showPicker()
    else dateInput.click()
  }

  return (
    <div className="mx-auto max-w-[1440px] space-y-6">
      <div className="page-header sticky top-[-1rem] z-30 -mx-4 -mt-4 flex flex-col gap-4 bg-ink px-4 py-4 text-white shadow-[0_3px_0_rgba(32,42,46,0.2)] sm:top-[-1.25rem] sm:-mx-5 sm:-mt-5 sm:px-5 lg:top-[-2rem] lg:-mx-8 lg:-mt-8 lg:flex-row lg:items-end lg:justify-between lg:px-8 lg:py-5">
        <div>
          <h2 className="text-3xl font-bold tracking-tight text-white">Riwayat Transaksi</h2>
          <p className="mt-1 text-sm text-accent">
            {cachedAt
              ? `Data lokal · Diperbarui ${format(new Date(cachedAt), 'dd MMM yyyy HH:mm', { locale: localeId })}`
              : 'Data lokal · Memuat...'}
          </p>
        </div>
        <div className="flex w-full items-center gap-2 sm:gap-3 lg:w-auto">
          <div className="relative min-w-0 flex-1 lg:w-80">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              aria-label="Cari nomor struk, pelanggan, atau metode pembayaran"
              className="pl-9 pr-10"
              placeholder="Cari no. struk / pelanggan"
              value={search}
              onChange={(event) => {
                setSearch(event.target.value)
                setPage(0)
                setCursorHistory([null])
              }}
            />
            {search && (
              <button
                type="button"
                aria-label="Reset pencarian"
                onClick={() => {
                  setSearch('')
                  setPage(0)
                  setCursorHistory([null])
                }}
                className="absolute right-1 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-ink"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
          <div className="relative h-10 w-[38%] min-w-[7.5rem] shrink-0 rounded-xl border border-accent bg-accent sm:w-48">
            <button
              type="button"
              onClick={openDatePicker}
              className="flex h-full w-full items-center gap-2 rounded-xl px-3 text-left text-sm text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
              aria-label={date ? `Filter tanggal transaksi: ${format(new Date(`${date}T00:00:00`), 'dd MMM yyyy', { locale: localeId })}` : 'Pilih tanggal transaksi'}
            >
              <Calendar className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="truncate">
                {date ? format(new Date(`${date}T00:00:00`), 'dd MMM yyyy', { locale: localeId }) : 'Tanggal'}
              </span>
            </button>
            <input
              ref={dateInputRef}
              className="pointer-events-none absolute h-px w-px opacity-0"
              type="date"
              value={date}
              onChange={(event) => {
                setDate(event.target.value)
                setPage(0)
                setCursorHistory([null])
                event.currentTarget.blur()
              }}
              aria-hidden="true"
              tabIndex={-1}
            />
          </div>
          {date && (
            <button
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border text-sm text-muted-foreground transition-colors hover:border-primary/40 hover:bg-primary/5 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
              onClick={() => {
                setDate('')
                setPage(0)
                setCursorHistory([null])
              }}
              title="Hapus filter tanggal"
              aria-label="Hapus filter tanggal"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border border-stone-200 bg-surface shadow-sm">
          {loading && !hasLoaded ? (
            <TransactionTableSkeleton />
          ) : sales.length === 0 ? (
            <p className="py-12 text-center text-muted-foreground">Belum ada transaksi yang cocok.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full table-fixed text-xs lg:min-w-[720px] lg:table-auto lg:text-sm">
                <thead className="border-b border-white/10 bg-ink text-center text-[11px] uppercase tracking-wide text-white">
                  <tr>
                    <th className="w-9 px-0.5 py-2 font-semibold lg:w-12 lg:px-3">No.</th>
                    <th className="px-0.5 py-2 font-semibold lg:px-3">Invoice</th>
                    <th className="px-0.5 py-2 font-semibold lg:px-3">
                      <span className="lg:hidden">Tanggal</span>
                      <span className="hidden lg:inline">Tanggal & waktu</span>
                    </th>
                    <th className="hidden px-3 py-2 font-semibold lg:table-cell">Pembayaran</th>
                    <th className="px-0.5 py-2 font-semibold lg:px-3">Total</th>
                    <th className="px-0.5 py-2 font-semibold lg:px-3">Laba</th>
                    <th className="w-9 px-0.5 py-2 lg:w-12 lg:px-3"><span className="sr-only">Aksi</span></th>
                  </tr>
                </thead>
                <tbody>
                  {sales.map((sale, index) => (
                    <tr
                      key={sale.history_key}
                      className={`border-b border-stone-100 transition-colors hover:bg-primary/5 ${
                        index % 2 === 0 ? 'bg-surface' : 'bg-muted/50'
                      }`}
                    >
                      <td className="px-1 py-2.5 text-center text-xs text-muted-foreground lg:px-4">{page * PAGE_SIZE + index + 1}</td>
                      <td className="px-1 py-2 text-center lg:px-4">
                        <div className="flex min-w-0 flex-col items-center leading-tight">
                          {sale.customer_name && <span className="w-full truncate text-[11px] font-semibold text-ink">{sale.customer_name}</span>}
                          <span className="w-full truncate text-[10px] font-medium text-muted-foreground lg:text-xs">{sale.invoice_no}</span>
                          {sale.history_type === 'customer-debt-payment' && (
                            <span className="w-full truncate text-[9px] font-semibold text-primary lg:text-[10px]">Pelunasan hutang</span>
                          )}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-1 py-2.5 text-center text-[11px] text-muted-foreground lg:px-4 lg:text-xs">
                        <span className="lg:hidden">{formatJakartaDate(sale.history_at || sale.created_at, 'dd MMM yy')}</span>
                        <span className="hidden lg:inline">{formatJakartaDate(sale.history_at || sale.created_at, 'dd MMM yyyy HH:mm')}</span>
                      </td>
                      <td className="hidden whitespace-nowrap px-4 py-2.5 text-center text-xs capitalize lg:table-cell">
                        <span className={`inline-flex w-20 justify-center rounded-full px-2.5 py-1 font-semibold ${
                          sale.history_type === 'customer-debt-payment'
                            ? 'bg-accent text-ink'
                            : sale.payment_method.toLowerCase() === 'cash'
                            ? 'bg-ink text-white'
                            : sale.payment_method.toLowerCase() === 'transfer'
                              ? 'bg-accent text-ink'
                              : sale.payment_method.toLowerCase() === 'credit'
                                ? 'bg-red-600 text-white'
                                : 'bg-emerald-100 text-emerald-800'
                        }`}>
                          {sale.history_type === 'customer-debt-payment'
                            ? 'Pelunasan'
                            : getPaymentMethodLabel(sale.payment_method)}
                        </span>
                      </td>
                      <td className="truncate px-1 py-2.5 text-center text-xs font-semibold text-ink lg:px-4 lg:text-sm">
                        {formatCurrency(sale.debt_payment_amount ?? Number(sale.total_amount))}
                      </td>
                      <td className="truncate px-1 py-2.5 text-center text-[11px] font-medium text-emerald-600 lg:px-4 lg:text-xs">
                        {sale.history_type === 'customer-debt-payment' ? '—' : formatCurrency(Number(sale.total_profit))}
                      </td>
                      <td className="px-1 py-2 text-center lg:px-3">
                        {sale.invoice_no !== '-' && (
                          <button
                            className="rounded-lg p-1.5 text-muted-foreground hover:bg-primary/10 hover:text-primary"
                            onClick={() => openDetails(sale)}
                            title={`Lihat ${sale.invoice_no}`}
                            aria-label={`Lihat detail ${sale.invoice_no}`}
                          >
                            <Eye className="h-4 w-4" />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {hasLoaded && (page > 0 || hasNextPage) && (
            <div className="flex items-center justify-between border-t border-stone-100 p-4">
              <button
                className="flex items-center gap-1 rounded-lg border px-3 py-1.5 text-sm disabled:opacity-40"
                disabled={page === 0}
                onClick={() => {
                  setCursorHistory((current) => current.slice(0, -1))
                  setPage((current) => current - 1)
                }}
              >
                <ChevronLeft className="h-4 w-4" /> Sebelumnya
              </button>
              <span className="text-xs text-muted-foreground">Halaman {formatNumber(page + 1)}</span>
              <button
                className="flex items-center gap-1 rounded-lg border px-3 py-1.5 text-sm disabled:opacity-40"
                disabled={!hasNextPage}
                onClick={() => {
                  const lastSale = sales[sales.length - 1]
                  if (!lastSale) return
                  setCursorHistory((current) => [...current.slice(0, page + 1), {
                    history_at: lastSale.history_at,
                    history_key: lastSale.history_key,
                  }])
                  setPage((current) => current + 1)
                }}
              >
                Berikutnya <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          )}
      </div>

      {selectedSale && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setSelectedSale(null)}>
          <Card className="max-h-[85vh] w-full max-w-lg overflow-auto" onClick={(event) => event.stopPropagation()}>
            <CardHeader className="flex-row items-start justify-between border-b border-stone-100">
              <div>
                <p className="text-xs uppercase tracking-wider text-muted-foreground">Detail transaksi</p>
                <CardTitle className="mt-1">{selectedSale.invoice_no}</CardTitle>
                <p className="mt-1 text-xs text-muted-foreground">
                  {formatJakartaDate(selectedSale.created_at, 'dd MMMM yyyy HH:mm')}
                </p>
              </div>
              <button type="button" onClick={() => setSelectedSale(null)} aria-label="Tutup detail" className="flex h-10 w-10 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted">
                <X className="h-5 w-5 text-muted-foreground" />
              </button>
            </CardHeader>
            <CardContent className="space-y-4 pt-4">
              {itemsLoading ? (
                <div className="flex justify-center py-6"><LoadingDots className="text-primary" dotClassName="h-1.5 w-1.5" /></div>
              ) : (
                <div className="divide-y divide-stone-100">
                  {items
                    .filter((item) => item.quantity - item.returned_quantity > 0)
                    .map((item) => (
                    <div key={item.id} className="flex justify-between gap-3 py-3 text-sm">
                      <div>
                        <p className="font-medium">{item.product_name}</p>
                        <p className="text-xs text-muted-foreground">
                          {item.quantity - item.returned_quantity} {item.unit} tersisa
                          {' · '}
                          {formatCurrency(Number(item.unit_price))}
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="font-semibold">{formatCurrency(Math.max(0, Number(item.line_total) - item.returned_amount))}</p>
                        {item.returned_quantity >= item.quantity ? (
                          <span className="mt-1 inline-block text-xs font-semibold text-muted-foreground">Sudah diretur</span>
                        ) : (
                          <button type="button" className="mt-1 text-xs font-semibold text-primary hover:underline" onClick={() => { setReturningItem(item); setReturnQuantity(String(item.quantity - item.returned_quantity)); setReturnReason('') }}>
                            Retur
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
              <Button
                type="button"
                variant="outline"
                className="w-full"
                disabled={itemsLoading || items.length === 0}
                onClick={() => void startEditingSale()}
              >
                Edit transaksi
              </Button>
              <Button
                type="button"
                variant="outline"
                className="w-full"
                disabled={itemsLoading || items.length === 0}
                onClick={reprintSale}
              >
                <Printer className="mr-2 h-4 w-4" /> Cetak ulang
              </Button>
              <div className="rounded-xl border border-sky-200 bg-sky-50/60 p-3">
                <div className="flex items-center gap-2 text-sm font-semibold text-sky-900">
                  <CreditCard className="h-4 w-4" /> Koreksi metode pembayaran
                </div>
                <p className="mt-1 text-xs text-sky-800/80">Gunakan jika transaksi salah memilih metode pembayaran.</p>
                {selectedSale.payment_method.toLowerCase() !== 'credit' && (
                  <Input
                    value={creditCustomerName}
                    onChange={(event) => setCreditCustomerName(toTitleCase(event.target.value))}
                    placeholder="Nama pelanggan untuk kredit"
                    className="mt-3 bg-white"
                    disabled={paymentMethodSaving}
                  />
                )}
                <div className="mt-3 grid grid-cols-2 gap-2">
                  {(Object.entries(PAYMENT_METHOD_LABELS) as Array<[PaymentMethod, string]>).map(([method, label]) => (
                    <Button
                      key={method}
                      type="button"
                      variant={selectedSale.payment_method.toLowerCase() === method ? 'primary' : 'outline'}
                      disabled={paymentMethodSaving || selectedSale.payment_method.toLowerCase() === method}
                      onClick={() => void changePaymentMethod(method)}
                    >
                      {label}
                    </Button>
                  ))}
                </div>
              </div>
              {returningItem && (
                <div
                  className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4"
                  onPointerDown={(event) => {
                    returnBackdropPointerDown.current = event.target === event.currentTarget
                  }}
                  onPointerUp={(event) => {
                    const releasedOnBackdrop = event.target === event.currentTarget
                    if (returnBackdropPointerDown.current && releasedOnBackdrop && !returnSaving) {
                      setReturningItem(null)
                    }
                    returnBackdropPointerDown.current = false
                  }}
                  onPointerCancel={() => { returnBackdropPointerDown.current = false }}
                >
                  <Card className="w-full max-w-md" onClick={(event) => event.stopPropagation()}>
                    <CardHeader className="flex-row items-start justify-between border-b border-stone-100">
                      <div><CardTitle>Retur item</CardTitle><p className="mt-1 text-xs text-muted-foreground">{returningItem.product_name}</p></div>
                      <button type="button" onClick={() => setReturningItem(null)} aria-label="Tutup"><X className="h-5 w-5 text-muted-foreground" /></button>
                    </CardHeader>
                    <CardContent className="space-y-4 pt-4">
                      <Input type="number" min="1" max={returningItem.quantity} step="1" value={returnQuantity} onChange={(event) => setReturnQuantity(event.target.value)} placeholder="Jumlah retur" />
                      <Input value={returnReason} onChange={(event) => setReturnReason(toTitleCase(event.target.value))} placeholder="Alasan retur" />
                      <button type="button" className="w-full rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50" disabled={returnSaving} onClick={() => void submitReturn()}>
                        {returnSaving ? 'Memproses...' : 'Proses retur'}
                      </button>
                    </CardContent>
                  </Card>
                </div>
              )}
              <div className="border-t border-stone-200 pt-3 text-sm">
                <div className="flex justify-between"><span>Total</span><strong>{formatCurrency(Number(selectedSale.total_amount))}</strong></div>
                <div className="mt-1 flex justify-between text-emerald-600"><span>Laba</span><strong>{formatCurrency(Number(selectedSale.total_profit))}</strong></div>
              </div>
            </CardContent>
          </Card>
        </div>
      )}
      {editingSale && selectedSale && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4" onClick={() => !editSaving && setEditingSale(false)}>
          <Card className="max-h-[90vh] w-full max-w-2xl overflow-auto" onClick={(event) => event.stopPropagation()}>
            <CardHeader className="flex-row items-start justify-between border-b border-stone-100">
              <div>
                <p className="text-xs uppercase tracking-wider text-muted-foreground">Koreksi transaksi</p>
                <CardTitle className="mt-1">{selectedSale.invoice_no}</CardTitle>
                <p className="mt-1 text-xs text-muted-foreground">
                  {editHasReturns
                    ? 'Barang yang sudah diretur tetap tercatat di riwayat. Koreksi barang yang belum diretur atau tambahkan barang baru.'
                    : 'Stok dan total akan dihitung ulang saat disimpan.'}
                </p>
              </div>
              <button type="button" onClick={() => setEditingSale(false)} disabled={editSaving} aria-label="Tutup edit transaksi" className="flex h-10 w-10 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted disabled:opacity-50">
                <X className="h-5 w-5 text-muted-foreground" />
              </button>
            </CardHeader>
            <CardContent className="space-y-4 pt-4">
              <div className="space-y-3">
                {editReturnedItems.length > 0 && (
                  <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-3">
                    <p className="text-xs font-semibold text-amber-900">Barang yang sudah diretur · riwayat tetap</p>
                    {editReturnedItems.map((item) => (
                      <div key={item.id} className="flex items-center justify-between gap-3 text-sm text-amber-950">
                        <span className="min-w-0 truncate">
                          {item.productName} · {item.quantity} {UNIT_LABELS[item.unit] || item.unit}
                        </span>
                        <span className="shrink-0">{formatCurrency(item.refundAmount)}</span>
                      </div>
                    ))}
                  </div>
                )}
                {editHasReturns && (
                  <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                    Total setelah retur: {formatCurrency(selectedSale.total_amount)}
                  </div>
                )}
                {editItems.map((item, index) => {
                  const product = editProducts.find((entry) => entry.id === item.productId)
                  const prices = product ? parseProductPrices(product.prices) : []
                  const itemTotal = (Number(item.quantity) || 0) * (Number(item.unitPrice) || 0)
                  return (
                    <div key={item.sourceItemId || `new-${index}`} className="grid grid-cols-1 gap-2 rounded-xl border border-stone-200 p-3 sm:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)_minmax(0,1.7fr)] sm:items-end">
                      <label className="min-w-0 text-xs font-semibold text-muted-foreground">
                        Barang
                        <Select
                          value={item.productId || ''}
                          disabled={editSaving}
                          onChange={(productId) => changeEditProduct(index, productId)}
                          aria-label={`Barang baris ${index + 1}`}
                          className="mt-1 w-full min-w-0"
                          searchable
                          compact
                          selectedLabel={product?.name}
                          options={[
                            { value: '', label: 'Pilih barang' },
                            ...editProducts.filter((entry) => entry.is_active).map((entry) => ({
                              value: entry.id,
                              label: entry.name,
                            })),
                          ]}
                        />
                      </label>
                      <label className="text-xs font-semibold text-muted-foreground">
                        Satuan
                        <Select
                          value={item.unit}
                          disabled={editSaving || !product}
                          onChange={(unit) => {
                            const price = prices.find((entry) => entry.unit === unit)
                            updateEditItem(index, {
                              unit,
                              unitPrice: price ? String(price.price) : item.unitPrice,
                            })
                          }}
                          aria-label={`Satuan baris ${index + 1}`}
                          className="mt-1 w-full min-w-0"
                          options={[
                            { value: '', label: 'Pilih satuan' },
                            ...prices.map((price) => ({
                              value: price.unit,
                              label: UNIT_LABELS[price.unit] || price.unit,
                            })),
                          ]}
                        />
                      </label>
                      <div className="grid min-w-0 grid-cols-2 gap-2">
                        <label className="min-w-0 text-xs font-semibold text-muted-foreground">
                          Jumlah
                          <Input
                            type="number"
                            min="1"
                            step="1"
                            value={item.quantity}
                            disabled={editSaving}
                            onChange={(event) => updateEditItem(index, { quantity: event.target.value })}
                            className="mt-1 bg-white px-2 text-sm"
                          />
                        </label>
                        <label className="min-w-0 text-xs font-semibold text-muted-foreground">
                          Harga
                          <Input
                            type="number"
                            min="1"
                            step="any"
                            value={item.unitPrice}
                            disabled={editSaving}
                            onChange={(event) => updateEditItem(index, { unitPrice: event.target.value })}
                            className="mt-1 bg-white px-2 text-sm"
                          />
                        </label>
                      </div>
                      <div className="flex items-center justify-between border-t border-stone-100 pt-2 text-sm sm:col-span-3">
                        <span className="text-muted-foreground">Total item</span>
                        <strong className="text-ink">{formatCurrency(itemTotal)}</strong>
                      </div>
                    </div>
                  )
                })}
                <Button type="button" variant="outline" disabled={editSaving} onClick={addEditItem} className="w-full">
                  <Plus className="mr-2 h-4 w-4" /> Tambah barang
                </Button>
              </div>
              {editHasReturns ? (
                <div className="rounded-xl border border-stone-200 px-3 py-2 text-sm text-muted-foreground">
                  Barang yang sudah diretur tetap tercatat dalam histori. Barang lainnya dapat dikoreksi. Metode pembayaran tetap: {PAYMENT_METHOD_LABELS[editPaymentMethod]}
                  {editCustomerName ? ` · Pelanggan: ${editCustomerName}` : ''}
                </div>
              ) : <div className="grid gap-3 sm:grid-cols-2">
                <label className="text-xs font-semibold text-muted-foreground">
                  Metode pembayaran
                  <select
                    value={editPaymentMethod}
                    disabled={editSaving}
                    onChange={(event) => setEditPaymentMethod(event.target.value as PaymentMethod)}
                    className="mt-1 w-full rounded-lg border border-stone-200 bg-white px-3 py-2.5 text-sm font-normal text-ink"
                  >
                    {Object.entries(PAYMENT_METHOD_LABELS).map(([value, label]) => (
                      <option key={value} value={value}>{label}</option>
                    ))}
                  </select>
                </label>
                <label className="text-xs font-semibold text-muted-foreground">
                  Nama pelanggan{editPaymentMethod === 'credit' ? ' (wajib untuk kredit)' : ''}
                  <Input
                    value={editCustomerName}
                    disabled={editSaving}
                    onChange={(event) => setEditCustomerName(toTitleCase(event.target.value))}
                    placeholder="Nama pelanggan"
                    className="mt-1 bg-white"
                  />
                </label>
              </div>}
              <div className="flex items-center justify-between border-t border-stone-200 pt-3">
                <span className="text-sm font-semibold text-muted-foreground">
                  Total baru
                </span>
                <strong className="text-lg text-ink">
                  {formatCurrency(editItems.reduce(
                    (total, item) => total + (Number(item.quantity) || 0) * (Number(item.unitPrice) || 0),
                    0,
                  ))}
                </strong>
              </div>
              <div className="flex gap-2">
                <Button type="button" variant="outline" className="flex-1" disabled={editSaving} onClick={() => setEditingSale(false)}>
                  Batal
                </Button>
                <Button
                  type="button"
                  className="flex-1"
                  disabled={editSaving || (editHasReturns && editItems.length === 0)}
                  onClick={() => void saveSaleEdit()}
                >
                  {editSaving ? <LoadingDots className="text-current" dotClassName="h-1.5 w-1.5" /> : 'Simpan perubahan'}
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      )}
      {reprint && createPortal(
        <>
          <div id="receipt-print-root" aria-hidden="true">
            <HistoryReceiptDocument receipt={reprint} />
          </div>
          <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/45 p-0 print:hidden sm:items-center sm:p-4">
            <Card className="w-full max-w-md rounded-t-2xl sm:rounded-2xl">
              <CardHeader className="flex-row items-start justify-between">
                <div>
                  <p className="text-xs font-bold uppercase tracking-[0.16em] text-primary">{`Cetak ulang struk ${receiptPaperSize} mm`}</p>
                  <CardTitle className="mt-1">{reprint.invoiceNo}</CardTitle>
                  <p className="mt-1 text-sm text-muted-foreground">{formatCurrency(reprint.total)}</p>
                </div>
                <button type="button" onClick={() => setReprint(null)} aria-label="Tutup pratinjau struk">
                  <X className="h-5 w-5 text-muted-foreground" />
                </button>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="receipt-preview-frame">
                  <HistoryReceiptDocument receipt={reprint} />
                </div>
                <div className="flex gap-2">
                  <Button type="button" variant="outline" className="flex-1" onClick={() => setReprint(null)}>
                    Batal
                  </Button>
                  <Button type="button" className="flex-1" onClick={printReprint}>
                    <Printer className="mr-2 h-4 w-4" /> Cetak
                  </Button>
                </div>
              </CardContent>
            </Card>
          </div>
        </>,
        document.body
      )}
    </div>
  )
}

function HistoryReceiptDocument({ receipt }: { receipt: ReprintData }) {
  return (
    <article className="receipt-document">
      <header className="receipt-header">
        <div className="receipt-brand">
          <img src={`${import.meta.env.BASE_URL}logo-radja.png`} alt="Logo RAJA Aksesoris" />
          <div className="receipt-brand-copy">
            <strong>RAJA AKSESORIS</strong>
            <span>Konveksi</span>
          </div>
        </div>
        <span className="receipt-title">Struk Penjualan</span>
      </header>
      <div className="receipt-rule" />
      <div className="receipt-meta">
        <span>No. {receipt.invoiceNo}</span>
        <span>{new Date(receipt.createdAt).toLocaleString('id-ID')}</span>
      </div>
      {receipt.customerName && <div className="receipt-customer">Pelanggan: <strong>{receipt.customerName}</strong></div>}
      <div className="receipt-rule" />
      <div className="receipt-items">
        {receipt.items.filter((item) => item.quantity > 0).map((item, index) => (
          <div key={`${item.name}-${index}`} className="receipt-item">
            <div>{item.name}</div>
            <div className="receipt-item-detail">
              <span>{item.quantity} {item.unit} × {formatCurrency(item.unitPrice)}</span>
              <strong>{formatCurrency(item.lineTotal)}</strong>
            </div>
          </div>
        ))}
      </div>
      <div className="receipt-rule" />
      <div className="receipt-total receipt-total-highlight">
        <span>TOTAL</span>
        <strong>{formatCurrency(receipt.total)}</strong>
      </div>
      <ReceiptPaymentMethod method={receipt.paymentMethod} />
      {receipt.paymentMethod === 'credit' && receipt.amountPaid > 0 && (
        <>
          <div className="receipt-summary"><span>Dibayar sebagian</span><span>{formatCurrency(receipt.amountPaid)}</span></div>
          <div className="receipt-summary receipt-summary-debt"><span>Sisa hutang</span><span>{formatCurrency(Math.max(0, receipt.total - receipt.amountPaid))}</span></div>
        </>
      )}
      {receipt.paymentMethod === 'cash' && (
        <>
          <div className="receipt-summary">
            <span>Uang diterima</span>
            <span>{receipt.cashReceived === null ? 'Tidak tercatat' : formatCurrency(receipt.cashReceived)}</span>
          </div>
          <div className="receipt-summary receipt-change">
            <span>Kembalian</span>
            <span>
              {receipt.cashReceived === null
                ? 'Tidak tercatat'
                : formatCurrency(Math.max(0, receipt.cashReceived - receipt.total))}
            </span>
          </div>
        </>
      )}
      <footer className="receipt-center receipt-footer">Terima kasih</footer>
    </article>
  )
}
