import React, { lazy, Suspense, useEffect, useState } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { SocketProvider } from '../context/SocketContext';

import { AppLayout } from './components/AppLayout';

// Each page is downloaded when it is opened, so the first load stays small
const page = (load: () => Promise<any>, name: string) => lazy<React.ComponentType<any>>(() => load().then(m => ({ default: m[name] })));

const Login = page(() => import('./components/Login'), 'Login');
const AdminDashboard = page(() => import('./components/Dashboard'), 'Dashboard');
const Members = page(() => import('./components/Members'), 'Members');
const DepositApprovals = page(() => import('./components/admin/DepositApprovals'), 'DepositApprovals');
const LoanApprovals = page(() => import('./components/admin/LoanApprovals'), 'LoanApprovals');
const Ledger = page(() => import('./components/admin/Ledger'), 'Ledger');
const MasterWallet = page(() => import('./components/admin/MasterWallet'), 'MasterWallet');
const Reports = page(() => import('./components/admin/Reports'), 'Reports');
const MemberDashboard = page(() => import('./components/member/MemberDashboard'), 'MemberDashboard');
const MonthlyClosing = page(() => import('./components/admin/MonthlyClosing'), 'MonthlyClosing');
const RepayLoan = page(() => import('./components/member/RepayLoan'), 'RepayLoan');
const DepositFlow = page(() => import('./components/member/DepositFlow'), 'DepositFlow');
const LoanRequest = page(() => import('./components/member/LoanRequest'), 'LoanRequest');
const LoanHistory = page(() => import('./components/member/LoanHistory'), 'LoanHistory');
const MemberWallet = page(() => import('./components/member/MemberWallet'), 'MemberWallet');
const DepositHistory = page(() => import('./components/member/DepositHistory'), 'DepositHistory');
const MemberRules = page(() => import('./components/member/MemberRules'), 'MemberRules');
const Settings = page(() => import('./components/Settings'), 'Settings');
const Broadcasts = page(() => import('./components/admin/Broadcasts'), 'Broadcasts');

const Placeholder = ({ title }: { title: string }) => (
  <div className="flex flex-col items-center justify-center h-[60vh] text-center">
    <div className="w-20 h-20 bg-slate-100 dark:bg-slate-800 rounded-full flex items-center justify-center mb-6">
      <span className="text-3xl">🚧</span>
    </div>
    <h2 className="text-2xl font-bold text-slate-900 dark:text-white mb-2">{title}</h2>
    <p className="text-slate-500 dark:text-slate-400 max-w-md">
      This module is part of the enterprise plan and is currently under development.
    </p>
  </div>
);

import { Toaster } from 'sonner';

export default function App() {
  const [user, setUser] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const authData = localStorage.getItem('shopno_auth');
    if (authData) {
      try {
        const parsed = JSON.parse(authData);
        if (parsed.user) {
          setUser(parsed.user);
        } else {
          // Fallback for old local storage
          setUser(parsed);
        }
      } catch (e) {
        console.error(e);
      }
    }
    setLoading(false);
  }, []);

  if (loading) return <div className="min-h-screen bg-[#FAFAFA] dark:bg-slate-900 flex items-center justify-center">Loading...</div>;

  if (!user) {
    return (
      <BrowserRouter>
        <Toaster position="top-center" richColors />
        <Routes>
          <Route path="*" element={<Suspense fallback={<div className="min-h-screen bg-slate-50" />}><Login /></Suspense>} />
        </Routes>
      </BrowserRouter>
    );
  }

  return (
    <BrowserRouter>
      <Toaster position="top-center" richColors />
      <SocketProvider>
        <Routes>
        <Route path="/" element={<AppLayout user={user} />}>
          {user.role === 'admin' ? (
            <>
              <Route index element={<AdminDashboard />} />
              <Route path="members" element={<Members />} />
              <Route path="deposits" element={<DepositApprovals />} />
              <Route path="loans" element={<LoanApprovals />} />
              <Route path="wallet" element={<MasterWallet />} />
              <Route path="ledger" element={<Ledger />} />
              <Route path="reports" element={<Reports />} />
              <Route path="monthly-closing" element={<MonthlyClosing />} />
              <Route path="broadcasts" element={<Broadcasts />} />
              <Route path="settings" element={<Settings user={user} />} />
              <Route path="*" element={<Placeholder title="Admin Module" />} />
            </>
          ) : (
            <>
              <Route index element={<MemberDashboard user={user} />} />
              <Route path="deposit" element={<DepositFlow user={user} />} />
              <Route path="deposit-history" element={<DepositHistory user={user} />} />
              <Route path="request-loan" element={<LoanRequest user={user} />} />
              <Route path="loan-history" element={<LoanHistory user={user} />} />
              <Route path="repay-loan" element={<RepayLoan user={user} />} />
              <Route path="wallet" element={<MemberWallet user={user} />} />
              <Route path="rules" element={<MemberRules />} />
              <Route path="settings" element={<Settings user={user} />} />
              <Route path="*" element={<Placeholder title="Member Module" />} />
            </>
          )}
        </Route>
        </Routes>
      </SocketProvider>
    </BrowserRouter>
  );
}
