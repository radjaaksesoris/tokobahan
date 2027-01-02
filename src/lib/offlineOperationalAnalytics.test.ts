import { describe, expect, it } from 'vitest'
import {
  OPERATIONAL_SNAPSHOT_TABLES,
  type OperationalSnapshot,
} from './offlineOperationalSnapshot'
import {
  getLocalDashboardAnalytics,
  getLocalReportAnalytics,
} from './offlineOperationalAnalytics'

function createSnapshot(overrides: Partial<OperationalSnapshot['tables']> = {}): OperationalSnapshot {
  const tables = Object.fromEntries(OPERATIONAL_SNAPSHOT_TABLES.map((table) => [table, []]))
  return {
    format: 'tokobahan-operational-backup',
    version: '3',
    generated_at: '2026-10-01T00:00:00.000Z',
    generated_by: 'admin-1',
    tables: { ...tables, ...overrides } as OperationalSnapshot['tables'],
  }
}

describe('offline operational analytics', () => {
  it('subtracts cash returns from revenue after additional items are added to the sale', () => {
    const snapshot = createSnapshot({
      sales: [{
        id: 'sale-1',
        created_at: '2026-10-01T10:00:00.000Z',
        amount_paid: 40,
        total_amount: 30,
        total_cost: 9.33,
        total_profit: 20.67,
        payment_method: 'cash',
      }],
      sale_returns: [{
        id: 'return-1',
        sale_id: 'sale-1',
        created_at: '2026-10-01T11:00:00.000Z',
        refund_amount: 10,
        cash_refund_amount: 10,
      }],
    })

    const report = getLocalReportAnalytics(
      snapshot,
      new Date('2026-10-01T00:00:00.000Z'),
      new Date('2026-10-01T23:59:59.999Z'),
    )

    expect(report.summary.total_revenue).toBe(30)
    expect(report.summary.total_sales).toBe(30)
    expect(report.summary.total_profit).toBe(20.67)
    expect(report.paymentMethods.cash).toEqual({ amount: 30, transaction_count: 1 })
  })

  it('matches report summaries, Jakarta daily buckets, and vendor payment totals', () => {
    const snapshot = createSnapshot({
      sales: [
        {
          id: 'sale-1',
          created_at: '2026-10-01T01:00:00.000Z',
          amount_paid: 50,
          total_amount: 100,
          total_cost: 30,
          total_profit: 70,
          payment_method: 'credit',
        },
        {
          id: 'sale-outside',
          created_at: '2026-09-30T16:59:59.000Z',
          amount_paid: 1000,
          total_amount: 1000,
          total_cost: 500,
          total_profit: 500,
          payment_method: 'cash',
        },
      ],
      customer_debt_payments: [
        { id: 'customer-payment-1', paid_at: '2026-10-01T03:00:00.000Z', amount: 25 },
      ],
      sale_returns: [
        { id: 'cash-return', created_at: '2026-10-01T07:00:00.000Z', refund_amount: 20, cash_refund_amount: 12 },
        { id: 'credit-return', created_at: '2026-10-01T08:00:00.000Z', refund_amount: 15, cash_refund_amount: 0 },
        { id: 'return-outside', created_at: '2026-09-30T16:59:59.000Z', cash_refund_amount: 100 },
      ],
      vendor_debt_payments: [
        { id: 'vendor-payment-1', paid_at: '2026-10-01T05:00:00.000Z', amount: 15 },
        { id: 'vendor-payment-2', paid_at: '2026-10-01T06:00:00.000Z', amount: 5 },
      ],
    })

    const analytics = getLocalReportAnalytics(
      snapshot,
      new Date('2026-10-01T00:00:00.000Z'),
      new Date('2026-10-01T23:59:59.999Z'),
    )

    expect(analytics.summary).toEqual({
      total_revenue: 63,
      total_sales: 100,
      total_credit: 100,
      total_cost: 30,
      total_profit: 70,
      transaction_count: 1,
    })
    expect(analytics.dailySummary).toEqual([{
      sale_date: '2026-10-01',
      total_revenue: 63,
      total_sales: 100,
      total_credit: 100,
      total_cost: 30,
      total_profit: 70,
      transaction_count: 1,
    }])
    expect(analytics.vendorPayments).toEqual([
      { paid_date: '2026-10-01', total_amount: 20 },
    ])
    expect(analytics.paymentMethods).toEqual({
      cash: { amount: 0, transaction_count: 0 },
      credit: { amount: 100, transaction_count: 1 },
      transfer: { amount: 0, transaction_count: 0 },
      qris: { amount: 0, transaction_count: 0 },
    })
  })

  it('keeps booked sales separate from cash-basis revenue for margin calculations', () => {
    const snapshot = createSnapshot({
      sales: [
        {
          id: 'cash-sale',
          created_at: '2026-10-01T04:00:00.000Z',
          amount_paid: 100,
          total_amount: 100,
          total_cost: 80,
          total_profit: 20,
          payment_method: 'cash',
        },
        {
          id: 'credit-sale',
          created_at: '2026-10-01T05:00:00.000Z',
          amount_paid: 50,
          total_amount: 300,
          total_cost: 210,
          total_profit: 90,
          payment_method: 'credit',
        },
      ],
      customer_debt_payments: [
        { id: 'settlement', paid_at: '2026-10-01T06:00:00.000Z', amount: 20 },
      ],
    })

    const report = getLocalReportAnalytics(
      snapshot,
      new Date('2026-10-01T00:00:00.000Z'),
      new Date('2026-10-01T23:59:59.999Z'),
    )

    expect(report.summary.total_revenue).toBe(170)
    expect(report.summary.total_sales).toBe(400)
    expect(report.summary.total_profit).toBe(110)
    expect((report.summary.total_profit / report.summary.total_sales) * 100).toBeCloseTo(27.5, 10)
  })

  it('breaks report sales down by cash, credit, transfer, and QR', () => {
    const snapshot = createSnapshot({
      sales: [
        { id: 'cash', created_at: '2026-10-01T04:00:00.000Z', total_amount: 10, payment_method: 'cash' },
        { id: 'credit', created_at: '2026-10-01T05:00:00.000Z', total_amount: 20, payment_method: 'credit' },
        { id: 'transfer', created_at: '2026-10-01T06:00:00.000Z', total_amount: 30, payment_method: 'transfer' },
        { id: 'qr', created_at: '2026-10-01T07:00:00.000Z', total_amount: 40, payment_method: 'qr' },
        { id: 'outside', created_at: '2026-10-02T04:00:00.000Z', total_amount: 500, payment_method: 'transfer' },
      ],
    })

    const analytics = getLocalReportAnalytics(
      snapshot,
      new Date('2026-10-01T00:00:00.000Z'),
      new Date('2026-10-01T23:59:59.999Z'),
    )

    expect(analytics.paymentMethods).toEqual({
      cash: { amount: 10, transaction_count: 1 },
      credit: { amount: 20, transaction_count: 1 },
      transfer: { amount: 30, transaction_count: 1 },
      qris: { amount: 40, transaction_count: 1 },
    })
  })

  it('summarizes active products, low stock, sales, and payment method counts', () => {
    const snapshot = createSnapshot({
      sales: [
        {
          id: 'sale-cash',
          created_at: '2026-10-01T04:00:00.000Z',
          amount_paid: 20,
          total_amount: 20,
          total_cost: 12,
          total_profit: 8,
          payment_method: 'cash',
        },
        {
          id: 'sale-credit',
          created_at: '2026-10-01T05:00:00.000Z',
          amount_paid: 10,
          total_amount: 30,
          total_cost: 12,
          total_profit: 18,
          payment_method: 'credit',
        },
        {
          id: 'sale-transfer',
          created_at: '2026-10-01T06:00:00.000Z',
          amount_paid: 40,
          total_amount: 40,
          total_cost: 12,
          total_profit: 28,
          payment_method: 'transfer',
        },
        {
          id: 'sale-qr',
          created_at: '2026-10-01T07:00:00.000Z',
          amount_paid: 50,
          total_amount: 50,
          total_cost: 12,
          total_profit: 38,
          payment_method: 'qris',
        },
      ],
      products: [
        { id: 'active-low', name: 'Benang', stock: 2, min_stock: 3, is_active: true },
        { id: 'active-ok', name: 'Kain', stock: 8, min_stock: 2, is_active: true },
        { id: 'inactive-low', name: 'Resleting', stock: 0, min_stock: 2, is_active: false },
      ],
      customer_debt_payments: [
        { id: 'customer-payment-today', paid_at: '2026-10-01T10:00:00.000Z', amount: 15 },
        { id: 'customer-payment-outside', paid_at: '2026-10-02T10:00:00.000Z', amount: 100 },
      ],
      sale_returns: [{
        id: 'cash-return-today',
        sale_id: 'sale-cash',
        created_at: '2026-10-01T11:00:00.000Z',
        refund_amount: 12,
        cash_refund_amount: 12,
      }],
      vendor_debt_payments: [
        { id: 'vendor-payment-today', paid_at: '2026-10-01T11:00:00.000Z', amount: 25 },
        { id: 'vendor-payment-outside', paid_at: '2026-10-02T11:00:00.000Z', amount: 200 },
      ],
    })

    const analytics = getLocalDashboardAnalytics(snapshot, new Date('2026-10-01T12:00:00.000Z'))

    expect(analytics).toMatchObject({
      todaySales: 123,
      todayTransactionValue: 110,
      todayProfit: 92,
      todayOrders: 4,
      todayCustomerDebtPayments: { amount: 25, count: 2 },
      todayVendorDebtPayments: { amount: 25, count: 1 },
      todayPaymentCounts: { cash: 1, credit: 1, transfer: 1, qris: 1 },
      todayPaymentTotals: { cash: 8, credit: 30, transfer: 40, qris: 50 },
      totalProducts: 2,
      lowStock: 1,
      lowStockProducts: [{ id: 'active-low', name: 'Benang', stock: 2, min_stock: 3 }],
    })
    expect(
      analytics.todayPaymentTotals.cash
      + analytics.todayPaymentTotals.transfer
      + analytics.todayPaymentTotals.qris,
    ).toBe(98)
    expect(analytics.lowStockProducts[0]).toMatchObject({
      stock_unit: 'satuan',
      stock_conversion: 1,
      prices: [],
    })
    expect(analytics.todaySales).toBe(123)
  })

  it('counts customer debt payments using the Jakarta business date', () => {
    const snapshot = createSnapshot({
      customer_debt_payments: [
        { id: 'payment-today', paid_at: '2026-10-01T17:30:00.000Z', amount: 25 },
        { id: 'payment-previous-day', paid_at: '2026-10-01T16:59:59.000Z', amount: 100 },
      ],
    })

    const analytics = getLocalDashboardAnalytics(
      snapshot,
      new Date('2026-10-01T17:45:00.000Z'),
    )

    expect(analytics.todayCustomerDebtPayments).toEqual({ amount: 25, count: 1 })
    expect(analytics.todaySales).toBe(25)
  })
})
