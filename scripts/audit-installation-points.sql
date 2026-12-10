-- Run with a role that can see all distributors and system sets.
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;

WITH assignments AS (
  SELECT npp_id, count(*) AS sets
  FROM public.system_sets
  WHERE npp_id IS NOT NULL AND status IN ('DA_LAP_DAT', 'BAO_THUONG_BAO_TRI')
  GROUP BY npp_id
)
SELECT
  (SELECT count(*) FROM public.distributors) AS distributor_records,
  (SELECT count(*) FROM public.system_sets) AS set_records,
  count(*) AS linked_points,
  count(*) FILTER (WHERE sets > 1) AS duplicate_points,
  coalesce(sum(sets - 1) FILTER (WHERE sets > 1), 0) AS excess_current_assignments
FROM assignments;

SELECT s.npp_id AS point_id, d.region AS point_region, count(*) AS current_sets,
       array_agg(s.set_code ORDER BY s.set_code) AS set_codes
FROM public.system_sets s
LEFT JOIN public.distributors d ON d.id = s.npp_id
WHERE s.npp_id IS NOT NULL AND s.status IN ('DA_LAP_DAT', 'BAO_THUONG_BAO_TRI')
GROUP BY s.npp_id, d.region
HAVING count(*) > 1
ORDER BY s.npp_id;

SELECT s.set_code, s.npp_id AS point_id, s.status, s.region AS set_region,
       d.region AS point_region,
       CASE
         WHEN s.npp_id IS NULL THEN 'CURRENT_WITHOUT_POINT'
         WHEN d.id IS NULL THEN 'POINT_NOT_FOUND'
         WHEN s.status IN ('TRONG_KHO', 'DA_THU_HOI') THEN 'NON_CURRENT_WITH_POINT'
         WHEN s.region IS DISTINCT FROM d.region THEN 'REGION_MISMATCH'
       END AS issue
FROM public.system_sets s
LEFT JOIN public.distributors d ON d.id = s.npp_id
WHERE (s.npp_id IS NULL AND s.status IN ('DA_LAP_DAT', 'BAO_THUONG_BAO_TRI'))
   OR (s.npp_id IS NOT NULL AND (
     d.id IS NULL OR s.status IN ('TRONG_KHO', 'DA_THU_HOI')
     OR s.region IS DISTINCT FROM d.region
   ))
ORDER BY s.set_code;

COMMIT;
