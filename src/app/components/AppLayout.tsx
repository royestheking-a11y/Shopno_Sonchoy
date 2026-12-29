import React, { Suspense, useState, useEffect } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { 
  LayoutDashboard, Users, Wallet, 
  LogOut, Download, FileText, BarChart3, 
  Bell, Settings, Menu, X, PlusCircle, History, Landmark, Megaphone, BookOpen,
  MoreHorizontal, ChevronRight, ClipboardCheck
} from 'lucide-react';
import { cn } from './Layout';
import { useTranslation } from 'react-i18next';

import api from '../../utils/api';
import { useSocket } from '../../context/SocketContext';
import { Skeleton } from './ui/skeleton';
import { subscribeUserToPush } from '../../utils/push';
import { toast } from 'sonner';

const ADMIN_SIDEBAR = [
  { icon: LayoutDashboard, label: 'sidebar.dashboard', path: '/' },
  { icon: Users, label: 'sidebar.members', path: '/members' },
  { icon: Download, label: 'sidebar.deposit_approvals', path: '/deposits' },
  { icon: Landmark, label: 'sidebar.loan_approvals', path: '/loans' },
  { icon: Wallet, label: 'sidebar.master_wallet', path: '/wallet' },
  { icon: FileText, label: 'sidebar.ledger', path: '/ledger' },
  { icon: BarChart3, label: 'sidebar.reports', path: '/reports' },
  { icon: Megaphone, label: 'sidebar.broadcasts', path: '/broadcasts' },
  { icon: Bell, label: 'sidebar.monthly_closing', path: '/monthly-closing' },
  { icon: Settings, label: 'sidebar.settings', path: '/settings' },
];

const MEMBER_SIDEBAR = [
  { icon: LayoutDashboard, label: 'sidebar.dashboard', path: '/' },
  { icon: Wallet, label: 'sidebar.wallet', path: '/wallet' },
  { icon: PlusCircle, label: 'sidebar.deposit', path: '/deposit' },
  { icon: History, label: 'sidebar.deposit_history', path: '/deposit-history' },
  { icon: Landmark, label: 'sidebar.loan', path: '/request-loan' },
  { icon: History, label: 'sidebar.loan_history', path: '/loan-history' },
  { icon: FileText, label: 'sidebar.repay', path: '/repay-loan' },
  { icon: BookOpen, label: 'sidebar.rules', path: '/rules' },
  { icon: Settings, label: 'sidebar.settings', path: '/settings' },
];

