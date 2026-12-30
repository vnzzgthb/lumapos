// A single statement gives the report and its checks the same PostgreSQL snapshot.
// Date bounds apply to completed sales and journal activity. Current balances include all history.
export const reconciledStatements = `
WITH sales AS (
  SELECT o.id,o.outlet_id,o.invoice_number,o.net_amount,o.paid_amount,o.change_amount,
         o.net_amount-o.tax_amount-o.service_charge_amount-o.rounding_amount-o.payment_surcharge_amount AS revenue,
         m.total_cogs,m.total_mdr_fee,m.gross_profit
  FROM public.orders o
  LEFT JOIN public.order_financial_metrics m
    ON m.order_id=o.id AND m.business_id=o.business_id AND m.outlet_id=o.outlet_id
  WHERE o.business_id=$1 AND ($4::uuid IS NULL OR o.outlet_id=$4)
    AND o.status='completed'
    AND o.created_at >= ($2::date::timestamp AT TIME ZONE 'Asia/Jakarta')
    AND o.created_at < (($3::date+1)::timestamp AT TIME ZONE 'Asia/Jakarta')
), payments AS (
  SELECT p.order_id,sum(p.amount) AS applied,sum(p.mdr_fee_amount) AS fee,
         bool_or(p.amount<>p.net_settlement_amount+p.mdr_fee_amount) AS invalid
  FROM public.order_payments p JOIN sales s ON s.id=p.order_id
  WHERE p.business_id=$1 GROUP BY p.order_id
), entries AS (
  SELECT e.id,e.entry_number,e.reference_type,e.reference_id,e.outlet_id,
         count(l.id)<2 OR sum(l.debit)<>sum(l.credit) AS invalid,
         sum(l.credit-l.debit) FILTER (WHERE l.account_code IN ('4101','4102')) AS revenue,
         sum(l.debit-l.credit) FILTER (WHERE l.account_code='5101') AS cost,
         sum(l.credit-l.debit) FILTER (WHERE l.account_code='1201') AS stock,
         sum(l.debit-l.credit) FILTER (WHERE l.account_code='6105') AS fee,
         sum(l.debit-l.credit) FILTER (WHERE l.account_code IN ('1101','1102','1103','1104','1105')) AS received,
         sum(l.credit-l.debit) FILTER (WHERE c.category IN
           ('revenue','contra_revenue','other_revenue','cogs','expense','tax_expense')) AS income
  FROM public.journal_entries e
  LEFT JOIN public.journal_lines l ON l.journal_entry_id=e.id AND l.business_id=e.business_id
  LEFT JOIN public.chart_of_accounts c ON c.business_id=e.business_id AND c.code=l.account_code
  WHERE e.business_id=$1 AND ($4::uuid IS NULL OR e.outlet_id=$4)
    AND e.entry_date BETWEEN $2::date AND $3::date
  GROUP BY e.id
), postings AS (
  SELECT reference_id,outlet_id,count(*) AS n,sum(revenue) AS revenue,sum(cost) AS cost,
         sum(stock) AS stock,sum(fee) AS fee,sum(received) AS received
  FROM entries WHERE reference_type='pos_order' GROUP BY reference_id,outlet_id
), sale_checks AS (
  SELECT s.invoice_number,
    (s.paid_amount-s.change_amount<>s.net_amount OR coalesce(p.applied,0)<>s.net_amount
      OR coalesce(p.invalid,false) OR coalesce(p.fee,0) IS DISTINCT FROM s.total_mdr_fee
      OR s.gross_profit IS DISTINCT FROM s.revenue-s.total_cogs OR s.total_cogs IS NULL
      OR coalesce(j.revenue,0)<>s.revenue OR coalesce(j.cost,0)<>s.total_cogs
      OR coalesce(j.stock,0)<>s.total_cogs OR coalesce(j.fee,0)<>s.total_mdr_fee
      OR coalesce(j.received,0)<>s.net_amount-s.total_mdr_fee
      OR j.n>1 OR (j.n IS NULL AND (s.net_amount<>0 OR s.total_cogs<>0))) IS TRUE AS invalid,
    s.total_cogs>0 AND NOT EXISTS (
      SELECT 1 FROM public.stock_movements m WHERE m.business_id=$1 AND m.outlet_id=s.outlet_id
        AND m.reference_id=s.id AND m.reference_type='pos_order' AND m.qty_change<0
    ) AS missing_move
  FROM sales s LEFT JOIN payments p ON p.order_id=s.id
  LEFT JOIN postings j ON j.reference_id=s.id AND j.outlet_id=s.outlet_id
), latest AS (
  SELECT DISTINCT ON (outlet_id,product_id,variant_id) outlet_id,product_id,variant_id,qty_after
  FROM public.stock_movements WHERE business_id=$1 AND ($4::uuid IS NULL OR outlet_id=$4)
  ORDER BY outlet_id,product_id,variant_id,id DESC
), balances AS (
  SELECT outlet_id,product_id,variant_id,qty_on_hand FROM public.inventory_balances
  WHERE business_id=$1 AND ($4::uuid IS NULL OR outlet_id=$4)
), stock_gaps AS (
  SELECT 1 FROM balances b FULL JOIN latest m ON b.outlet_id=m.outlet_id AND b.product_id=m.product_id
    AND coalesce(b.variant_id,'00000000-0000-0000-0000-000000000000')=coalesce(m.variant_id,'00000000-0000-0000-0000-000000000000')
  WHERE b.qty_on_hand<0 OR (m.qty_after IS NOT NULL AND m.qty_after IS DISTINCT FROM b.qty_on_hand)
), money AS (
  SELECT outlet_id,coa_code,id AS account,current_balance AS delta
  FROM public.financial_accounts WHERE business_id=$1 AND ($4::uuid IS NULL OR outlet_id=$4)
    AND coa_code IN ('1101','1102','1103','1104')
  UNION ALL
  SELECT e.outlet_id,l.account_code,l.financial_account_id,l.credit-l.debit
  FROM public.journal_entries e JOIN public.journal_lines l
    ON l.journal_entry_id=e.id AND l.business_id=e.business_id
  WHERE e.business_id=$1 AND ($4::uuid IS NULL OR e.outlet_id=$4)
    AND l.account_code IN ('1101','1102','1103','1104')
), account_totals AS (
  SELECT outlet_id,coa_code,account,sum(delta) AS delta FROM money GROUP BY outlet_id,coa_code,account
), cash_checks AS (
  SELECT outlet_id,coa_code,
    sum(delta)<>0 OR (bool_and(account IS NOT NULL) AND bool_or(delta<>0)) AS invalid,
    bool_or(account IS NULL) AND count(account)>1 AS ambiguous
  FROM account_totals GROUP BY outlet_id,coa_code
)
SELECT public.get_financial_statements($1,$2::date,$3::date,$4::uuid) ||
  jsonb_build_object('integrity', jsonb_build_object(
    'sales',count(*),'saleIssues',count(*) FILTER (WHERE invalid),
    'example',min(invoice_number) FILTER (WHERE invalid OR missing_move),
    'missingMoves',count(*) FILTER (WHERE missing_move),
    'stockIssues',(SELECT count(*) FROM stock_gaps),
    'cashIssues',(SELECT count(*) FROM cash_checks WHERE invalid),
    'unallocated',(SELECT count(*) FROM cash_checks WHERE ambiguous AND NOT invalid),
    'journalIssues',(SELECT count(*) FROM entries WHERE invalid),
    'profit',(SELECT coalesce(sum(income),0)::text FROM entries)
  )) AS statements
FROM sale_checks`;
