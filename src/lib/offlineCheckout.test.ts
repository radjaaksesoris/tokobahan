import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { CartItem, Product } from '@/types'
import {
  readOperationalSnapshot,
  writeOperationalSnapshot,
  type OperationalSnapshot,
  resetOperationalSnapshotReadCacheForTests,
} from './offlineOperationalSnapshot'
import { saveOfflineCheckout } from './offlineCheckout'
import { formatMixedStockQuantity } from './productUnits'

const product: Product = {
  id: 'product-1',
  name: 'Benang',
  sku: 'B-1',
  barcode: null,
  category_id: null,
  cost_price: 4,
  cost_unit: 'satuan',
  cost_conversion: 1,
  stock: 10,
  stock_unit: 'satuan',
  stock_conversion: 1,
  stock_unit_mode: 'integer-base',
  min_stock: 1,
  unit_base: 'pcs',
  prices: [
    { unit: 'satuan', price: 10, conversion: 1 },
    { unit: 'lusin', price: 120, conversion: 12 },
  ],
  image_url: null,
  is_active: true,
  created_at: '2026-09-01T00:00:00.000Z',
  updated_at: '2026-09-01T00:00:00.000Z',
}

const item: CartItem = {
  product,
  unit: 'satuan',
  quantity: 3,
  unit_price: 10,
  conversion: 1,
  line_total: 30,
  line_cost: 12,
  line_profit: 18,
}

const snapshot: OperationalSnapshot = {
  format: 'tokobahan-operational-backup',
  version: '3',
  generated_at: '2026-10-01T00:00:00.000Z',
  generated_by: 'admin-1',
  tables: {
    categories: [],
    vendors: [],
    custom_units: [],
    products: [{ ...product }],
    product_stock_batches: [
      { id: 'batch-1', product_id: product.id, quantity_remaining: 2, quantity_received: 2, unit_cost: 2, received_at: '2026-09-01T00:00:00.000Z' },
      { id: 'batch-2', product_id: product.id, quantity_remaining: 8, quantity_received: 8, unit_cost: 4, received_at: '2026-09-02T00:00:00.000Z' },
    ],
    customers: [],
    sales: [],
    sale_items: [],
    vendor_debt_payments: [],
    customer_debt_payments: [],
    stock_adjustments: [],
    sale_returns: [],
    settlement_idempotency: [],
  },
}

function deleteOfflineDatabase() {
  return new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase('konveksi-pos')
    request.onsuccess = () => resolve()
    request.onerror = () => reject(request.error)
    request.onblocked = () => reject(new Error('Offline database is still open'))
  })
}

