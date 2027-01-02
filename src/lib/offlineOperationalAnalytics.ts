import type { OperationalSnapshot } from '@/lib/offlineOperationalSnapshot'
import { getStockConversion } from '@/lib/productUnits'
import { parseProductPrices, type ProductPrice } from '@/types'

export interface SalesSummary {
  total_revenue: number
  total_sales: number
  total_credit: number
  total_cost: number
  total_profit: number
  transaction_count: number
}

export interface DailySummaryRow extends SalesSummary {
  sale_date: string
}

export interface VendorPaymentRow {
  total_amount: number
  paid_date: string
}

export interface PaymentMethodSummary {
  amount: number
  transaction_count: number
}

export type PaymentMethodSummaries = Record<'cash' | 'credit' | 'transfer' | 'qris', PaymentMethodSummary>

export interface LowStockProduct {
  id: string
  name: string
  stock: number
  min_stock: number
  stock_unit: string
  stock_conversion: number
  prices: ProductPrice[]
}

export interface DashboardAnalytics {
  todaySales: number
  todayTransactionValue: number
  todayProfit: number
  todayOrders: number
  todayCustomerDebtPayments: PaymentSummary
  todayVendorDebtPayments: PaymentSummary
  todayPaymentCounts: {
    cash: number
    credit: number
    transfer: number
    qris: number
  }
  todayPaymentTotals: {
    cash: number
    credit: number
    transfer: number
    qris: number
  }
  totalProducts: number
  lowStock: number
  lowStockProducts: LowStockProduct[]
  totalAset: number
}

export interface PaymentSummary {
  amount: number
  count: number
}

const jakartaDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Jakarta',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

function asRows(snapshot: OperationalSnapshot, table: keyof OperationalSnapshot['tables']) {
  return snapshot.tables[table] as Record<string, unknown>[]
}

function asNumber(value: unknown) {
  const number = Number(value ?? 0)
  if (!Number.isFinite(number)) throw new Error('Angka pada snapshot operasional lokal tidak valid')
  return number
}

function timestamp(value: unknown) {
  const result = typeof value === 'string' || value instanceof Date ? new Date(value).getTime() : NaN
  if (!Number.isFinite(result)) throw new Error('Tanggal pada snapshot operasional lokal tidak valid')
  return result
}

function dateInJakarta(value: unknown) {
  const parts = jakartaDateFormatter.formatToParts(new Date(timestamp(value)))
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value
  const year = part('year')
  const month = part('month')
  const day = part('day')
  if (!year || !month || !day) throw new Error('Tanggal pada snapshot operasional lokal tidak valid')
  return `${year}-${month}-${day}`
}

function jakartaDayRange(value: Date) {
  const start = new Date(`${dateInJakarta(value)}T00:00:00+07:00`)
  return {
    start,
    end: new Date(start.getTime() + 24 * 60 * 60 * 1000 - 1),
  }
}

function inRange(value: unknown, start: Date, end: Date) {
  const time = timestamp(value)
  return time >= start.getTime() && time <= end.getTime()
}

function emptySummary(): SalesSummary {
  return {
    total_revenue: 0,
    total_sales: 0,
    total_credit: 0,
    total_cost: 0,
    total_profit: 0,
    transaction_count: 0,
  }
}

function summarizeSales(
  snapshot: OperationalSnapshot,
  start: Date,
  end: Date,
) {
  const summary = emptySummary()
  const daily = new Map<string, DailySummaryRow>()
  const paymentMethods: PaymentMethodSummaries = {
    cash: { amount: 0, transaction_count: 0 },
    credit: { amount: 0, transaction_count: 0 },
    transfer: { amount: 0, transaction_count: 0 },
    qris: { amount: 0, transaction_count: 0 },
  }
  const paymentTotals = { cash: 0, credit: 0, transfer: 0, qris: 0 }
  const paymentCounts = { cash: 0, credit: 0, transfer: 0, qris: 0 }
  let transactionValue = 0
  const getDay = (date: string) => {
    let row = daily.get(date)
    if (!row) {
      row = { sale_date: date, ...emptySummary() }
      daily.set(date, row)
    }
    return row
  }

  for (const sale of asRows(snapshot, 'sales')) {
    if (!inRange(sale.created_at, start, end)) continue
    const date = dateInJakarta(sale.created_at)
    const amountPaid = asNumber(sale.amount_paid)
    const totalAmount = asNumber(sale.total_amount)
    const credit = sale.payment_method === 'credit' ? asNumber(sale.total_amount) : 0
    const cost = asNumber(sale.total_cost)
    const profit = asNumber(sale.total_profit)
    summary.total_revenue += amountPaid
    summary.total_sales += totalAmount
    summary.total_credit += credit
    summary.total_cost += cost
    summary.total_profit += profit
    summary.transaction_count += 1
    const method = String(sale.payment_method || '').toLowerCase()
    const paymentKey = method === 'qr' ? 'qris' : method
    if (paymentKey === 'cash' || paymentKey === 'credit' || paymentKey === 'transfer' || paymentKey === 'qris') {
      paymentMethods[paymentKey].amount += totalAmount
      paymentMethods[paymentKey].transaction_count += 1
      paymentCounts[paymentKey] += 1
      paymentTotals[paymentKey] += paymentKey === 'credit' ? asNumber(sale.total_amount) : amountPaid
    }
    if (method !== 'credit') transactionValue += totalAmount
    const row = getDay(date)
    row.total_revenue += amountPaid
    row.total_sales += totalAmount
    row.total_credit += credit
    row.total_cost += cost
    row.total_profit += profit
    row.transaction_count += 1
  }

  for (const payment of asRows(snapshot, 'customer_debt_payments')) {
    if (!inRange(payment.paid_at, start, end)) continue
    const amount = asNumber(payment.amount)
    summary.total_revenue += amount
    getDay(dateInJakarta(payment.paid_at)).total_revenue += amount
  }

  for (const saleReturn of asRows(snapshot, 'sale_returns')) {
    if (!inRange(saleReturn.created_at, start, end)) continue
    const cashRefund = asNumber(saleReturn.cash_refund_amount)
    summary.total_revenue -= cashRefund
    getDay(dateInJakarta(saleReturn.created_at)).total_revenue -= cashRefund
  }

  return {
    summary,
    dailySummary: [...daily.values()].sort((left, right) => left.sale_date.localeCompare(right.sale_date)),
    paymentMethods,
    paymentTotals,
    paymentCounts,
    transactionValue,
  }
}

