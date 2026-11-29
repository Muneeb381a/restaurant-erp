import { useTranslation } from 'react-i18next';
import { ApiError } from '../lib/api';

/**
 * Why a screen could not load. With no internet it says that plainly (and calmly: the till still sells), instead of a red
 * "something went wrong" that looks like a fault.
 */
export function QueryProblem({ error, className = '' }: { error: unknown; className?: string }) {
  const { t } = useTranslation();
  const offline = error instanceof ApiError && error.code === 'OFFLINE';
  return (
    <p
      role="alert"
      className={`rounded-lg p-3 ${offline ? 'bg-amber-50 text-amber-900' : 'bg-rose-50 text-rose-700'} ${className}`}
    >
      {offline ? t('offline.screenNeedsInternet') : t('common.error')}
    </p>
  );
}
