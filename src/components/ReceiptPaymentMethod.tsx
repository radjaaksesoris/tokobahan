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

function QrisIcon() {
  return (
    <svg className="receipt-payment-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3.5" y="3.5" width="6.5" height="6.5" rx="1" />
      <rect x="14" y="3.5" width="6.5" height="6.5" rx="1" />
      <rect x="3.5" y="14" width="6.5" height="6.5" rx="1" />
      <path d="M14 14h3v3h-3zM20.5 14v.01M14 20.5v.01M20.5 20.5v.01M17.5 17.5h.01" />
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

  const isQr = normalizedMethod === 'qris'

  return (
    <div className={`receipt-payment-method receipt-payment-method-${normalizedMethod}`}>
      <span className="receipt-payment-badge" aria-hidden="true">
        {isQr ? <QrisIcon /> : <TransferIcon />}
      </span>
      <span className="receipt-payment-copy">
        <span className="receipt-payment-caption">
          <span className="receipt-payment-rule" aria-hidden="true" />
          Metode pembayaran
        </span>
        <strong>
          {isQr ? 'QRIS' : 'TRANSFER'}
          <span className="receipt-payment-dot" aria-hidden="true">.</span>
        </strong>
      </span>
      <span className="receipt-payment-code" aria-hidden="true">{isQr ? 'QR' : 'TF'}</span>
    </div>
  )
}
