import React, { useState, useEffect } from 'react';
import { Save, User, Bell, Lock, Shield, X, AlertTriangle } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { startRegistration } from '@simplewebauthn/browser';
import api from '../../utils/api';

const Modal = ({ isOpen, onClose, title, children }: any) => {
  if (!isOpen) return null;
  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm transition-opacity">
      <div className="bg-white dark:bg-slate-800 rounded-3xl shadow-2xl w-full max-w-md max-h-[90vh] overflow-y-auto animate-in fade-in zoom-in-95 duration-200">
        <div className="flex justify-between items-center p-5 border-b border-[#E5E7EB] dark:border-slate-700 bg-slate-50/50 dark:bg-slate-900/50 sticky top-0 z-10">
          <h3 className="font-bold text-lg text-slate-900 dark:text-white">{title}</h3>
          <button onClick={onClose} className="p-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors">
            <X size={20} />
          </button>
        </div>
        <div className="p-6">
          {children}
        </div>
      </div>
    </div>
  );
};

export function Settings({ user }: { user: any }) {
  const { t } = useTranslation();
  const [activeTab, setActiveTab] = useState('profile');
  const [passwords, setPasswords] = useState({ current: '', new: '', confirm: '' });
  const [passStatus, setPassStatus] = useState('');
  const [userData, setUserData] = useState(user);
  const [interestRate, setInterestRate] = useState(5);
  const [saveStatus, setSaveStatus] = useState('');
  
  const [isResetModalOpen, setIsResetModalOpen] = useState(false);

  useEffect(() => {
    // Fetch fresh user data
    api.get(`/users/${user.id || user._id}`)
      .then(res => setUserData(res.data))
      .catch(console.error);
      
    if (user.role === 'admin') {
      api.get('/settings')
        .then(res => setInterestRate(res.data.globalInterestRate || 5))
        .catch(console.error);
    }
  }, [user]);

  const handleSaveAdminSettings = async () => {
    try {
      setSaveStatus('Saving...');
      await api.put('/settings', { globalInterestRate: interestRate });
      setSaveStatus('Settings updated successfully!');
      setTimeout(() => setSaveStatus(''), 3000);
    } catch (err: any) {
      setSaveStatus(err.response?.data?.message || 'Error updating settings');
    }
  };

  const handlePasswordChange = async () => {
    if (passwords.new !== passwords.confirm) {
      setPassStatus('Passwords do not match');
      return;
    }
    if (passwords.new.length < 6) {
      setPassStatus('Password must be at least 6 characters');
      return;
    }
    try {
      setPassStatus('Updating...');
      await api.put(`/users/${user.id || user._id}/password`, {
        currentPassword: passwords.current,
        newPassword: passwords.new
      });
      setPassStatus('Password updated successfully!');
      setPasswords({ current: '', new: '', confirm: '' });
      setTimeout(() => setPassStatus(''), 3000);
    } catch (err: any) {
      setPassStatus(err.response?.data?.message || 'Error updating password');
    }
  };

  const handleRegisterBiometric = async () => {
    try {
      setPassStatus('Initializing biometric registration...');
      
      const resp = await api.get('/webauthn/generate-registration-options');
      const options = resp.data;
      
      const attResp = await startRegistration({ optionsJSON: options });
      
      await api.post('/webauthn/verify-registration', attResp);
      
      setPassStatus('Biometric registration successful!');
      setTimeout(() => setPassStatus(''), 3000);
    } catch (err: any) {
      console.error(err);
      if (err.name === 'NotAllowedError') {
        setPassStatus('Biometric registration cancelled.');
      } else {
        setPassStatus(err.response?.data?.error || err.message || 'Error registering biometric');
      }
    }
  };

  const handleResetTransactions = async () => {
    try {
      setSaveStatus('Resetting all transactions...');
      setIsResetModalOpen(false);
      await api.post('/settings/reset-transactions');
      setSaveStatus('All transactions successfully reset! System is 100% clean.');
      setTimeout(() => setSaveStatus(''), 4000);
    } catch (err: any) {
      setSaveStatus(err.response?.data?.error || 'Failed to reset transactions');
      setIsResetModalOpen(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white tracking-tight">{t('sidebar.settings')}</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">Manage your account preferences and system settings.</p>
      </div>

      <div className="flex flex-col lg:flex-row gap-6">
        {/* Settings Sidebar */}
        <div className="w-full lg:w-64 shrink-0 space-y-1">
          <button 
            onClick={() => setActiveTab('profile')}
            className={`w-full flex items-center gap-3 px-4 py-3 text-sm font-medium rounded-xl transition-colors ${activeTab === 'profile' ? 'bg-primary text-white' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'}`}
          >
            <User size={18} /> {t('settings.tab_profile')}
          </button>
          <button 
            onClick={() => setActiveTab('security')}
            className={`w-full flex items-center gap-3 px-4 py-3 text-sm font-medium rounded-xl transition-colors ${activeTab === 'security' ? 'bg-primary text-white' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'}`}
          >
            <Shield size={18} /> {t('settings.tab_security')}
          </button>
          <button 
            onClick={() => setActiveTab('notifications')}
            className={`w-full flex items-center gap-3 px-4 py-3 text-sm font-medium rounded-xl transition-colors ${activeTab === 'notifications' ? 'bg-primary text-white' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'}`}
          >
            <Bell size={18} /> {t('settings.tab_notifications')}
          </button>
          {user.role === 'admin' && (
            <button 
              onClick={() => setActiveTab('admin')}
              className={`w-full flex items-center gap-3 px-4 py-3 text-sm font-medium rounded-xl transition-colors ${activeTab === 'admin' ? 'bg-primary text-white' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'}`}
            >
              <User size={18} /> Admin Settings
            </button>
          )}
        </div>

        {/* Settings Content */}
        <div className="flex-1 bg-white dark:bg-slate-800 rounded-3xl shadow-premium border border-[#E5E7EB] dark:border-slate-700 p-6 sm:p-8">
          
          {activeTab === 'profile' && (
            <div className="max-w-2xl space-y-6">
              <h3 className="text-lg font-bold text-slate-900 dark:text-white mb-4">{t('settings.personal_info')}</h3>
              <div className="flex items-center gap-6 mb-6">
                <img 
                  src={`https://api.dicebear.com/7.x/notionists/svg?seed=${userData.email || userData.name}&backgroundColor=e2e8f0,c7d2fe,fde68a`} 
                  alt="Auto Avatar" 
                  className="w-20 h-20 rounded-2xl border border-primary/20 bg-primary/5 object-cover shadow-sm" 
                />
                <div>
                  <div className="inline-flex items-center px-3 py-1 rounded-full bg-gradient-to-r from-amber-200 to-amber-100 text-amber-800 text-xs font-bold mb-2 border border-amber-300">
                    Premium Auto Avatar
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">Your premium avatar is automatically generated. No upload needed.</p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-2">{t('settings.full_name')}</label>
                  <input type="text" defaultValue={userData.name} disabled className="w-full px-4 py-2.5 bg-slate-100 dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-700 rounded-xl text-sm outline-none text-slate-500 cursor-not-allowed" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-2">{t('settings.member_id_role')}</label>
                  <input type="text" defaultValue={userData.memberId || userData.id || userData._id} disabled className="w-full px-4 py-2.5 bg-slate-100 dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-700 rounded-xl text-sm outline-none text-slate-500 cursor-not-allowed" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-2">{t('settings.email')}</label>
                  <input type="email" defaultValue={userData.email} disabled className="w-full px-4 py-2.5 bg-slate-100 dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-700 rounded-xl text-sm outline-none text-slate-500 cursor-not-allowed" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-2">{t('settings.phone')}</label>
                  <input type="text" defaultValue={userData.phone || '-'} disabled className="w-full px-4 py-2.5 bg-slate-100 dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-700 rounded-xl text-sm outline-none text-slate-500 cursor-not-allowed" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-2">Alternate Phone</label>
                  <input type="text" defaultValue={userData.alternatePhone || '-'} disabled className="w-full px-4 py-2.5 bg-slate-100 dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-700 rounded-xl text-sm outline-none text-slate-500 cursor-not-allowed" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-2">NID Number</label>
                  <input type="text" defaultValue={userData.nidNumber || '-'} disabled className="w-full px-4 py-2.5 bg-slate-100 dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-700 rounded-xl text-sm outline-none text-slate-500 cursor-not-allowed" />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-2">Address</label>
                  <input type="text" defaultValue={userData.address || '-'} disabled className="w-full px-4 py-2.5 bg-slate-100 dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-700 rounded-xl text-sm outline-none text-slate-500 cursor-not-allowed" />
                </div>
              </div>
            </div>
          )}

          {activeTab === 'security' && (
            <div className="max-w-xl space-y-6">
              <h3 className="text-lg font-bold text-slate-900 dark:text-white mb-4">{t('settings.change_password')}</h3>
              <div className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">{t('settings.current_password')}</label>
                  <input type="password" value={passwords.current} onChange={e => setPasswords({ ...passwords, current: e.target.value })} className="w-full px-4 py-2.5 bg-slate-50 dark:bg-slate-900/50 border border-[#E5E7EB] dark:border-slate-700 rounded-xl text-sm outline-none focus:border-primary dark:text-white" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">{t('settings.new_password')}</label>
                  <input type="password" value={passwords.new} onChange={e => setPasswords({ ...passwords, new: e.target.value })} className="w-full px-4 py-2.5 bg-slate-50 dark:bg-slate-900/50 border border-[#E5E7EB] dark:border-slate-700 rounded-xl text-sm outline-none focus:border-primary dark:text-white" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">{t('settings.confirm_password')}</label>
                  <input type="password" value={passwords.confirm} onChange={e => setPasswords({ ...passwords, confirm: e.target.value })} className="w-full px-4 py-2.5 bg-slate-50 dark:bg-slate-900/50 border border-[#E5E7EB] dark:border-slate-700 rounded-xl text-sm outline-none focus:border-primary dark:text-white" />
                </div>
                {passStatus && <p className="text-sm font-medium text-primary">{passStatus}</p>}
                
                <div className="flex gap-4">
                  <button onClick={handlePasswordChange} className="mt-4 flex-1 flex items-center justify-center gap-2 bg-primary hover:bg-primary-dark text-white px-6 py-2.5 rounded-xl font-medium transition-colors">
                    <Save size={18} /> Update Password
                  </button>
                  <button onClick={handleRegisterBiometric} className="mt-4 flex-1 flex items-center justify-center gap-2 bg-slate-900 hover:bg-slate-800 text-white px-6 py-2.5 rounded-xl font-medium transition-colors">
                    <Shield size={18} /> Register Biometric
                  </button>
                </div>
                <p className="text-xs text-slate-500 mt-2 text-center">Register Biometric allows you to log in with Face ID or Fingerprint on this device.</p>
              </div>
            </div>
          )}

          {activeTab === 'notifications' && (
            <div className="max-w-xl space-y-6">
              <h3 className="text-lg font-bold text-slate-900 dark:text-white mb-4">{t('settings.notification_prefs')}</h3>
              <div className="space-y-4">
                {[
                  { title: t('settings.email_notifs'), desc: t('settings.email_notifs_desc') },
                  { title: t('settings.sms_alerts'), desc: t('settings.sms_alerts_desc') },
                  { title: t('settings.marketing_updates'), desc: t('settings.marketing_updates_desc') }
                ].map((item, i) => (
                  <div key={i} className="flex items-start justify-between p-4 rounded-xl border border-[#E5E7EB] dark:border-slate-700">
                    <div>
                      <p className="font-medium text-slate-900 dark:text-white text-sm">{item.title}</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">{item.desc}</p>
                    </div>
                    <label className="relative inline-flex items-center cursor-pointer">
                      <input type="checkbox" className="sr-only peer" defaultChecked={i < 2} />
                      <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer dark:bg-slate-700 peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all dark:border-gray-600 peer-checked:bg-primary"></div>
                    </label>
                  </div>
                ))}
              </div>
            </div>
          )}

          {activeTab === 'admin' && user.role === 'admin' && (
            <div className="max-w-xl space-y-6">
              <h3 className="text-lg font-bold text-slate-900 dark:text-white mb-4">Platform Settings</h3>
              <div className="space-y-6">
                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-2">Monthly Interest Rate for New Loans (%)</label>
                  <input 
                    type="number" 
                    value={interestRate} 
                    onChange={e => setInterestRate(parseFloat(e.target.value))} 
                    className="w-full px-4 py-2.5 bg-slate-50 dark:bg-slate-900/50 border border-[#E5E7EB] dark:border-slate-700 rounded-xl text-sm outline-none focus:border-primary dark:text-white" 
                  />
                  <p className="text-xs text-slate-500 mt-2">This applies to all new loans requested by members.</p>

                  <button onClick={handleSaveAdminSettings} className="mt-4 flex items-center gap-2 bg-primary hover:bg-primary-dark text-white px-6 py-2.5 rounded-xl font-medium transition-colors">
                    <Save size={18} /> Update Interest Rate
                  </button>
                </div>

                <div className="pt-6 border-t border-slate-200 dark:border-slate-700">
                  <h4 className="font-bold text-rose-600 dark:text-rose-400 text-sm mb-1">Reset All Transactions</h4>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mb-3">Wipe all deposits, loans, repayments, and master wallet withdrawal logs to start fresh with clean test data.</p>
                  <button 
                    onClick={() => setIsResetModalOpen(true)}
                    className="flex items-center gap-2 bg-rose-600 hover:bg-rose-700 text-white px-5 py-2.5 rounded-xl font-bold text-xs transition-colors shadow-sm"
                  >
                    Clear All Transactions & Start Fresh
                  </button>
                </div>
                
                {saveStatus && (
                  <p className={`text-sm ${saveStatus.includes('success') || saveStatus.includes('reset') ? 'text-green-500' : 'text-red-500'}`}>
                    {saveStatus}
                  </p>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      <Modal isOpen={isResetModalOpen} onClose={() => setIsResetModalOpen(false)} title="Confirm Action">
        <div className="flex flex-col items-center text-center">
          <div className="w-16 h-16 bg-rose-100 dark:bg-rose-900/20 text-rose-600 dark:text-rose-400 rounded-full flex items-center justify-center mb-4">
            <AlertTriangle size={32} />
          </div>
          <h3 className="text-xl font-bold text-slate-900 dark:text-white mb-2">Are you absolutely sure?</h3>
          <p className="text-sm text-slate-500 dark:text-slate-400 mb-6">
            This action will permanently delete all deposit, loan, repayment, and expense records. Master wallet and member balances will be reset to 0. This cannot be undone.
          </p>
          <div className="flex gap-3 w-full">
            <button
              onClick={() => setIsResetModalOpen(false)}
              className="flex-1 py-3 bg-slate-100 hover:bg-slate-200 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-300 rounded-xl font-semibold transition-colors"
            >
              Reject / Cancel
            </button>
            <button
              onClick={handleResetTransactions}
              className="flex-1 py-3 bg-rose-600 hover:bg-rose-700 text-white rounded-xl font-semibold transition-colors"
            >
              Confirm Reset
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
