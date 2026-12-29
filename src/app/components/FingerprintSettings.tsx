import React, { useEffect, useState } from 'react';
import { Fingerprint } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { deviceHasFingerprint, getSavedFingerprint, turnOffFingerprint, turnOnFingerprint } from '../../utils/fingerprint';

export function FingerprintSettings({ userId }: { userId: string }) {
  const { t } = useTranslation();
  const [supported, setSupported] = useState<boolean | null>(null);
  const [isOn, setIsOn] = useState(getSavedFingerprint()?.userId === userId);
  const [askPassword, setAskPassword] = useState(false);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    deviceHasFingerprint().then(setSupported).catch(() => setSupported(false));
  }, []);

  const handleTurnOn = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await turnOnFingerprint(userId, password);
      setIsOn(true);
      setAskPassword(false);
      toast.success(t('fingerprint.turned_on'));
    } catch (err: any) {
      console.error('Failed to turn on fingerprint', err);
      const wrongPassword = err.response?.data?.error === 'Wrong password';
      toast.error(t(wrongPassword ? 'fingerprint.wrong_password' : err.name === 'NotAllowedError' ? 'fingerprint.cancelled' : 'fingerprint.failed'));
    } finally {
      setPassword('');
      setBusy(false);
    }
  };

  const handleTurnOff = async () => {
    setBusy(true);
    try {
      await turnOffFingerprint();
      setIsOn(false);
      toast.success(t('fingerprint.turned_off'));
    } catch (err) {
      console.error('Failed to turn off fingerprint', err);
      toast.error(t('fingerprint.failed'));
    } finally {
      setBusy(false);
    }
  };

  const active = isOn || askPassword;

  return (
    <div className="p-5 rounded-2xl border border-[#E5E7EB] dark:border-slate-700">
      <div className="flex items-center gap-4">
        <div className={`p-3 rounded-xl ${isOn ? 'bg-success/10 text-success' : 'bg-slate-100 dark:bg-slate-900 text-slate-500'}`}>
          <Fingerprint size={24} />
        </div>
        <div className="flex-1">
          <p id="fingerprint-title" className="font-bold text-slate-900 dark:text-white">{t('fingerprint.title')}</p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {t(supported === false ? 'fingerprint.unsupported' : isOn ? 'fingerprint.on_desc' : 'fingerprint.off_desc')}
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={isOn}
          aria-labelledby="fingerprint-title"
          disabled={busy || (!supported && !isOn)}
          onClick={() => (isOn ? handleTurnOff() : setAskPassword(!askPassword))}
          className={`relative w-12 h-7 shrink-0 rounded-full transition-colors disabled:opacity-50 ${active ? 'bg-primary' : 'bg-slate-300 dark:bg-slate-600'}`}
        >
          <span className={`absolute top-1 left-1 w-5 h-5 bg-white rounded-full shadow transition-transform ${active ? 'translate-x-5' : ''}`} />
        </button>
      </div>

      {askPassword && !isOn && (
        <form onSubmit={handleTurnOn} className="mt-5 pt-5 border-t border-[#E5E7EB] dark:border-slate-700 space-y-3">
          <label htmlFor="fingerprint-password" className="block text-sm font-medium text-slate-700 dark:text-slate-300">{t('fingerprint.enter_password')}</label>
          <input
            id="fingerprint-password"
            type="password"
            autoComplete="current-password"
            required
            autoFocus
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="w-full px-4 py-2.5 bg-slate-50 dark:bg-slate-900/50 border border-[#E5E7EB] dark:border-slate-700 rounded-xl text-sm outline-none focus:border-primary dark:text-white"
          />
          <button type="submit" disabled={busy} className="w-full flex items-center justify-center gap-2 bg-primary hover:bg-primary-dark text-white px-6 py-2.5 rounded-xl font-medium transition-colors disabled:opacity-50">
            <Fingerprint size={18} /> {t(busy ? 'fingerprint.waiting' : 'fingerprint.continue')}
          </button>
        </form>
      )}
    </div>
  );
}
