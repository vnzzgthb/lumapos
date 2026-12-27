-- Last check-in and monthly payroll use the same leading keys.
-- update.py runs this during the maintenance window in a transaction.
CREATE INDEX IF NOT EXISTS idx_shifts_business_cashier_opened
  ON public.cashier_shifts (business_id, cashier_id, opened_at DESC, id DESC);