describe('offline checkout', () => {
  beforeEach(async () => {
    resetOperationalSnapshotReadCacheForTests()
    await deleteOfflineDatabase()
    await writeOperationalSnapshot(snapshot)
  })
  afterEach(async () => { resetOperationalSnapshotReadCacheForTests(); await deleteOfflineDatabase() })

  it('uses the current product HPP for new sales and consumes stock batches atomically', async () => {
    await saveOfflineCheckout({
      invoiceNo: 'OFF-TEST-1',
      items: [item],
      paymentMethod: 'credit',
      customerName: 'Pelanggan Satu',
      amountPaid: 10,
      cashierId: 'admin-1',
    })

    const updated = await readOperationalSnapshot()
    expect(updated?.tables.products[0].stock).toBe(7)
    expect(updated?.tables.product_stock_batches.map((batch) => batch.quantity_remaining)).toEqual([0, 7])
    expect(updated?.tables.sales[0]).toMatchObject({
      invoice_no: 'OFF-TEST-1',
      total_amount: 30,
      total_cost: 12,
      total_profit: 18,
      payment_method: 'credit',
      amount_paid: 10,
    })
    expect(updated?.tables.customers[0]).toMatchObject({
      name: 'Pelanggan Satu',
      normalized_name: 'pelanggan satu',
    })
    expect(updated?.tables.sale_items[0]).toMatchObject({
      line_cost: 12,
      line_profit: 18,
    })
  })

  it.each(['transfer', 'qris'] as const)(
    'saves a fully-paid %s transaction without creating a credit customer',
    async (paymentMethod) => {
      await saveOfflineCheckout({
        invoiceNo: `OFF-${paymentMethod.toUpperCase()}-1`,
        items: [item],
        paymentMethod,
        customerName: null,
        amountPaid: 30,
        cashierId: 'admin-1',
      })

      await expect(readOperationalSnapshot()).resolves.toMatchObject({
        tables: {
          sales: [{
            payment_method: paymentMethod,
            amount_paid: 30,
            customer_id: null,
          }],
          customers: [],
        },
      })
    },
  )

  it('associates an optional customer with a non-credit transaction', async () => {
    await saveOfflineCheckout({
      invoiceNo: 'OFF-CASH-CUSTOMER-1',
      items: [item],
      paymentMethod: 'cash',
      customerName: 'Pelanggan Tunai',
      amountPaid: 30,
      cashierId: 'admin-1',
    })

    await expect(readOperationalSnapshot()).resolves.toMatchObject({
      tables: {
        sales: [{
          payment_method: 'cash',
          customer_id: expect.any(String),
        }],
        customers: [{
          name: 'Pelanggan Tunai',
          normalized_name: 'pelanggan tunai',
        }],
      },
    })
  })

  it('deducts stock proportionally to the selected unit conversion', async () => {
    const dozen: CartItem = {
      ...item,
      unit: 'lusin',
      quantity: 1,
      unit_price: 120,
      conversion: 12,
      line_total: 120,
      line_cost: 4,
      line_profit: 116,
    }

    await writeOperationalSnapshot({
      ...snapshot,
      tables: {
        ...snapshot.tables,
        products: [{ ...product, stock: 24 }],
        product_stock_batches: [
          { id: 'batch-1', product_id: product.id, quantity_remaining: 2, quantity_received: 2, unit_cost: 2, received_at: '2026-09-01T00:00:00.000Z' },
          { id: 'batch-2', product_id: product.id, quantity_remaining: 22, quantity_received: 22, unit_cost: 4, received_at: '2026-09-02T00:00:00.000Z' },
        ],
      },
    })

    await saveOfflineCheckout({
      invoiceNo: 'OFF-DOZEN-1',
      items: [dozen],
      paymentMethod: 'cash',
      customerName: null,
      amountPaid: 120,
      cashReceived: 200,
      cashierId: 'admin-1',
    })

    const updated = await readOperationalSnapshot()
    expect(updated?.tables.products[0].stock).toBe(12)
    expect(updated?.tables.sales[0]).toMatchObject({
      payment_method: 'cash',
      total_amount: 120,
      cash_received: 200,
    })
    expect(updated?.tables.product_stock_batches.map((batch) => batch.quantity_remaining)).toEqual([0, 12])
    expect(updated?.tables.sale_items[0]).toMatchObject({
      quantity: 1,
      unit: 'lusin',
      conversion: 12,
    })
  })

  it('deducts one meter from integer meter stock and displays the roll remainder', async () => {
    const meterStockProduct: Product = {
      ...product,
      stock: 880,
      stock_unit: 'meter',
      stock_conversion: 1,
      stock_unit_mode: 'integer-base',
      cost_price: 480000,
      cost_unit: 'roll',
      cost_conversion: 44,
      min_stock: 44,
      prices: [
        { unit: 'meter', price: 13000, conversion: 1 },
        { unit: 'roll', price: 525000, conversion: 44 },
      ],
    }
    const meterItem: CartItem = {
      ...item,
      product: meterStockProduct,
      unit: 'meter',
      quantity: 1,
      unit_price: 13000,
      conversion: 1,
      line_total: 13000,
      line_cost: 480000 / 44,
      line_profit: 13000 - 480000 / 44,
    }
    await writeOperationalSnapshot({
      ...snapshot,
      tables: {
        ...snapshot.tables,
        products: [{ ...meterStockProduct }],
        product_stock_batches: [{
          id: 'batch-meter',
          product_id: meterStockProduct.id,
          quantity_received: 880,
          quantity_remaining: 880,
          unit_cost: 480000 / 44,
          received_at: '2026-09-01T00:00:00.000Z',
        }],
      },
    })

    await saveOfflineCheckout({
      invoiceNo: 'OFF-METER-1',
      items: [meterItem],
      paymentMethod: 'cash',
      customerName: null,
      amountPaid: 13000,
      cashierId: 'admin-1',
    })

    const updated = await readOperationalSnapshot()
    const updatedProduct = updated?.tables.products[0] as unknown as Product
    expect(updatedProduct.stock).toBe(879)
    expect(formatMixedStockQuantity(updatedProduct)).toBe('19 roll + 43 Meter')
    expect(updated?.tables.product_stock_batches[0].quantity_remaining).toBe(879)
    expect(updated?.tables.sale_items[0].line_cost).toBe(10909.09)
  })

  it('calculates current product HPP with cost and stock in different units', async () => {
    const dozenStockProduct: Product = {
      ...product,
      stock: 24,
      stock_unit: 'satuan',
      stock_conversion: 1,
      cost_price: 96,
      cost_unit: 'lusin',
      cost_conversion: 12,
      prices: [{ unit: 'satuan', price: 10, conversion: 1 }],
    }
    const singleItem: CartItem = {
      ...item,
      product: dozenStockProduct,
      unit: 'satuan',
      quantity: 1,
      unit_price: 10,
      conversion: 1,
      line_total: 10,
      line_cost: 10,
      line_profit: 0,
    }
    await writeOperationalSnapshot({
      ...snapshot,
      tables: {
        ...snapshot.tables,
        products: [{ ...dozenStockProduct }],
        product_stock_batches: [{
          id: 'batch-dozen',
          product_id: product.id,
          quantity_received: 24,
          quantity_remaining: 24,
          unit_cost: 8,
          received_at: '2026-09-01T00:00:00.000Z',
        }],
      },
    })

    await saveOfflineCheckout({
      invoiceNo: 'OFF-COST-CONVERSION',
      items: [singleItem],
      paymentMethod: 'cash',
      customerName: null,
      amountPaid: 10,
      cashierId: 'admin-1',
    })

    await expect(readOperationalSnapshot()).resolves.toMatchObject({
      tables: {
        products: [{ stock: 23 }],
        product_stock_batches: [{ quantity_remaining: 23 }],
        sale_items: [{ line_cost: 8, line_profit: 2 }],
      },
    })

  })

  it('uses an updated product HPP instead of old batch costs', async () => {
    const updatedProduct = { ...product, cost_price: 6 }
    await writeOperationalSnapshot({
      ...snapshot,
      tables: {
        ...snapshot.tables,
        products: [updatedProduct],
      },
    })

    await saveOfflineCheckout({
      invoiceNo: 'OFF-UPDATED-HPP',
      items: [item],
      paymentMethod: 'cash',
      customerName: null,
      amountPaid: 30,
      cashierId: 'admin-1',
    })

    await expect(readOperationalSnapshot()).resolves.toMatchObject({
      tables: {
        sales: [{ total_cost: 18, total_profit: 12 }],
        sale_items: [{ line_cost: 18, line_profit: 12 }],
        product_stock_batches: [{ unit_cost: 2 }, { unit_cost: 4 }],
      },
    })
  })

  it('rounds stock deductions to whole units', async () => {
    const convertedProduct = {
      ...product,
      stock: 20,
      stock_conversion: 2.54,
    }
    const convertedItem: CartItem = {
      ...item,
      product: convertedProduct,
      unit: 'lusin',
      quantity: 1,
      unit_price: 120,
      conversion: 12,
      line_total: 120,
      line_cost: 5,
      line_profit: 115,
    }
    await writeOperationalSnapshot({
      ...snapshot,
      tables: {
        ...snapshot.tables,
        products: [convertedProduct],
        product_stock_batches: [{
          id: 'batch-1',
          product_id: product.id,
          quantity_remaining: 20,
          quantity_received: 20,
          unit_cost: 1,
          received_at: '2026-09-01T00:00:00.000Z',
        }],
      },
    })

    for (const invoiceNo of ['OFF-ROUNDED-1', 'OFF-ROUNDED-2']) {
      await saveOfflineCheckout({
        invoiceNo,
        items: [convertedItem],
        paymentMethod: 'cash',
        customerName: null,
        amountPaid: 12,
        cashierId: 'admin-1',
      })
    }

    await expect(readOperationalSnapshot()).resolves.toMatchObject({
      tables: {
        products: [{ stock: 10 }],
        product_stock_batches: [{ quantity_remaining: 10 }],
      },
    })
  })

  it('accepts custom prices above catalog price and rejects stale conversions', async () => {
    await saveOfflineCheckout({
      invoiceNo: 'OFF-STALE-PRICE',
      items: [{ ...item, unit_price: 11, line_total: 33 }],
      paymentMethod: 'cash',
      customerName: null,
      amountPaid: 33,
      cashierId: 'admin-1',
    })

    await expect(saveOfflineCheckout({
      invoiceNo: 'OFF-STALE-CONVERSION',
      items: [{ ...item, conversion: 12 }],
      paymentMethod: 'cash',
      customerName: null,
      amountPaid: 30,
      cashierId: 'admin-1',
    })).rejects.toThrow('Konversi satuan')

    await expect(readOperationalSnapshot()).resolves.toMatchObject({
      tables: {
        products: [{ stock: 7 }],
        product_stock_batches: [{ quantity_remaining: 0 }, { quantity_remaining: 7 }],
        sales: [{ total_amount: 33, amount_paid: 33 }],
        sale_items: [{ unit_price: 11, line_total: 33 }],
      },
    })
  })

  it('requires normalized stock and whole sale quantities', async () => {
    const legacyProduct = { ...product, stock_unit_mode: 'fractional' as const }
    await writeOperationalSnapshot({
      ...snapshot,
      tables: {
        ...snapshot.tables,
        products: [legacyProduct],
      },
    })
    await expect(saveOfflineCheckout({
      invoiceNo: 'OFF-LEGACY-STOCK',
      items: [{ ...item, product: legacyProduct }],
      paymentMethod: 'cash',
      customerName: null,
      amountPaid: 30,
      cashierId: 'admin-1',
    })).rejects.toThrow('Normalisasi stok Benang terlebih dahulu')

    await writeOperationalSnapshot(snapshot)
    await expect(saveOfflineCheckout({
      invoiceNo: 'OFF-FRACTIONAL-QUANTITY',
      items: [{ ...item, quantity: 1.4 }],
      paymentMethod: 'cash',
      customerName: null,
      amountPaid: 30,
      cashierId: 'admin-1',
    })).rejects.toThrow('Jumlah atau harga Benang tidak valid')
  })

  it('does not partially update stock when stock batch quantities are incomplete', async () => {
    const incomplete = {
      ...snapshot,
      tables: {
        ...snapshot.tables,
        product_stock_batches: [snapshot.tables.product_stock_batches[0]],
      },
    }
    await writeOperationalSnapshot(incomplete)

    await expect(saveOfflineCheckout({
      invoiceNo: 'OFF-TEST-2',
      items: [item],
      paymentMethod: 'cash',
      customerName: null,
      amountPaid: 30,
      cashierId: 'admin-1',
    })).rejects.toThrow('Rincian batch stok untuk Benang tidak mencukupi')
    await expect(readOperationalSnapshot()).resolves.toMatchObject({
      tables: {
        products: [{ stock: 10 }],
        product_stock_batches: [{ quantity_remaining: 2 }],
        sales: [],
      },
    })
  })
})
