import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import * as api from '../services/api';

// Where each database role goes after login
// eslint-disable-next-line react-refresh/only-export-components
export const ROLE_HOME = {
  admin: '/admin/dashboard',
  caregiver: '/caregiver/dashboard',
  patient: '/patient/dashboard',
};

const AuthContext = createContext(null);

function readToken() {
  try {
    return localStorage.getItem('token');
  } catch {
    return null;
  }
}

function writeToken(token) {
  try {
    localStorage.setItem('token', token);
  } catch {
    // Ignore storage quota / private mode failures
  }
}

function clearToken() {
  try {
    localStorage.removeItem('token');
  } catch {
    // Ignore storage failures
  }
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(() => Boolean(readToken()));
  const [authNotice, setAuthNotice] = useState('');

  // On page refresh, reload the user from the database using the saved token
  useEffect(() => {
    if (!readToken()) return undefined;
    let active = true;

    api.getMe()
      .then((me) => {
        if (!active) return;
        setUser(me);
        setAuthNotice('');
      })
      .catch((err) => {
        if (!active) return;
        if (err?.status === 401 || err?.status === 403) {
          clearToken();
          setUser(null);
          setAuthNotice(err.message || 'Session expired. Please log in again.');
        } else {
          setUser(null);
          setAuthNotice(err?.message || 'Unable to verify your session.');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const onUnauthorized = () => {
      clearToken();
      setUser(null);
      setLoading(false);
      setAuthNotice('Session expired. Please log in again.');
    };
    window.addEventListener('safemotion:unauthorized', onUnauthorized);
    return () => window.removeEventListener('safemotion:unauthorized', onUnauthorized);
  }, []);

  const login = useCallback(async (email, password) => {
    const { token, user: signedIn } = await api.login(email, password);
    if (!ROLE_HOME[signedIn?.role]) {
      throw new Error(`Unknown role in database: "${signedIn?.role}"`);
    }
    writeToken(token);
    setUser(signedIn);
    setAuthNotice('');
    setLoading(false);
    return signedIn;
  }, []);

  const logout = useCallback(() => {
    clearToken();
    setUser(null);
    setAuthNotice('');
  }, []);

  const updateUser = useCallback((patch) => {
    setUser((current) => (current ? { ...current, ...patch } : current));
  }, []);

  const clearAuthNotice = useCallback(() => setAuthNotice(''), []);

  return (
    <AuthContext.Provider
      value={{ user, loading, authNotice, clearAuthNotice, login, logout, updateUser }}
    >
      {children}
    </AuthContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export const useAuth = () => useContext(AuthContext);