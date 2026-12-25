-- Master records stay available to historical joins. Posted activity is never deleted.
BEGIN;
SET LOCAL lock_timeout='5s';
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS archived_at timestamptz;
ALTER TABLE public.vouchers ADD COLUMN IF NOT EXISTS archived_at timestamptz;

CREATE OR REPLACE FUNCTION public.check_active_customer() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF NEW.customer_id IS NOT NULL THEN
    PERFORM 1 FROM public.customers WHERE id=NEW.customer_id AND business_id=NEW.business_id
      AND archived_at IS NULL AND NOT is_anonymized FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Pelanggan sudah diarsipkan atau tidak tersedia.'; END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE OR REPLACE TRIGGER check_active_customer BEFORE INSERT OR UPDATE OF customer_id ON public.orders
FOR EACH ROW EXECUTE FUNCTION public.check_active_customer();

CREATE OR REPLACE FUNCTION public.change_owner_record(
  b uuid, kind text, target uuid, restore boolean, reason_text text, branch uuid DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE
  title text;
  linked_outlet uuid;
  operation text := CASE WHEN restore THEN 'RESTORE' ELSE 'ARCHIVE' END;
BEGIN
  IF public.get_staff_role(b) IS DISTINCT FROM 'owner' OR restore IS NULL OR
      NULLIF(trim(reason_text),'') IS NULL THEN
    RAISE EXCEPTION 'Admin Utama dan alasan perubahan diperlukan.';
  END IF;
  CASE kind
  WHEN 'product' THEN
    UPDATE public.products SET is_active=restore WHERE business_id=b AND id=target
      AND is_active<>restore RETURNING name INTO title;
  WHEN 'category' THEN
    PERFORM 1 FROM public.categories WHERE business_id=b AND id=target FOR UPDATE;
    IF NOT restore AND EXISTS (SELECT FROM public.products WHERE business_id=b AND category_id=target) THEN
      RAISE EXCEPTION 'Pindahkan produk ke kategori lain terlebih dahulu.';
    END IF;
    UPDATE public.categories SET is_active=restore WHERE business_id=b AND id=target
      AND is_active<>restore RETURNING name INTO title;
  WHEN 'voucher' THEN
    UPDATE public.vouchers SET archived_at=CASE WHEN NOT restore THEN now() END, is_active=false
      WHERE business_id=b AND id=target AND (archived_at IS NOT NULL)=restore RETURNING code INTO title;
  WHEN 'customer' THEN
    PERFORM 1 FROM public.customers WHERE business_id=b AND id=target FOR UPDATE;
    IF NOT restore AND (EXISTS (SELECT FROM public.customers WHERE business_id=b AND id=target
        AND (current_debt<>0 OR points_balance<>0)) OR EXISTS (
        SELECT FROM public.ap_ar_ledgers WHERE business_id=b AND party_id=target AND remaining_amount>0)) THEN
      RAISE EXCEPTION 'Pelanggan masih memiliki kasbon atau saldo poin.';
    END IF;
    UPDATE public.customers SET archived_at=CASE WHEN NOT restore THEN now() END
      WHERE business_id=b AND id=target AND NOT is_anonymized AND (archived_at IS NOT NULL)=restore
      RETURNING name INTO title;
  WHEN 'supplier' THEN
    PERFORM 1 FROM public.suppliers WHERE business_id=b AND id=target FOR UPDATE;
    IF NOT restore AND (EXISTS (SELECT FROM public.purchase_orders WHERE business_id=b AND supplier_id=target
        AND status IN ('draft','ordered','partial')) OR EXISTS (
        SELECT FROM public.ap_ar_ledgers WHERE business_id=b AND party_id=target AND remaining_amount>0)) THEN
      RAISE EXCEPTION 'Supplier masih memiliki PO aktif atau utang belum lunas.';
    END IF;
    UPDATE public.suppliers SET is_active=restore WHERE business_id=b AND id=target
      AND is_active<>restore RETURNING name INTO title;
  WHEN 'account' THEN
    SELECT outlet_id INTO linked_outlet FROM public.financial_accounts
      WHERE business_id=b AND id=target AND (branch IS NULL OR outlet_id=branch) FOR UPDATE;
    IF NOT restore AND (EXISTS (SELECT FROM public.financial_accounts WHERE business_id=b AND id=target AND current_balance<>0)
       OR EXISTS (SELECT FROM public.cashier_shifts WHERE business_id=b AND outlet_id=linked_outlet AND status='open')
       OR EXISTS (SELECT FROM public.order_payments WHERE business_id=b AND financial_account_id=target)) THEN
      RAISE EXCEPTION 'Rekening masih bersaldo, memiliki riwayat pembayaran, atau shift cabang masih terbuka.';
    END IF;
    UPDATE public.financial_accounts SET is_active=restore WHERE business_id=b AND id=target
      AND (branch IS NULL OR outlet_id=branch) AND is_active<>restore RETURNING name INTO title;
  WHEN 'purchase_order' THEN
    operation:='CANCEL';
    UPDATE public.purchase_orders po SET status='cancelled' WHERE business_id=b AND id=target
      AND NOT restore AND (branch IS NULL OR outlet_id=branch) AND status IN ('draft','ordered')
      AND NOT EXISTS (SELECT FROM public.po_items WHERE purchase_order_id=po.id AND qty_received>0)
      AND NOT EXISTS (SELECT FROM public.ap_ar_ledgers WHERE business_id=b AND reference_id=po.id)
      AND NOT EXISTS (SELECT FROM public.journal_entries WHERE business_id=b AND reference_id=po.id)
      RETURNING po_number,outlet_id INTO title,linked_outlet;
  WHEN 'transfer' THEN
    operation:='CANCEL';
    UPDATE public.stock_transfers SET status='cancelled' WHERE business_id=b AND id=target
      AND NOT restore AND status='draft' AND sent_at IS NULL AND received_at IS NULL
      AND (branch IS NULL OR branch IN (from_outlet_id,to_outlet_id))
      RETURNING transfer_number,from_outlet_id INTO title,linked_outlet;
  ELSE RAISE EXCEPTION 'Jenis data tidak dapat dihapus.';
  END CASE;
  IF title IS NULL THEN RAISE EXCEPTION 'Data tidak tersedia atau sudah diproses. Muat ulang daftar.'; END IF;
  INSERT INTO public.audit_logs(business_id,actor_id,actor_role,action,entity_name,entity_id,new_data)
  VALUES (b,public.current_app_user_id(),'owner',operation||'_'||upper(kind),kind,target::text,
    jsonb_build_object('reason',reason_text,'outlet_id',linked_outlet,'operation',operation));
  RETURN jsonb_build_object('id',target,'operation',operation);
END;
$$;
COMMIT;
