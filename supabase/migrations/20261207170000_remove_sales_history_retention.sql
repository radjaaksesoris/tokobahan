BEGIN;

-- Riwayat transaksi harus tetap tersedia untuk aplikasi offline. Penghapusan
-- otomatis berdasarkan jumlah transaksi membuat filter tanggal kehilangan data.
DROP TRIGGER IF EXISTS limit_sales_history ON public.sales;
DROP TRIGGER IF EXISTS prune_sales_history_after_insert ON public.sales;
DROP TRIGGER IF EXISTS prune_sales_history_after_payment ON public.customer_debt_payments;

DROP FUNCTION IF EXISTS public.delete_sales_over_history_limit();
DROP FUNCTION IF EXISTS public.prune_sales_history_after_change();
DROP FUNCTION IF EXISTS public.prune_sales_history();

COMMIT;
