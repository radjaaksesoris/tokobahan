import { useEffect, useRef, useState } from 'react'
import { Card, CardContent } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { PageHeader } from '@/components/ui/PageHeader'
import { LoadingDots } from '@/components/ui/LoadingDots'
import { formatCurrency, formatNumber } from '@/lib/utils'
import { format, startOfDay, endOfDay, subDays, startOfMonth, endOfMonth, startOfYear, endOfYear } from 'date-fns'
import { id as localeId } from 'date-fns/locale'
import {
  TrendingUp,
  TrendingDown,
  DollarSign,
  Coins,
  Calendar,
  X,
  WalletCards,
} from 'lucide-react'
import { readOperationalSnapshot } from '@/lib/offlineOperationalSnapshot'
import {
  getLocalReportAnalytics,
  type PaymentMethodSummaries,
} from '@/lib/offlineOperationalAnalytics'

type Period = 'today' | 'week' | 'month' | 'year' | 'custom' | 'customMonth'

interface VendorPaymentRow {
  total_amount: number
  paid_date: string
}

const MONTH_NAMES = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
]

export default function Reports() {
  const [period, setPeriod] = useState<Period>('today')
  const [selectedDate, setSelectedDate] = useState('')
  const [selectedMonth, setSelectedMonth] = useState('')
  const [selectedYear, setSelectedYear] = useState('')
  const [vendorPayments, setVendorPayments] = useState<VendorPaymentRow[]>([])
  const [paymentMethods, setPaymentMethods] = useState<PaymentMethodSummaries>({
    cash: { amount: 0, transaction_count: 0 },
    credit: { amount: 0, transaction_count: 0 },
    transfer: { amount: 0, transaction_count: 0 },
    qris: { amount: 0, transaction_count: 0 },
  })
  const [summary, setSummary] = useState({
    total_revenue: 0,
    total_sales: 0,
    total_credit: 0,
    total_cost: 0,
    total_profit: 0,
    transaction_count: 0,
  })
  const [error, setError] = useState<string | null>(null)
  const [cachedAt, setCachedAt] = useState<number | null>(null)
  const [dataSource, setDataSource] = useState<'local' | null>(null)
  const requestId = useRef(0)

  useEffect(() => {
    void load()
  }, [period, selectedDate, selectedMonth, selectedYear])

  function getRange() {
    const now = new Date()
    if (period === 'custom' && selectedDate) {
      const selected = new Date(`${selectedDate}T00:00:00`)
      return { start: startOfDay(selected), end: endOfDay(selected) }
    }
    if (period === 'customMonth' && selectedMonth && selectedYear) {
      const monthStart = new Date(Number(selectedYear), Number(selectedMonth) - 1, 1)
      return { start: startOfMonth(monthStart), end: endOfMonth(monthStart) }
    }
    if (period === 'today') {
      return { start: startOfDay(now), end: endOfDay(now) }
    }
    if (period === 'week') {
      return { start: startOfDay(subDays(now, 6)), end: endOfDay(now) }
    }
    if (period === 'year') {
      return { start: startOfYear(now), end: endOfYear(now) }
    }
    return { start: startOfMonth(now), end: endOfMonth(now) }
  }

  const currentYear = new Date().getFullYear()
  const yearOptions = Array.from({ length: 6 }, (_, i) => currentYear - i)
  const isCurrentMonth = selectedMonth === String(new Date().getMonth() + 1).padStart(2, '0') && selectedYear === String(currentYear)
  const activePeriodLabel = period === 'custom'
    ? (selectedDate ? `Tanggal ${format(new Date(`${selectedDate}T00:00:00`), 'dd MMM yyyy', { locale: localeId })}` : '')
    : period === 'customMonth'
      ? (selectedMonth && selectedYear ? `${isCurrentMonth ? 'Bulan Ini' : `Bulan ${MONTH_NAMES[Number(selectedMonth) - 1]} ${selectedYear}`}` : '')
      : period === 'today' ? 'Hari Ini'
      : period === 'week' ? '7 Hari Terakhir'
      : period === 'year' ? `Tahun ${currentYear}`
      : `Bulan Ini · ${format(new Date(), 'MMMM yyyy', { locale: localeId })}`

  async function load() {
    const currentRequest = ++requestId.current
    setError(null)
    setCachedAt(null)
    setDataSource(null)
    const { start, end } = getRange()
    let snapshot
    try {
      snapshot = await readOperationalSnapshot()
    } catch (snapshotError) {
      if (currentRequest !== requestId.current) return
      setError(`Gagal membaca snapshot lokal: ${snapshotError instanceof Error ? snapshotError.message : 'Kesalahan tidak diketahui'}`)
      return
    }
    if (currentRequest !== requestId.current) return
    if (!snapshot) {
      setError('Data lokal belum disiapkan. Buka Pengaturan untuk mengambil data awal.')
      return
    }
    try {
      if (!Number.isFinite(Date.parse(snapshot.generated_at))) {
        throw new Error('Waktu pembuatan snapshot lokal tidak valid')
      }
      const analytics = getLocalReportAnalytics(snapshot, start, end)
      setSummary(analytics.summary)
      setPaymentMethods(analytics.paymentMethods)
      setVendorPayments(analytics.vendorPayments)
      setCachedAt(Date.parse(snapshot.generated_at))
      setDataSource('local')
    } catch (snapshotError) {
      setError(`Gagal membaca data snapshot lokal: ${snapshotError instanceof Error ? snapshotError.message : 'Kesalahan tidak diketahui'}`)
    }
  }

  const totalRevenue = Number(summary.total_revenue)
  const totalSales = Number(summary.total_sales)
  const totalCost = Number(summary.total_cost)
  const totalProfit = Number(summary.total_profit)
  const zakatAmount = Math.max(0, totalProfit) * 0.025
  const margin = totalSales > 0 ? (totalProfit / totalSales) * 100 : 0
  const totalVendorPayments = vendorPayments.reduce((sum, payment) => sum + Number(payment.total_amount), 0)
  const netCash = totalRevenue - totalVendorPayments

  const periods: { key: Period; label: string }[] = [
    { key: 'today', label: 'Hari Ini' },
    { key: 'week', label: '7 Hari' },
    { key: 'month', label: 'Bulan Ini' },
    { key: 'year', label: 'Tahun Ini' },
  ]

  return (
    <div className="mx-auto max-w-[1440px] space-y-7">
      <PageHeader
        title="Laporan laba rugi"
        subtitle={cachedAt && dataSource === 'local'
          ? `Snapshot lokal · dibuat ${format(new Date(cachedAt), 'dd MMM yyyy HH:mm', { locale: localeId })}`
          : (<span className="inline-flex items-center gap-2">Laporan <LoadingDots className="text-ink" dotClassName="h-1.5 w-1.5" /></span>)}
        actions={(
        <div className="w-full space-y-1 lg:w-auto">
          <div className="grid w-full grid-cols-2 gap-1 rounded-xl border border-border bg-surface p-1 min-[420px]:grid-cols-4 lg:flex lg:w-auto">
            {periods.map((p) => (
              <Button
                key={p.key}
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setPeriod(p.key)
                  setSelectedDate('')
                  setSelectedMonth('')
                  setSelectedYear('')
                }}
                className={`min-w-0 whitespace-nowrap rounded-lg px-2 text-[13px] lg:px-3 lg:text-sm ${period === p.key ? 'bg-primary text-primary-foreground hover:bg-primary hover:text-primary-foreground' : 'text-muted-foreground hover:text-ink'}`}
              >
                {p.label}
              </Button>
            ))}
            <div className="relative col-span-2 flex h-9 min-w-0 items-center rounded-md border border-border bg-surface min-[420px]:col-span-4 lg:ml-1 lg:w-[7.5rem] lg:shrink-0">
              <Calendar className="pointer-events-none absolute left-2.5 h-4 w-4 text-muted-foreground" />
              <span className="pointer-events-none pl-8 pr-7 text-sm text-muted-foreground">
                {selectedDate ? format(new Date(`${selectedDate}T00:00:00`), 'dd MMM yyyy', { locale: localeId }) : 'Tanggal'}
              </span>
              <input
                type="date"
                value={selectedDate}
                onChange={(event) => {
                  setSelectedDate(event.target.value)
                  setSelectedMonth('')
                  setSelectedYear('')
                  if (event.target.value) setPeriod('custom')
                }}
                aria-label="Pilih tanggal laporan"
                className="absolute inset-0 h-full w-full cursor-pointer rounded-md border-0 bg-transparent text-transparent opacity-0 outline-none"
                title="Pilih tanggal laporan"
              />
              {selectedDate && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={() => {
                    setSelectedDate('')
                    setPeriod('today')
                  }}
                  className="absolute right-1.5 h-6 w-6"
                  aria-label="Hapus filter tanggal"
                >
                  <X className="h-3.5 w-3.5" />
                </Button>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1 rounded-xl border border-border bg-surface p-1">
            <span className="px-2 text-xs font-semibold text-muted-foreground">Per bulan:</span>
            <select
              aria-label="Pilih bulan laporan"
              value={selectedMonth}
              onChange={(event) => {
                const month = event.target.value
                setSelectedMonth(month)
                setSelectedDate('')
                if (month && selectedYear) setPeriod('customMonth')
                else if (!month) setPeriod('today')
              }}
              className="h-9 min-w-0 flex-1 rounded-lg border border-border bg-surface px-2 text-sm text-ink outline-none focus:border-primary sm:flex-none"
            >
              <option value="">Pilih bulan</option>
              {MONTH_NAMES.map((name, i) => (
                <option key={name} value={String(i + 1).padStart(2, '0')}>{name}</option>
              ))}
            </select>
            <select
              aria-label="Pilih tahun laporan"
              value={selectedYear}
              onChange={(event) => {
                const year = event.target.value
                setSelectedYear(year)
                setSelectedDate('')
                if (selectedMonth && year) setPeriod('customMonth')
                else if (!year) setPeriod('today')
              }}
              className="h-9 w-24 shrink-0 rounded-lg border border-border bg-surface px-2 text-sm text-ink outline-none focus:border-primary"
            >
              <option value="">Tahun</option>
              {yearOptions.map((y) => (
                <option key={y} value={String(y)}>{y}</option>
              ))}
            </select>
            {period === 'customMonth' && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => {
                  setSelectedMonth('')
                  setSelectedYear('')
                  setPeriod('today')
                }}
                className="h-9 w-9 shrink-0"
                aria-label="Hapus filter bulan"
              >
                <X className="h-4 w-4" />
              </Button>
            )}
            {period === 'customMonth' && selectedMonth && selectedYear && (
              <span className="px-1 text-xs font-semibold text-primary">
                {isCurrentMonth ? 'Bulan ini' : `${MONTH_NAMES[Number(selectedMonth) - 1]} ${selectedYear}`}
              </span>
            )}
          </div>
        </div>
        )}
      />
      {error && <p className="rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}
      {activePeriodLabel && (
        <p className="-mt-4 text-sm font-medium text-muted-foreground">Periode aktif: <span className="font-bold text-ink">{activePeriodLabel}</span></p>
      )}

      <Card className="overflow-hidden border-primary/15 bg-primary text-white shadow-popover">
        <CardContent className="flex flex-row items-center justify-between gap-3 p-3 sm:p-5">
          <div className="max-w-xl">
            <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-white/85 sm:text-xs sm:tracking-[0.16em]">Kesimpulan periode ini</p>
            <h3 className="mt-1 text-lg font-bold tracking-tight sm:mt-2 sm:text-2xl">Laba penjualan {formatCurrency(totalProfit)}</h3>
            <p className="mt-1 text-xs text-white/80 sm:text-sm">Setelah HPP, sebelum biaya operasional.</p>
          </div>
          <div className="shrink-0 rounded-xl bg-white/10 px-2.5 py-2 sm:min-w-44 sm:rounded-2xl sm:px-4 sm:py-3">
            <div className="flex items-center gap-1.5 text-xs text-white/75 sm:gap-2 sm:text-sm">
              <TrendingUp className="h-3.5 w-3.5 sm:h-4 sm:w-4" /> Margin terhadap penjualan
            </div>
            <p className="mt-0.5 text-xl font-bold tabular-nums sm:mt-1 sm:text-3xl">{margin.toFixed(1)}%</p>
            <p className="mt-0.5 text-[10px] text-white/80 sm:mt-1 sm:text-xs">{formatNumber(summary.transaction_count)} transaksi</p>
          </div>
        </CardContent>
      </Card>

      <section aria-labelledby="cash-flow-heading">
        <div className="mb-3">
          <h3 id="cash-flow-heading" className="text-lg font-bold text-ink">Uang yang bergerak</h3>
          <p className="text-sm text-muted-foreground">Bagian ini menjawab: uang masuk berapa, keluar berapa, dan sisanya berapa.</p>
        </div>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
          {[
            { label: 'Uang masuk dari penjualan', value: totalRevenue, note: 'Penerimaan kas dan pelunasan piutang, setelah refund', icon: DollarSign, tone: 'border-primary/20 bg-primary/5 text-primary' },
            { label: 'Bayar vendor', value: totalVendorPayments, note: 'Uang yang dibayarkan ke vendor', icon: WalletCards, tone: 'border-orange-200 bg-orange-50 text-orange-700' },
            { label: 'Kas bersih', value: netCash, note: 'Uang masuk dikurangi bayar vendor', icon: WalletCards, tone: netCash >= 0 ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : 'border-red-200 bg-red-50 text-red-700' },
          ].map((item) => (
            <Card key={item.label} className={`border ${item.tone} ${item.label === 'Uang masuk dari penjualan' ? 'col-span-2 md:col-span-1' : ''}`}>
              <CardContent className="p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold text-ink">{item.label}</p>
                    <p className="mt-2 text-2xl font-bold tabular-nums text-ink">{formatCurrency(item.value)}</p>
                  </div>
                  <item.icon className="h-5 w-5 shrink-0 opacity-70" />
                </div>
                <p className="mt-2 text-xs text-muted-foreground">{item.note}</p>
              </CardContent>
            </Card>
          ))}
        </div>
      </section>

      <section aria-labelledby="sales-result-heading">
        <div className="mb-3">
          <h3 id="sales-result-heading" className="text-lg font-bold text-ink">Hasil penjualan</h3>
          <p className="text-sm text-muted-foreground">Rincian nilai dan jumlah transaksi berdasarkan metode pembayaran.</p>
        </div>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {([
            { key: 'cash', label: 'Tunai', tone: 'border-emerald-200 bg-emerald-50' },
            { key: 'credit', label: 'Kredit', tone: 'border-amber-200 bg-amber-50' },
            { key: 'transfer', label: 'Transfer', tone: 'border-sky-200 bg-sky-50' },
            { key: 'qris', label: 'DEBIT', tone: 'border-violet-200 bg-violet-50' },
          ] as const).map((method) => (
            <Card key={method.key} className={`border ${method.tone}`}>
              <CardContent className="p-3 sm:p-4">
                <p className="text-xs font-bold uppercase tracking-wide text-muted-foreground sm:text-sm">{method.label}</p>
                <p className="mt-2 break-words text-base font-bold tabular-nums text-ink sm:text-xl">
                  {formatCurrency(paymentMethods[method.key].amount)}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {formatNumber(paymentMethods[method.key].transaction_count)} transaksi
                </p>
              </CardContent>
            </Card>
          ))}
        </div>
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
          {[
            { label: 'Modal barang (HPP)', value: totalCost, note: 'Modal yang melekat pada barang terjual', icon: TrendingDown },
            { label: 'Jumlah transaksi', value: formatNumber(summary.transaction_count), note: 'Transaksi yang tercatat', icon: Calendar },
            { label: 'Perkiraan zakat 2,5%', value: zakatAmount, note: '2,5% dari laba bersih positif', icon: Coins },
          ].map((item) => (
            <Card key={item.label} className="border-border bg-surface">
              <CardContent className="p-4">
                <div className="flex items-center gap-2 text-sm font-semibold text-muted-foreground">
                  <item.icon className="h-4 w-4 text-primary" /> {item.label}
                </div>
                <p className="mt-2 text-xl font-bold tabular-nums text-ink">
                  {typeof item.value === 'number' ? formatCurrency(item.value) : item.value}
                </p>
                <p className="mt-2 text-xs leading-5 text-muted-foreground">{item.note}</p>
              </CardContent>
            </Card>
          ))}
        </div>
      </section>

      {/* Transaction list */}
    </div>
  )
}
