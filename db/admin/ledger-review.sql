-- Run as the database operator. Output contains counts only, across all tenants.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = pg_catalog, public;

-- Compare by branch and account code, including inactive accounts.
-- A transfer to a different bank with the same code still needs a bank statement.
WITH movements AS (
  SELECT business_id, outlet_id, coa_code, current_balance AS delta
  FROM public.financial_accounts WHERE coa_code IN ('1101','1102','1103','1104')
  UNION ALL
  SELECT e.business_id, e.outlet_id, l.account_code, l.credit - l.debit
  FROM public.journal_entries e JOIN public.journal_lines l ON l.journal_entry_id=e.id
  WHERE l.account_code IN ('1101','1102','1103','1104')
), differences AS (
  SELECT business_id, outlet_id, coa_code FROM movements
  GROUP BY business_id, outlet_id, coa_code HAVING sum(delta)<>0
), unbalanced AS (
  SELECT e.id FROM public.journal_entries e
  LEFT JOIN public.journal_lines l ON l.journal_entry_id=e.id
  GROUP BY e.id HAVING count(l.id)<2 OR sum(l.debit)<>sum(l.credit)
)
SELECT
  (SELECT count(*) FROM differences) AS grup_saldo_selisih,
  (SELECT count(*) FROM unbalanced) AS jurnal_tidak_seimbang,
  (SELECT count(DISTINCT e.id) FROM public.journal_entries e
   JOIN public.journal_lines l ON l.journal_entry_id=e.id
   WHERE e.entry_number LIKE 'JRN-MNL-%' AND l.account_code IN ('1101','1102','1103','1104')
     AND l.financial_account_id IS NULL) AS jurnal_manual_tanpa_rekening,
  (SELECT count(*) FROM public.fixed_assets a WHERE NOT EXISTS (
    SELECT 1 FROM public.journal_entries e WHERE e.business_id=a.business_id
      AND e.reference_id=a.id AND e.entry_number LIKE 'JRN-AST-%'
  )) AS aset_tanpa_jurnal_pembelian,
  (SELECT count(*) FROM public.order_payments p JOIN public.orders o ON o.id=p.order_id
   WHERE p.method='qris' AND o.status='completed' AND NOT EXISTS (
     SELECT 1 FROM public.financial_accounts a WHERE a.id=p.financial_account_id
       AND a.business_id=o.business_id AND a.outlet_id=o.outlet_id
       AND a.account_type='qris_settlement' AND a.coa_code='1104'
   )) AS qris_perlu_tinjau;
COMMIT;
