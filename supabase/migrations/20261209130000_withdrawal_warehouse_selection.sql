BEGIN;

-- Preserve the deployed workflow's authorization, receipt and audit logic.
DO $migration$
DECLARE
  definition text := pg_get_functiondef('public.execute_equipment_workflow(text,text,jsonb)'::regprocedure);
  warehouse_anchor constant text := 'v_warehouse_region := v_source_npp.region;';
  receipt_anchor constant text := '''withdrawalRegion'', v_source_npp.region,';
  warehouse_rule constant text := $rule$
    v_warehouse_region := COALESCE(NULLIF(btrim(p_payload->>'warehouseRegion'), ''), v_source_npp.region);
    IF v_warehouse_region IS NULL OR v_warehouse_region NOT IN ('Miền Bắc', 'Miền Trung', 'Miền Nam') THEN
      RAISE EXCEPTION 'INVALID_WITHDRAWAL_WAREHOUSE' USING ERRCODE = '23514';
    END IF;
    IF v_warehouse_region IS DISTINCT FROM v_source_npp.region
       AND public.get_my_role() IS DISTINCT FROM 'admin' THEN
      RAISE EXCEPTION 'FORBIDDEN_WAREHOUSE_REGION' USING ERRCODE = '42501';
    END IF;
  $rule$;
BEGIN
  IF (length(definition) - length(replace(definition, warehouse_anchor, ''))) <> length(warehouse_anchor)
     OR (length(definition) - length(replace(definition, receipt_anchor, ''))) <> length(receipt_anchor)
     OR position('public.list_withdrawal_technicians(v_source_npp.region)' IN definition) = 0 THEN
    RAISE EXCEPTION 'WITHDRAWAL_WORKFLOW_BASELINE_MISMATCH';
  END IF;

  EXECUTE replace(replace(definition, warehouse_anchor, warehouse_rule),
    receipt_anchor, receipt_anchor || E'\n      ' || '''withdrawalWarehouseRegion'', v_warehouse_region,');
END
$migration$;

COMMIT;