export function AppLayout({ user }: { user: any }) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [showNotifications, setShowNotifications] = useState(false);
  const [selectedBroadcast, setSelectedBroadcast] = useState<any | null>(null);
  const [broadcasts, setBroadcasts] = useState<any[]>([]);
  const [notifications, setNotifications] = useState<any[]>([]);
  const navigate = useNavigate();
  const { t, i18n } = useTranslation();
  const { socket } = useSocket();

  useEffect(() => {
    fetchBroadcasts();
    fetchNotifications();

    if (!socket) return;
    
    const handleNewBroadcast = (broadcast: any) => {
      setBroadcasts(prev => {
        if (!prev.find(b => b._id === broadcast._id)) {
          toast.info(`New Broadcast: ${broadcast.title}`);
          return [broadcast, ...prev];
        }
        return prev;
      });
    };

    const handleNewNotification = (notification: any) => {
      // Check if notification is for this user or admin
      if ((user.role === 'admin' && notification.forAdmin) || 
          (notification.userId === user.id || notification.userId === user._id)) {
        
        setNotifications(prev => {
          if (!prev.find(n => n._id === notification._id)) {
            if (notification.type === 'success') toast.success(notification.title, { description: notification.message });
            else if (notification.type === 'danger') toast.error(notification.title, { description: notification.message });
            else if (notification.type === 'warning') toast.warning(notification.title, { description: notification.message });
            else toast.info(notification.title, { description: notification.message });
            
            return [notification, ...prev];
          }
          return prev;
        });
      }
    };

    socket.on('new_broadcast', handleNewBroadcast);
    socket.on('new_notification', handleNewNotification);

    return () => {
      socket.off('new_broadcast', handleNewBroadcast);
      socket.off('new_notification', handleNewNotification);
    };
  }, [socket, user.id, user._id, user.role]);

  // Subscribe to push notifications if permitted
  useEffect(() => {
    if (user && (user.id || user._id) && 'Notification' in window) {
      if (Notification.permission === 'granted') {
        subscribeUserToPush(user.id || user._id);
      } else if (Notification.permission !== 'denied') {
        Notification.requestPermission().then(permission => {
          if (permission === 'granted') {
            subscribeUserToPush(user.id || user._id);
          }
        });
      }
    }
  }, [user]);

  const fetchBroadcasts = async () => {
    try {
      const res = await api.get('/broadcasts');
      const unread = res.data.filter((b: any) => !b.readBy.includes(user._id || user.id));
      setBroadcasts(unread);
    } catch (err) {
      console.error('Failed to fetch broadcasts', err);
    }
  };

  const fetchNotifications = async () => {
    try {
      const res = await api.get('/inapp-notifications');
      const unread = res.data.filter((n: any) => !n.isRead);
      setNotifications(unread);
    } catch (err) {
      console.error('Failed to fetch notifications', err);
    }
  };

  const handleMarkAsRead = async (id: string, isNotification = false) => {
    try {
      if (isNotification) {
        await api.put(`/inapp-notifications/${id}/read`);
        setNotifications(prev => prev.filter(n => n._id !== id));
      } else {
        await api.put(`/broadcasts/${id}/read`);
        setBroadcasts(prev => prev.filter(b => b._id !== id));
      }
    } catch (err) {
      console.error('Failed to mark as read', err);
    }
  };

  const handleLogout = () => {
    localStorage.removeItem('shopno_auth');
    window.location.href = '/';
  };

  const SIDEBAR_ITEMS = user?.role === 'admin' ? ADMIN_SIDEBAR : MEMBER_SIDEBAR;

  const renderBottomNav = () => {
    if (user?.role === 'admin') {
      return (
        <div className="md:hidden fixed bottom-0 left-0 right-0 bg-white/80 dark:bg-slate-900/80 backdrop-blur-xl border-t border-[#E5E7EB] dark:border-slate-800 z-50 pb-safe">
          <div className="flex items-center justify-around px-2 py-2">
            <NavLink to="/" className={({isActive}) => cn("flex flex-col items-center gap-1 p-2 w-16 transition-all", isActive ? "text-primary" : "text-slate-500 hover:text-slate-900 dark:hover:text-white")}>
              <LayoutDashboard size={20} />
              <span className="text-[10px] font-medium">Home</span>
            </NavLink>
            <NavLink to="/members" className={({isActive}) => cn("flex flex-col items-center gap-1 p-2 w-16 transition-all", isActive ? "text-primary" : "text-slate-500 hover:text-slate-900 dark:hover:text-white")}>
              <Users size={20} />
              <span className="text-[10px] font-medium">Members</span>
            </NavLink>
            <NavLink to="/deposits" className={({isActive}) => cn("flex flex-col items-center gap-1 p-2 w-16 transition-all", isActive ? "text-primary" : "text-slate-500 hover:text-slate-900 dark:hover:text-white")}>
              <ClipboardCheck size={20} />
              <span className="text-[10px] font-medium">Approvals</span>
            </NavLink>
            <NavLink to="/wallet" className={({isActive}) => cn("flex flex-col items-center gap-1 p-2 w-16 transition-all", isActive ? "text-primary" : "text-slate-500 hover:text-slate-900 dark:hover:text-white")}>
              <Wallet size={20} />
              <span className="text-[10px] font-medium">Wallet</span>
            </NavLink>
            <button onClick={() => setMobileMenuOpen(true)} className={cn("flex flex-col items-center gap-1 p-2 w-16 transition-all text-slate-500 hover:text-slate-900 dark:hover:text-white")}>
              <MoreHorizontal size={20} />
              <span className="text-[10px] font-medium">Menu</span>
            </button>
          </div>
        </div>
      );
    }

    return (
      <div className="md:hidden fixed bottom-0 left-0 right-0 bg-white/80 dark:bg-slate-900/80 backdrop-blur-xl border-t border-[#E5E7EB] dark:border-slate-800 z-50 pb-safe shadow-[0_-10px_40px_rgba(0,0,0,0.05)]">
        <div className="flex items-center justify-around px-2 py-2">
          <NavLink to="/" className={({isActive}) => cn("flex flex-col items-center gap-1 p-2 w-16 transition-all", isActive ? "text-primary" : "text-slate-500 hover:text-slate-900 dark:hover:text-white")}>
            <LayoutDashboard size={20} />
            <span className="text-[10px] font-medium">Home</span>
          </NavLink>
          <NavLink to="/wallet" className={({isActive}) => cn("flex flex-col items-center gap-1 p-2 w-16 transition-all", isActive ? "text-primary" : "text-slate-500 hover:text-slate-900 dark:hover:text-white")}>
            <Wallet size={20} />
            <span className="text-[10px] font-medium">Wallet</span>
          </NavLink>
          <NavLink to="/deposit" className={({isActive}) => cn("flex flex-col items-center gap-1 p-2 w-16 transition-all relative", isActive ? "text-primary" : "text-slate-500 hover:text-slate-900 dark:hover:text-white")}>
            <div className="absolute -top-4 w-12 h-12 bg-gradient-to-tr from-primary to-blue-500 rounded-full flex items-center justify-center text-white shadow-lg border-4 border-white dark:border-slate-900 transform active:scale-95 transition-transform">
              <PlusCircle size={24} />
            </div>
            <span className="text-[10px] font-medium mt-6">Deposit</span>
          </NavLink>
          <NavLink to="/deposit-history" className={({isActive}) => cn("flex flex-col items-center gap-1 p-2 w-16 transition-all", isActive ? "text-primary" : "text-slate-500 hover:text-slate-900 dark:hover:text-white")}>
            <History size={20} />
            <span className="text-[10px] font-medium">History</span>
          </NavLink>
          <button onClick={() => setMobileMenuOpen(true)} className={cn("flex flex-col items-center gap-1 p-2 w-16 transition-all text-slate-500 hover:text-slate-900 dark:hover:text-white")}>
            <MoreHorizontal size={20} />
            <span className="text-[10px] font-medium">Menu</span>
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex text-slate-900 dark:text-slate-50 relative pb-16 md:pb-0">
      {/* Sidebar (Desktop Only) */}
      <aside className="hidden md:flex sticky top-0 h-screen inset-y-0 left-0 z-50 w-64 bg-white dark:bg-slate-900 border-r border-[#E5E7EB] dark:border-slate-800 flex-col">
        <div className="h-16 flex items-center px-6 border-b border-[#E5E7EB] dark:border-slate-800">
          <div className="flex items-center gap-2 text-primary font-bold text-xl tracking-tight">
            <div className="w-8 h-8 rounded-lg bg-primary flex items-center justify-center text-white shadow-sm">
              <span className="font-sans font-bold text-lg">S</span>
            </div>
            Shopno Sonchoy
          </div>
        </div>
        
        <div className="flex-1 overflow-y-auto py-4 px-3 space-y-1 scrollbar-hide">
          <div className="px-3 mb-2 text-xs font-semibold text-slate-400 uppercase tracking-wider">
            {user?.role === 'admin' ? t('sidebar.admin_title') : t('sidebar.member_title')}
          </div>
          {SIDEBAR_ITEMS.map((item) => (
            <NavLink
              key={item.path}
              to={item.path}
              onClick={() => {}}
              className={({ isActive }) => cn(
                "flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-all duration-200",
                isActive 
                  ? "bg-primary/10 text-primary dark:bg-primary/20" 
                  : "text-slate-600 hover:bg-slate-50 dark:text-slate-400 dark:hover:bg-slate-800/50 hover:text-slate-900 dark:hover:text-slate-100"
              )}
            >
              <item.icon size={18} className="shrink-0" />
              {t(item.label)}
            </NavLink>
          ))}
        </div>

        <div className="p-4 border-t border-[#E5E7EB] dark:border-slate-700">
          <div className="flex items-center gap-3 mb-4">
            <div className="w-10 h-10 rounded-full bg-primary/10 border border-primary/20 flex items-center justify-center text-primary font-bold">
              {user?.name?.charAt(0) || 'U'}
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">{user?.name}</p>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate capitalize">{user?.role}</p>
            </div>
          </div>
          <button 
            onClick={handleLogout}
            className="w-full flex items-center justify-center gap-2 py-2 text-sm font-medium text-danger hover:bg-danger/10 rounded-lg transition-colors"
          >
            <LogOut size={16} />
            {t('sidebar.logout')}
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0 relative">
        {/* Header */}
        <header className="h-16 flex items-center justify-between px-4 sm:px-6 lg:px-8 border-b border-[#E5E7EB] dark:border-slate-800 bg-white/80 dark:bg-slate-900/80 backdrop-blur-xl sticky top-0 z-40">
          <div className="flex items-center gap-3">
            <button 
              onClick={() => setMobileMenuOpen(true)}
              className="w-10 h-10 rounded-full bg-gradient-to-tr from-primary to-blue-500 flex items-center justify-center text-white font-bold shadow-md md:hidden hover:opacity-90 active:scale-95 transition-all"
            >
              {user?.name?.charAt(0) || 'U'}
            </button>
            <div className="md:hidden flex flex-col justify-center">
              <span className="font-bold text-slate-900 dark:text-white leading-tight truncate max-w-[150px]">Shopno Sonchoy</span>
            </div>

            {/* Desktop search */}
            <div className="relative max-w-md w-full hidden md:block">
              <input 
                type="text" 
                placeholder={t('common.search')} 
                className="w-64 pl-10 pr-4 py-2 bg-slate-100 dark:bg-slate-800 border-transparent focus:bg-white dark:focus:bg-slate-700 focus:border-primary focus:ring-2 focus:ring-primary/20 rounded-full text-sm transition-all outline-none"
              />
              <div className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400">
                <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>
              </div>
            </div>
          </div>
          <div className="flex items-center gap-3 relative">
            
            {/* Language Toggle */}
            <button
              onClick={() => i18n.changeLanguage(i18n.language === 'en' ? 'bn' : 'en')}
              className="px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-sm font-bold text-slate-600 dark:text-slate-300 hover:text-primary transition-colors border border-[#E5E7EB] dark:border-slate-700 shadow-sm"
            >
              {i18n.language === 'en' ? 'বাংলা' : 'EN'}
            </button>

            <button 
              onClick={() => setShowNotifications(!showNotifications)}
              className="relative p-2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors bg-slate-100 dark:bg-slate-800 rounded-full"
            >
              <Bell size={18} />
              {(broadcasts.length > 0 || notifications.length > 0) && (
                <span className="absolute top-1.5 right-1.5 w-2.5 h-2.5 rounded-full bg-danger border-2 border-white dark:border-slate-800"></span>
              )}
            </button>

            {showNotifications && (
              <div className="absolute right-0 top-12 mt-2 w-80 bg-white dark:bg-slate-800 rounded-2xl shadow-premium border border-[#E5E7EB] dark:border-slate-700 overflow-hidden z-50">
                <div className="p-4 border-b border-[#E5E7EB] dark:border-slate-700 bg-slate-50/50 dark:bg-slate-900/50">
                  <h3 className="font-bold text-slate-900 dark:text-white">{t('common.notifications')}</h3>
                </div>
                <div className="max-h-80 overflow-y-auto">
                  {(broadcasts.length === 0 && notifications.length === 0) ? (
                    <div className="p-6 text-center text-slate-500 text-sm">
                      {t('common.no_notifications')}
                    </div>
                  ) : (
                    <div className="divide-y divide-[#E5E7EB] dark:divide-slate-700">
                      {notifications.map(n => (
                        <div 
                          key={n._id} 
                          className="p-4 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
                        >
                          <div className="flex justify-between items-start mb-1">
                            <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                              n.type === 'danger' ? 'bg-danger/10 text-danger' :
                              n.type === 'warning' ? 'bg-warning/10 text-warning' :
                              n.type === 'success' ? 'bg-success/10 text-success' :
                              'bg-primary/10 text-primary'
                            }`}>
                              {n.type || 'SYSTEM'}
                            </span>
                            <button 
                              onClick={(e) => {
                                e.stopPropagation();
                                handleMarkAsRead(n._id, true);
                              }}
                              className="text-xs text-primary hover:underline font-medium"
                            >
                              {t('common.mark_read')}
                            </button>
                          </div>
                          <h4 className="font-bold text-sm text-slate-900 dark:text-white mt-1">{n.title}</h4>
                          <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 line-clamp-2">
                            {n.message}
                          </p>
                          <p className="text-[10px] text-slate-400 mt-2">
                            {new Date(n.date).toLocaleString()}
                          </p>
                        </div>
                      ))}
                      {broadcasts.map(b => (
                        <div 
                          key={b._id} 
                          className="p-4 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors cursor-pointer"
                          onClick={() => {
                            setSelectedBroadcast(b);
                            setShowNotifications(false);
                          }}
                        >
                          <div className="flex justify-between items-start mb-1">
                            <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                              b.type === 'danger' ? 'bg-danger/10 text-danger' :
                              b.type === 'warning' ? 'bg-warning/10 text-warning' :
                              b.type === 'success' ? 'bg-success/10 text-success' :
                              'bg-primary/10 text-primary'
                            }`}>
                              BROADCAST
                            </span>
                            <button 
                              onClick={(e) => {
                                e.stopPropagation();
                                handleMarkAsRead(b._id, false);
                              }}
                              className="text-xs text-primary hover:underline font-medium"
                            >
                              {t('common.mark_read')}
                            </button>
                          </div>
                          <h4 className="font-bold text-sm text-slate-900 dark:text-white mt-1">{b.title}</h4>
                          <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 line-clamp-2">
                            {b.message}
                          </p>
                          <p className="text-[10px] text-slate-400 mt-2">
                            {new Date(b.date).toLocaleString()}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </header>

        {/* Page Content */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8">
          <div className="max-w-7xl mx-auto">
            <Suspense fallback={<div className="space-y-6"><Skeleton className="h-8 w-48" /><Skeleton className="h-40 w-full rounded-3xl" /><Skeleton className="h-64 w-full rounded-3xl" /></div>}>
              <Outlet />
            </Suspense>
          </div>
        </main>
      </div>

      {/* Broadcast Details Modal */}
      {selectedBroadcast && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
          <div className="bg-white dark:bg-slate-800 rounded-2xl shadow-xl w-full max-w-md p-6 relative animate-in fade-in zoom-in duration-200">
            <button 
              onClick={() => setSelectedBroadcast(null)} 
              className="absolute top-4 right-4 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
            >
              <X size={20} />
            </button>
            <div className="mb-4">
              <span className={`px-2 py-0.5 rounded text-xs font-bold uppercase inline-block ${
                selectedBroadcast.type === 'danger' ? 'bg-danger/10 text-danger' :
                selectedBroadcast.type === 'warning' ? 'bg-warning/10 text-warning' :
                selectedBroadcast.type === 'success' ? 'bg-success/10 text-success' :
                'bg-primary/10 text-primary'
              }`}>
                {selectedBroadcast.type}
              </span>
              <span className="ml-3 text-xs text-slate-500">
                {new Date(selectedBroadcast.date).toLocaleString()}
              </span>
            </div>
            <h2 className="text-xl font-bold text-slate-900 dark:text-white mb-4 leading-tight">{selectedBroadcast.title}</h2>
            <div className="text-sm text-slate-600 dark:text-slate-300 whitespace-pre-wrap bg-slate-50 dark:bg-slate-900/50 p-4 rounded-xl border border-slate-100 dark:border-slate-700">
              {selectedBroadcast.message}
            </div>
            <div className="mt-6 flex justify-end gap-3">
              <button 
                onClick={() => setSelectedBroadcast(null)}
                className="px-4 py-2 bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 rounded-lg text-sm font-medium transition-colors"
              >
                Close
              </button>
              <button 
                onClick={() => {
                  handleMarkAsRead(selectedBroadcast._id, false);
                  setSelectedBroadcast(null);
                }}
                className="px-4 py-2 bg-primary hover:bg-primary-dark text-white rounded-lg text-sm font-medium transition-colors"
              >
                {t('common.mark_read')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Mobile Bottom Navigation */}
      {renderBottomNav()}

      {/* Mobile Menu Bottom Sheet */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-[100] md:hidden">
          <div className="absolute inset-0 bg-black/60 backdrop-blur-sm transition-opacity" onClick={() => setMobileMenuOpen(false)}></div>
          <div className="absolute bottom-0 left-0 right-0 bg-white dark:bg-slate-900 rounded-t-[32px] shadow-2xl transform transition-transform animate-in slide-in-from-bottom duration-300 pb-safe max-h-[85vh] flex flex-col">
            <div className="p-5 flex justify-center shrink-0">
              <div className="w-12 h-1.5 bg-slate-200 dark:bg-slate-700 rounded-full"></div>
            </div>
            <div className="flex-1 overflow-y-auto px-4 pb-6 scrollbar-hide space-y-2">
              <div className="flex items-center gap-4 mb-6 p-4 bg-slate-50 dark:bg-slate-800/50 rounded-2xl border border-[#E5E7EB] dark:border-slate-700">
                <div className="w-12 h-12 rounded-full bg-primary/10 border border-primary/20 flex items-center justify-center text-primary font-bold text-xl">
                  {user?.name?.charAt(0) || 'U'}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-base font-bold text-slate-900 dark:text-slate-100 truncate">{user?.name}</p>
                  <p className="text-sm text-slate-500 dark:text-slate-400 truncate capitalize">{user?.role}</p>
                </div>
              </div>

              <h3 className="px-2 pb-2 text-xs font-bold text-slate-400 uppercase tracking-widest">Menu</h3>
              {SIDEBAR_ITEMS.map((item) => (
                <NavLink
                  key={item.path}
                  to={item.path}
                  onClick={() => setMobileMenuOpen(false)}
                  className={({ isActive }) => cn(
                    "flex items-center justify-between p-4 rounded-2xl font-semibold transition-all active:scale-[0.98]",
                    isActive 
                      ? "bg-primary/10 text-primary" 
                      : "text-slate-700 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800"
                  )}
                >
                  {({ isActive }) => (
                    <>
                      <div className="flex items-center gap-4">
                        <div className={cn("p-2.5 rounded-xl flex items-center justify-center shadow-sm", isActive ? "bg-primary text-white" : "bg-white dark:bg-slate-800 text-slate-500 border border-slate-100 dark:border-slate-700")}>
                          <item.icon size={20} strokeWidth={isActive ? 2.5 : 2} />
                        </div>
                        {t(item.label)}
                      </div>
                      <ChevronRight size={18} className="text-slate-400" />
                    </>
                  )}
                </NavLink>
              ))}
              <div className="mt-6 pt-6 border-t border-[#E5E7EB] dark:border-slate-800">
                <button 
                  onClick={handleLogout}
                  className="w-full flex items-center justify-between p-4 rounded-2xl font-semibold text-danger hover:bg-danger/10 transition-colors active:scale-[0.98]"
                >
                  <div className="flex items-center gap-4">
                    <div className="p-2.5 rounded-xl bg-danger text-white shadow-sm flex items-center justify-center">
                      <LogOut size={20} strokeWidth={2.5} />
                    </div>
                    {t('sidebar.logout')}
                  </div>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
