import { useCallback, useEffect, useState } from 'react';
import { safeQuery } from '../../../shared/data-access/supabase.js';
import { fetchAllRows } from '../../../shared/data-access/paginatedQuery.js';

export function useWithdrawalHistory(ownerId, enabled) {
  const [state, setState] = useState(null);
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision(previous => previous + 1), []);

  useEffect(() => {
    if (!enabled || !ownerId) return;
    let active = true;
    fetchAllRows(client => client.rpc('list_dashboard_withdrawals').order('withdrawn_on', { ascending: false })
      .order('recorded_at', { ascending: false }).order('id'), safeQuery, 'withdrawalHistory')
      .then(({ data, error }) => {
        if (active) setState({ ownerId, revision, rows: data ?? [], error: Boolean(error) });
      });
    return () => { active = false; };
  }, [enabled, ownerId, revision]);

  useEffect(() => {
    if (!enabled) return;
    const onCloudChanges = event => {
      if (event.detail?.events?.some(row => ['audit_logs', 'distributors'].includes(row.table_name))) refresh();
    };
    window.addEventListener('online', refresh);
    window.addEventListener('nasun-cloud-changes', onCloudChanges);
    return () => {
      window.removeEventListener('online', refresh);
      window.removeEventListener('nasun-cloud-changes', onCloudChanges);
    };
  }, [enabled, refresh]);

  const current = state?.ownerId === ownerId ? state : null;
  return {
    rows: current?.rows ?? [],
    loading: !current || current.revision !== revision,
    error: current?.revision === revision && current.error,
    refresh,
  };
}