export function getLocalReportAnalytics(
  snapshot: OperationalSnapshot,
  start: Date,
  end: Date,
) {
  const { summary, dailySummary, paymentMethods } = summarizeSales(snapshot, start, end)
  const vendorPayments = new Map<string, number>()
  for (const payment of asRows(snapshot, 'vendor_debt_payments')) {
    if (!inRange(payment.paid_at, start, end)) continue
    const date = dateInJakarta(payment.paid_at)
    vendorPayments.set(date, (vendorPayments.get(date) || 0) + asNumber(payment.amount))
  }
  return {
    summary,
    dailySummary,
    paymentMethods,
    vendorPayments: [...vendorPayments.entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([paid_date, total_amount]) => ({ paid_date, total_amount })),
  }
}

export function getLocalDashboardAnalytics(
  snapshot: OperationalSnapshot,
  now = new Date(),
): DashboardAnalytics {
  const { start: todayStart, end: todayEnd } = jakartaDayRange(now)
  const {
    summary: todaySummary,
    paymentTotals: todayPaymentTotals,
    paymentCounts: todayPaymentCounts,
    transactionValue: todayTransactionValue,
  } = summarizeSales(snapshot, todayStart, todayEnd)
  const todayCustomerDebtPayments = { amount: 0, count: 0 }
  const todayVendorDebtPayments = { amount: 0, count: 0 }
  for (const sale of asRows(snapshot, 'sales')) {
    if (sale.payment_method !== 'credit' || !inRange(sale.created_at, todayStart, todayEnd)) continue
    const amountPaid = asNumber(sale.amount_paid)
    if (amountPaid <= 0) continue
    todayCustomerDebtPayments.amount += amountPaid
    todayCustomerDebtPayments.count += 1
  }
  for (const payment of asRows(snapshot, 'customer_debt_payments')) {
    if (!inRange(payment.paid_at, todayStart, todayEnd)) continue
    todayCustomerDebtPayments.amount += asNumber(payment.amount)
    todayCustomerDebtPayments.count += 1
  }
  for (const payment of asRows(snapshot, 'vendor_debt_payments')) {
    if (!inRange(payment.paid_at, todayStart, todayEnd)) continue
    todayVendorDebtPayments.amount += asNumber(payment.amount)
    todayVendorDebtPayments.count += 1
  }
  for (const saleReturn of asRows(snapshot, 'sale_returns')) {
    if (!inRange(saleReturn.created_at, todayStart, todayEnd)) continue
    todayPaymentTotals.cash -= asNumber(saleReturn.cash_refund_amount)
  }
  const activeProducts = asRows(snapshot, 'products')
    .filter((product) => product.is_active === true)
  const lowStockProducts = activeProducts
    .filter((product) => asNumber(product.stock) <= asNumber(product.min_stock))
    .sort((left, right) => String(left.name || '').localeCompare(String(right.name || '')))
  const lowStock = lowStockProducts.length
  // Total aset = nilai stok saat ini dari sisa batch (sisa × HPP per batch).
  const totalAset = asRows(snapshot, 'product_stock_batches')
    .reduce((total, batch) => total + asNumber(batch.quantity_remaining) * asNumber(batch.unit_cost), 0)

  return {
    todaySales: todaySummary.total_revenue,
    todayTransactionValue,
    todayProfit: todaySummary.total_profit,
    todayOrders: todaySummary.transaction_count,
    todayCustomerDebtPayments,
    todayVendorDebtPayments,
    todayPaymentCounts,
    todayPaymentTotals,
    totalProducts: activeProducts.length,
    lowStock,
    totalAset,
    lowStockProducts: lowStockProducts.slice(0, 100).map((product) => ({
      id: String(product.id),
      name: String(product.name || ''),
      stock: asNumber(product.stock),
      min_stock: asNumber(product.min_stock),
      stock_unit: String(product.stock_unit || 'satuan'),
      stock_conversion: getStockConversion(product),
      prices: parseProductPrices(product.prices),
    })),
  }
}
