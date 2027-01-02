async function waitForReceiptImages(receiptRoot: HTMLElement): Promise<void> {
  const images = Array.from(receiptRoot.querySelectorAll('img'))
  await Promise.all(images.map(async (image) => {
    if (image.complete) return
    await new Promise<void>((resolve) => {
      const done = () => resolve()
      image.addEventListener('load', done, { once: true })
      image.addEventListener('error', done, { once: true })
    })
  }))
}

export async function invokeReceiptPrint(receiptRoot: HTMLElement | null): Promise<void> {
  if (!receiptRoot?.isConnected) {
    throw new Error('Konten struk tidak ditemukan')
  }
  if (receiptRoot.parentElement !== document.body) {
    throw new Error('Konten struk tidak berada di dokumen utama')
  }

  // Logo versi cetak disembunyikan di layar, jadi browser bisa menunda
  // memuatnya. Tunggu semua gambar struk siap agar logo ikut tercetak.
  await waitForReceiptImages(receiptRoot)
  if (!receiptRoot.isConnected) {
    throw new Error('Konten struk tidak ditemukan')
  }

  window.print()
}
