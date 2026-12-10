BEGIN;

SET LOCAL lock_timeout = '5s';

-- The current schema identifies a point by distributors.id (system_sets.npp_id).
-- Maintenance does not release a point. Warehouse and withdrawn sets are historical.
-- PostgreSQL aborts this migration if existing assignments conflict.
CREATE UNIQUE INDEX system_sets_one_current_per_point_uidx
  ON public.system_sets (npp_id)
  WHERE npp_id IS NOT NULL
    AND status IN ('DA_LAP_DAT', 'BAO_THUONG_BAO_TRI');

COMMIT;
