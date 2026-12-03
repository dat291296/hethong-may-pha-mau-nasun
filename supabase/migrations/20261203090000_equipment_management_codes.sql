BEGIN;

ALTER TABLE public.system_sets ADD COLUMN IF NOT EXISTS management_code text;
ALTER TABLE public.dispensers ADD COLUMN IF NOT EXISTS management_code text;
ALTER TABLE public.mixers ADD COLUMN IF NOT EXISTS management_code text;
ALTER TABLE public.computers ADD COLUMN IF NOT EXISTS management_code text;

-- Existing keys also serve as the display code until an operator edits it.
-- Read the entire sequence without exposing records outside the caller's region.
CREATE OR REPLACE FUNCTION nasun_internal.assign_equipment_management_code()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  key_column text := CASE WHEN TG_TABLE_NAME = 'system_sets' THEN 'set_code' ELSE 'id' END;
  record_key text := to_jsonb(NEW)->>key_column;
  prefix text;
  legacy_pattern text;
  requested_number integer;
  used_numbers integer[];
  existing_key boolean;
BEGIN
  CASE TG_TABLE_NAME
    WHEN 'system_sets' THEN
      prefix := 'SET-' || to_char(now() AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY');
      legacy_pattern := '^(?:SET-(?:[0-9]{4}-)?)?0*([0-9]{1,3})$';
    WHEN 'dispensers' THEN prefix := 'DISP'; legacy_pattern := '^(?:DISP-)?0*([0-9]{1,3})$';
    WHEN 'mixers' THEN prefix := 'MIXE'; legacy_pattern := '^(?:(?:MIXE|MIX)-)?0*([0-9]{1,3})$';
    WHEN 'computers' THEN prefix := 'COMP'; legacy_pattern := '^(?:(?:COMP|PC)-)?0*([0-9]{1,3})$';
    ELSE RAISE EXCEPTION 'INVALID_EQUIPMENT_TABLE';
  END CASE;

  IF TG_OP = 'UPDATE' THEN
    IF record_key IS DISTINCT FROM to_jsonb(OLD)->>key_column THEN
      RAISE EXCEPTION 'EQUIPMENT_KEY_IMMUTABLE' USING ERRCODE = '23514';
    END IF;
    IF NEW.management_code IS NOT DISTINCT FROM OLD.management_code THEN RETURN NEW; END IF;
    IF NEW.management_code IS NULL THEN
      RAISE EXCEPTION 'INVALID_EQUIPMENT_CODE' USING ERRCODE = 'PZ001';
    END IF;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('equipment-management-code:' || TG_TABLE_NAME, 0));
  IF TG_OP = 'INSERT' AND NEW.management_code IS NULL THEN
    -- Legacy upserts update the same record and may carry its original key.
    EXECUTE format('SELECT EXISTS (SELECT 1 FROM public.%I WHERE %I = $1)', TG_TABLE_NAME, key_column)
      INTO existing_key USING record_key;
    IF existing_key THEN RETURN NEW; END IF;
  END IF;

  IF NEW.management_code IS NULL AND record_key !~* '^(STOCK|SET-ID)-[0-9a-f-]{36}$' THEN
    requested_number := substring(btrim(record_key) FROM '(?i)' || legacy_pattern)::integer;
    IF requested_number IS NULL OR requested_number = 0 THEN RETURN NEW; END IF;
  ELSIF NEW.management_code IS NOT NULL THEN
    IF NEW.management_code !~ (CASE WHEN TG_TABLE_NAME = 'system_sets' THEN '^SET-[0-9]{4}-[0-9]{3}$'
                                    ELSE '^' || prefix || '-[0-9]{3}$' END)
        OR right(NEW.management_code, 3) = '000' THEN
      RAISE EXCEPTION 'INVALID_EQUIPMENT_CODE' USING ERRCODE = 'PZ001';
    END IF;
    requested_number := right(NEW.management_code, 3)::integer;
  END IF;

  EXECUTE format('SELECT array_agg(DISTINCT substring(btrim(coalesce(management_code, %1$I)) FROM $1)::integer)
                  FROM public.%2$I WHERE %1$I <> $2', key_column, TG_TABLE_NAME)
    INTO used_numbers USING '(?i)' || legacy_pattern, record_key;
  used_numbers := array_remove(coalesce(used_numbers, ARRAY[]::integer[]), NULL);

  IF requested_number IS NOT NULL THEN
    IF requested_number = ANY(used_numbers) THEN
      RAISE EXCEPTION 'EQUIPMENT_NUMBER_IN_USE' USING ERRCODE = 'PZ002';
    END IF;
    RETURN NEW;
  END IF;

  SELECT candidate INTO requested_number FROM generate_series(1, 999) AS candidate
    WHERE candidate <> ALL(used_numbers) ORDER BY candidate LIMIT 1;
  IF requested_number IS NULL THEN
    RAISE EXCEPTION 'EQUIPMENT_NUMBER_RANGE_FULL' USING ERRCODE = 'PZ003';
  END IF;
  NEW.management_code := prefix || '-' || lpad(requested_number::text, 3, '0');
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION nasun_internal.assign_equipment_management_code() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS assign_equipment_management_code ON public.system_sets;
CREATE TRIGGER assign_equipment_management_code BEFORE INSERT OR UPDATE OF management_code ON public.system_sets
  FOR EACH ROW EXECUTE FUNCTION nasun_internal.assign_equipment_management_code();
DO $$
DECLARE target_table text;
BEGIN
  FOREACH target_table IN ARRAY ARRAY['dispensers','mixers','computers'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS assign_equipment_management_code ON public.%I', target_table);
    EXECUTE format('CREATE TRIGGER assign_equipment_management_code BEFORE INSERT OR UPDATE OF id, management_code ON public.%I
      FOR EACH ROW EXECUTE FUNCTION nasun_internal.assign_equipment_management_code()', target_table);
  END LOOP;
END;
$$;

-- Run the existing editor and the code update in one transaction under the
-- caller's permissions. Changing the display code never rewrites links.
CREATE OR REPLACE FUNCTION public.edit_device_management_code(
  p_table text, p_id text, p_updates jsonb, p_expected_updated_at timestamptz, p_management_code text
) RETURNS SETOF jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public, pg_temp
SET lock_timeout = '5s' SET statement_timeout = '10s' AS $$
DECLARE saved jsonb;
BEGIN
  IF p_table NOT IN ('dispensers','mixers','computers') OR p_management_code IS NULL THEN
    RAISE EXCEPTION 'INVALID_EQUIPMENT_CODE' USING ERRCODE = 'PZ001';
  END IF;
  PERFORM public.edit_device_atomic(p_table, p_id, p_updates, p_expected_updated_at);
  EXECUTE format('UPDATE public.%I SET management_code = $1, updated_at = clock_timestamp()
    WHERE id = $2 RETURNING jsonb_build_object(''id'', id, ''updated_at'', updated_at)', p_table)
    INTO saved USING p_management_code, p_id;
  IF saved IS NULL THEN RAISE EXCEPTION 'DEVICE_WRITE_DENIED' USING ERRCODE = '42501'; END IF;
  RETURN NEXT saved;
END;
$$;
REVOKE ALL ON FUNCTION public.edit_device_management_code(text,text,jsonb,timestamptz,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.edit_device_management_code(text,text,jsonb,timestamptz,text) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
