import React, { useEffect, useState } from 'react';
import { Info, Calendar } from 'lucide-react';
import api from '../../../utils/api';
import { cn } from '../Layout';
import { useTranslation } from 'react-i18next';
import { Skeleton } from '../ui/skeleton';
import { useSocket } from '../../../context/SocketContext';
import { monthlyAmount, PLAN_START } from '../../../utils/depositPlan';
import { format, parseISO, addMonths, startOfMonth, isBefore, isSameMonth } from 'date-fns';

export function DepositHistory({ user }: { user: any }) {
  const { t } = useTranslation();
  const [txns, setTxns] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const { updateTicker } = useSocket();
  useEffect(() => {
    fetchData();
  }, [user._id || user.id, updateTicker]);

  const fetchData = async () => {
    try {
      const res = await api.get('/deposits');
      // Sort by forMonth to get chronological order
      const userTxns = res.data
        .sort((a: any, b: any) => {
          if (!a.forMonth) return 1;
          if (!b.forMonth) return -1;
          return a.forMonth.localeCompare(b.forMonth);
        });
      setTxns(userTxns);
    } catch (err) {
      console.error('Failed to fetch deposit history', err);
    } finally {
      setLoading(false);
    }
  };

  const getNextMonthStr = (currentStr: string) => {
    const [year, month] = currentStr.split('-').map(Number);
    let nextYear = year;
    let nextMonth = month + 1;
    if (nextMonth > 12) {
      nextMonth = 1;
      nextYear++;
    }
    return `${nextYear}-${String(nextMonth).padStart(2, '0')}`;
  };

  const generateTimeline = () => {
    if (loading) return [];
    
    const now = new Date();
    let nextDepositMonthStr = '';
    
    // Determine the start date (earliest deposit or join date)
    let startD = user?.createdAt ? new Date(user.createdAt) : now;
    
    const validTxns = txns.filter(t => t.forMonth);
    const isLive = (t: any) => t.status === 'approved' || t.status === 'pending';
    const liveMonths = new Set(validTxns.filter(isLive).map(t => t.forMonth));
    const sumFor = (month: string, match: (t: any) => boolean) =>
      validTxns.filter(t => t.forMonth === month && match(t)).reduce((sum, t) => sum + t.amount, 0);
    const isApproved = (t: any) => t.status === 'approved';

    if (validTxns.length > 0) {
      const firstTxn = validTxns[0];
      const [firstY, firstM] = firstTxn.forMonth.split('-').map(Number);
      const firstTxnDate = new Date(firstY, firstM - 1, 1);
      if (isBefore(firstTxnDate, startD)) startD = firstTxnDate;
      
      // The next deposit goes to the first month, from December 2026 on, that is not fully paid or pending
      nextDepositMonthStr = firstTxn.forMonth < PLAN_START ? PLAN_START : firstTxn.forMonth;
      while (sumFor(nextDepositMonthStr, isLive) >= monthlyAmount(nextDepositMonthStr)) nextDepositMonthStr = getNextMonthStr(nextDepositMonthStr);
    } else {
      nextDepositMonthStr = `${startD.getFullYear()}-${String(startD.getMonth() + 1).padStart(2, '0')}`;
      if (nextDepositMonthStr < PLAN_START) nextDepositMonthStr = PLAN_START;
    }

    // Determine the end date (Next deposit + 3 months)
    const [nextY, nextM] = nextDepositMonthStr.split('-').map(Number);
    const nextDate = new Date(nextY, nextM - 1, 1);
    let endD = addMonths(nextDate, 3);
    const lastLiveMonth = [...liveMonths].sort().pop();
    if (lastLiveMonth) {
      const [lastY, lastM] = lastLiveMonth.split('-').map(Number);
      const lastDate = new Date(lastY, lastM - 1, 1);
      if (isBefore(endD, lastDate)) endD = lastDate;
    }

    let start = startOfMonth(startD);
    let end = startOfMonth(endD);
    
    if (isBefore(end, start)) {
      const temp = start;
      start = end;
      end = temp;
    }

    const timeline = [];
    let curr = start;

    while (!isBefore(end, curr)) {
      const monthStr = format(curr, 'yyyy-MM');
      const monthTxns = txns.filter(t => t.forMonth === monthStr);
      const existingTxn = monthTxns.find(isLive) || monthTxns.find(t => t.status === 'rejected');
      
      let status = 'Upcoming';
      const required = monthlyAmount(monthStr);
      let amount = required;
      let dateToDisplay = curr;

      if (existingTxn) {
        amount = sumFor(monthStr, isLive) || existingTxn.amount;
        const txnDate = new Date(existingTxn.date || Date.now());
        dateToDisplay = new Date(curr.getFullYear(), curr.getMonth(), txnDate.getDate());
        // Months before the plan started count as paid with any amount, as they always did
        const approvedSum = sumFor(monthStr, isApproved);
        if (approvedSum >= required || (monthStr < PLAN_START && approvedSum > 0)) {
          status = 'Deposit Completed';
        } else if (isLive(existingTxn)) {
          status = 'Next Deposit';
        } else {
          status = 'Rejected';
        }
      } else {
        if (monthStr === nextDepositMonthStr) {
          status = 'Next Deposit';
        }
      }

      // Unpaid months from before the plan started are no longer asked for
      if (!existingTxn && monthStr < PLAN_START) {
        curr = addMonths(curr, 1);
        continue;
      }

      timeline.push({
        id: existingTxn ? existingTxn._id : monthStr,
        date: dateToDisplay,
        amount,
        required,
        status,
        monthStr
      });

      curr = addMonths(curr, 1);
    }

    return timeline;
  };

  const timelineItems = generateTimeline();

  return (
    <div className="w-full space-y-6 pb-20">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Savings</h1>
      </div>

      {/* Premium Header Summary Card */}
      <div className="bg-gradient-to-br from-primary to-blue-600 p-6 rounded-t-3xl shadow-lg relative overflow-hidden">
        {/* Decorative elements */}
        <div className="absolute top-0 right-0 -mr-8 -mt-8 w-40 h-40 rounded-full bg-white/20 blur-2xl pointer-events-none"></div>
        <div className="absolute bottom-0 left-0 -ml-8 -mb-8 w-32 h-32 rounded-full bg-black/10 blur-xl pointer-events-none"></div>
        
        <div className="relative z-10 flex flex-col md:flex-row justify-between items-start md:items-center gap-6">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <div className="p-1.5 bg-white/20 rounded-md backdrop-blur-sm">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="text-white"><path d="M21 12V7H5a2 2 0 0 1 0-4h14v4"/><path d="M3 5v14a2 2 0 0 0 2 2h16v-5"/><path d="M18 12a2 2 0 0 0 0 4h4v-4Z"/></svg>
              </div>
              <p className="text-white/90 text-sm font-medium">Total Active Savings</p>
            </div>
            <h2 className="text-3xl font-bold text-white tracking-tight mt-2">
              ৳ {txns.filter(t => t.status === 'approved').reduce((acc, curr) => acc + curr.amount, 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}
            </h2>
          </div>
          
          <div className="flex gap-3 w-full md:w-auto">
            <div className="flex-1 md:flex-none bg-white/10 backdrop-blur-md border border-white/20 rounded-2xl p-3 text-center min-w-[110px] shadow-sm">
              <p className="text-white/70 text-[10px] uppercase tracking-wider font-bold mb-1">Tenure</p>
              <p className="text-white font-bold text-sm">Unlimited</p>
            </div>
            <div className="flex-1 md:flex-none bg-white/10 backdrop-blur-md border border-white/20 rounded-2xl p-3 text-center min-w-[110px] shadow-sm">
              <p className="text-white/70 text-[10px] uppercase tracking-wider font-bold mb-1">Monthly Plan</p>
              <p className="text-white font-bold text-sm">৳ {monthlyAmount(format(new Date(), 'yyyy-MM')).toLocaleString('en-US')}</p>
            </div>
          </div>
        </div>
      </div>

      <div className="bg-white dark:bg-slate-800 p-4 rounded-b-2xl shadow-sm">
        <p className="text-sm font-medium text-slate-500 dark:text-slate-400 mb-6 border-b border-[#E5E7EB] dark:border-slate-700 pb-3">Your Savings Timeline</p>

        {loading ? (
          <div className="space-y-6">
            {[1, 2, 3, 4].map(i => (
              <div key={i} className="flex gap-4">
                <div className="w-16"><Skeleton className="h-10 w-full" /></div>
                <div className="flex flex-col items-center"><Skeleton className="h-3 w-3 rounded-full" /><Skeleton className="h-12 w-0.5 mt-2" /></div>
                <div className="flex-1"><Skeleton className="h-10 w-full" /></div>
              </div>
            ))}
          </div>
        ) : (
          <div className="relative">
            {timelineItems.length === 0 ? (
              <div className="text-center text-slate-500 py-8">No records found for selected period.</div>
            ) : (
              timelineItems.map((item, index) => {
                const isCompleted = item.status === 'Deposit Completed';
                const isNext = item.status === 'Next Deposit';
                const isUpcoming = item.status === 'Upcoming';
                const isRejected = item.status === 'Rejected';
                const isLast = index === timelineItems.length - 1;

                return (
                  <div key={item.id} className="flex gap-4">
                    {/* Date Column */}
                    <div className="w-16 pt-1 text-right">
                      <p className="text-sm font-medium text-slate-900 dark:text-white leading-tight">
                        {format(item.date, 'dd MMM')}
                      </p>
                      <p className="text-xs text-slate-500">{format(item.date, 'yyyy')}</p>
                    </div>

                    {/* Timeline Line/Dot Column */}
                    <div className="flex flex-col items-center">
                      <div className={cn(
                        "z-10 flex-shrink-0 transition-colors flex items-center justify-center rounded-full",
                        isCompleted ? "bg-green-500 text-white w-5 h-5 mt-0.5 shadow-sm" : 
                        isNext ? "bg-white dark:bg-slate-800 border-[3px] border-blue-500 w-4 h-4 mt-1 shadow-sm" : 
                        isRejected ? "bg-danger w-3.5 h-3.5 mt-1.5" :
                        "bg-slate-300 dark:bg-slate-600 w-3 h-3 mt-1.5"
                      )}>
                        {isCompleted && (
                          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
                        )}
                      </div>
                      {!isLast && (
                        <div className={cn(
                          "w-0.5 h-full flex-grow my-1 transition-colors",
                          isCompleted || isNext ? "bg-blue-200 dark:bg-blue-900" : "bg-slate-200 dark:bg-slate-700"
                        )} />
                      )}
                    </div>

                    {/* Content Column */}
                    <div className="flex-1 pb-8 pt-0.5">
                      <p className="text-base font-semibold text-slate-900 dark:text-white leading-none">
                        ৳{item.amount.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                        {isNext && item.amount < item.required && (
                          <span className="text-sm font-medium text-slate-500"> / ৳{item.required.toLocaleString('en-US')}</span>
                        )}
                      </p>
                      <p className={cn(
                        "text-xs mt-1 font-medium",
                        isCompleted || isNext ? "text-slate-500" : 
                        isRejected ? "text-danger" :
                        "text-slate-400"
                      )}>
                        {item.status}
                      </p>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}
      </div>
    </div>
  );
}
