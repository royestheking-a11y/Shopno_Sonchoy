import {
  browserSupportsWebAuthn,
  platformAuthenticatorIsAvailable,
  startAuthentication,
  startRegistration,
} from '@simplewebauthn/browser';
import api from './api';

// Remembers that this device has fingerprint login on, and for whom. The fingerprint
// itself never leaves the device; this is only the id of the key it unlocks.
const STORAGE_KEY = 'shopno_fingerprint';

interface SavedFingerprint {
  userId: string;
  credentialId: string;
}

export const getSavedFingerprint = (): SavedFingerprint | null => {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
  } catch {
    return null;
  }
};

const save = (value: SavedFingerprint) => localStorage.setItem(STORAGE_KEY, JSON.stringify(value));

export const deviceHasFingerprint = async () =>
  browserSupportsWebAuthn() && await platformAuthenticatorIsAvailable();

export async function turnOnFingerprint(userId: string, password: string) {
  const { data: options } = await api.post('/webauthn/generate-registration-options', { password });
  const response = await startRegistration({ optionsJSON: options });
  const { data } = await api.post('/webauthn/verify-registration', response);
  save({ userId, credentialId: data.credentialId });
}

export async function turnOffFingerprint() {
  const saved = getSavedFingerprint();
  if (saved) await api.delete(`/webauthn/passkeys/${encodeURIComponent(saved.credentialId)}`);
  localStorage.removeItem(STORAGE_KEY);
}

// Returns the same { token, user } as a password login.
export async function loginWithFingerprint() {
  const { data } = await api.get('/webauthn/generate-authentication-options', {
    params: { credentialId: getSavedFingerprint()?.credentialId },
  });
  const response = await startAuthentication({ optionsJSON: data.options });
  try {
    const result = await api.post('/webauthn/verify-authentication', { challengeId: data.challengeId, response });
    save({ userId: result.data.user._id, credentialId: response.id });
    return result.data;
  } catch (err: any) {
    // The server no longer knows this fingerprint, so it has to be set up again.
    if (err.response?.data?.code === 'unknown_credential') localStorage.removeItem(STORAGE_KEY);
    throw err;
  }
}
