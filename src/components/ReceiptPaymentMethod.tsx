import { getPaymentMethodLabel } from '@/lib/paymentMethods'

function TransferIcon() {
  return (
    <svg className="receipt-payment-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 7h13" />
      <path d="m14 4 3 3-3 3" />
      <path d="M20 17H7" />
      <path d="m10 14-3 3 3 3" />
    </svg>
  )
}

function DebitIcon() {
  return (
    <svg className="receipt-payment-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="2.5" y="5" width="19" height="14" rx="2" />
      <path d="M2.5 9h19" />
      <path d="M6 15h4" />
    </svg>
  )
}

export function ReceiptPaymentMethod({ method }: { method: string }) {
  const normalizedMethod = method.toLowerCase()
  if (normalizedMethod !== 'transfer' && normalizedMethod !== 'qris') {
    return (
      <div className="receipt-summary">
        <span>Pembayaran</span>
        <span>{getPaymentMethodLabel(method)}</span>
      </div>
    )
  }

  const isDebit = normalizedMethod === 'qris'

  return (
    <div className={`receipt-payment-method receipt-payment-method-${normalizedMethod}`}>
      <span className="receipt-payment-badge" aria-hidden="true">
        {isDebit ? <DebitIcon /> : <TransferIcon />}
      </span>
      <span className="receipt-payment-copy">
        <span className="receipt-payment-caption">
          <span className="receipt-payment-rule" aria-hidden="true" />
          Metode pembayaran
        </span>
        <strong>
          {isDebit ? 'DEBIT' : 'TRANSFER'}
          <span className="receipt-payment-dot" aria-hidden="true">.</span>
        </strong>
      </span>
      <span className="receipt-payment-code" aria-hidden="true">{isDebit ? 'DB' : 'TF'}</span>
    </div>
  )
}
