import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api';
import { ErrorText, Field } from './ui';

interface SyncStatus {
  configured: boolean;
  enabled: boolean;
  url: string | null;
  lastOkAt: string | null;
  lastError: string | null;
  waiting: number;
}

/** The cloud copy (ADR 0042): where this computer sends its data for viewing reports from anywhere, and whether it is keeping up. */
export function CloudCopy() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const status = useQuery({
    queryKey: ['sync-status'],
    queryFn: () => api<SyncStatus>('/sync/status'),
    refetchInterval: 5000,
  });
  const [url, setUrl] = useState('');
  const [key, setKey] = useState('');
  const save = useMutation({
    mutationFn: () =>
      api('/sync/config', {
        method: 'PUT',
        body: { url: url.trim(), syncKey: key.trim(), enabled: true },
      }),
    onSuccess: () => {
      setKey('');
      void qc.invalidateQueries({ queryKey: ['sync-status'] });
    },
  });
  const s = status.data;
  const line = !s
    ? ''
    : !s.configured
      ? t('cloudCopy.notSetUp')
      : s.lastError
        ? t('cloudCopy.problem', { error: s.lastError, count: s.waiting })
        : s.waiting > 0
          ? t('cloudCopy.sending', { count: s.waiting })
          : t('cloudCopy.upToDate', {
              time: s.lastOkAt ? new Date(s.lastOkAt).toLocaleTimeString() : '-',
            });
  return (
    <div className="space-y-3 px-4 py-3">
      <p
        className={s?.lastError ? 'text-sm font-medium text-red-700' : 'text-sm font-medium'}
        role="status"
      >
        {line}
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('cloudCopy.address')}>
          <input
            className="input w-full"
            value={url}
            placeholder={s?.url ?? 'https://…'}
            onChange={(e) => setUrl(e.target.value)}
          />
        </Field>
        <Field label={t('cloudCopy.key')}>
          <input
            className="input w-full"
            value={key}
            autoComplete="off"
            onChange={(e) => setKey(e.target.value)}
          />
        </Field>
      </div>
      <ErrorText error={save.error} />
      <button
        type="button"
        className="btn-primary"
        disabled={!url.trim() || !key.trim() || save.isPending}
        onClick={() => save.mutate()}
      >
        {t('cloudCopy.save')}
      </button>
    </div>
  );
}
