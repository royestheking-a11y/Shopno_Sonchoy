import React, { useState, useEffect } from 'react';
import { AlertTriangle, CalendarCheck, CheckCircle } from 'lucide-react';
import { Link } from 'react-router-dom';
import api from '../../../utils/api';
import { useTranslation } from 'react-i18next';
import { Skeleton } from '../ui/skeleton';
import { useSocket } from '../../../context/SocketContext';

export function MonthlyClosing() {
  const { t, i18n } = useTranslation();
  const { updateTicker } = useSocket();
  const [closings, setClosings] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    api.get('/monthlyclosings')
      .then(res => { setClosings(res.data); setFailed(false); })
      .catch(err => { console.error('Failed to fetch closings', err); setFailed(true); })
      .finally(() => setLoading(false));
  }, [updateTicker]);

  const monthName = (c: any) => new Date(c.year, c.month - 1, 1)
    .toLocaleDateString(i18n.language === 'bn' ? 'bn-BD' : 'en-US', { month: 'long', year: 'numeric' });
  const taka = (n: number) => `৳ ${(n || 0).toLocaleString()}`;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white tracking-tight">{t('admin_monthly_closing.title')}</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">{t('admin_monthly_closing.subtitle')}</p>
      </div>

      <div className="bg-white dark:bg-slate-800 p-6 rounded-3xl shadow-premium border border-[#E5E7EB] dark:border-slate-700">
        <div className="mb-4 flex items-center gap-3 text-slate-900 dark:text-white font-bold text-lg">
          <CheckCircle className="text-success" /> {t('admin_monthly_closing.auto_on')}
        </div>
        <div className="grid md:grid-cols-2 gap-4 text-sm text-slate-600 dark:text-slate-300">
          <div className="flex items-start gap-3 p-3 bg-amber-50 dark:bg-amber-900/20 rounded-xl">
            <AlertTriangle className="text-amber-500 shrink-0 mt-0.5" size={18} />
            <p>{t('admin_monthly_closing.penalty_info')}</p>
          </div>
          <div className="flex items-start gap-3 p-3 bg-blue-50 dark:bg-blue-900/20 rounded-xl">
            <CalendarCheck className="text-blue-500 shrink-0 mt-0.5" size={18} />
            <p>{t('admin_monthly_closing.interest_warning')}</p>
          </div>
        </div>
      </div>

      <div className="bg-white dark:bg-slate-800 rounded-3xl shadow-premium border border-[#E5E7EB] dark:border-slate-700 overflow-hidden">
        <div className="p-6 flex flex-wrap justify-between items-center gap-3">
          <h3 className="font-bold text-slate-900 dark:text-white">{t('admin_monthly_closing.history')}</h3>
          <Link to="/ledger" className="text-sm font-medium text-primary hover:underline">{t('admin_monthly_closing.see_ledger')}</Link>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-slate-50 dark:bg-slate-900/50 text-slate-500">
              <tr>
                {['col_month', 'col_fined', 'col_fines', 'col_interest', 'log_total_deposits'].map(key => (
                  <th key={key} className="px-6 py-3 font-medium whitespace-nowrap">{t(`admin_monthly_closing.${key}`)}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E7EB] dark:divide-slate-700 text-slate-700 dark:text-slate-200">
              {loading ? (
                <tr><td colSpan={5} className="px-6 py-4"><Skeleton className="h-6 w-full" /></td></tr>
              ) : closings.length === 0 ? (
                <tr><td colSpan={5} className="px-6 py-10 text-center text-slate-500">{t(failed ? 'admin_monthly_closing.load_error' : 'admin_monthly_closing.none_yet')}</td></tr>
              ) : closings.map(c => (
                <tr key={c._id}>
                  <td className="px-6 py-4 font-bold whitespace-nowrap">{monthName(c)}</td>
                  <td className="px-6 py-4">{c.penaltiesApplied || 0}</td>
                  <td className="px-6 py-4">{taka(c.penaltyTotal)}</td>
                  <td className="px-6 py-4">{taka(c.interestTotal)}</td>
                  <td className="px-6 py-4">{taka(c.totalDeposits)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
