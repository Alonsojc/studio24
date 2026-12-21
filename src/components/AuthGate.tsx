'use client';

import { useState, useEffect, useRef } from 'react';
import type { User } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';
import { signIn, signUp, resetPassword } from '@/lib/auth';
import {
  ACTIVE_TEAM_KEY,
  ACTIVE_USER_KEY,
  bindLocalDataToUser,
  clearSensitiveLocalData,
  hasLocalBusinessData,
  preservePendingUserData,
} from '@/lib/store';
import { reportError } from '@/lib/sentry';
import type { UserProfile } from '@/lib/roles';
import ConnectionScreen from '@/components/ConnectionScreen';
import PasswordRecovery from '@/components/PasswordRecovery';
import { StartupContext } from '@/components/StartupContext';

type View = 'login' | 'register' | 'reset' | 'check-email';

const BOOT_TIMEOUT_MS = 8000;
const BOOT_ERROR_MESSAGE = 'No se pudo conectar, intenta recargar.';
const BOOT_SYNC_PREFIX = 'bordados_boot_synced_';
const RECOVERY_KEY = 'studio24_password_recovery_user';

function bootSyncKey(userId: string): string {
  return `${BOOT_SYNC_PREFIX}${userId}`;
}

function hasBootSync(userId: string): boolean {
  if (typeof window === 'undefined') return false;
  return sessionStorage.getItem(bootSyncKey(userId)) === '1';
}

function markBootSynced(userId: string): void {
  if (typeof window === 'undefined') return;
  sessionStorage.setItem(bootSyncKey(userId), '1');
}

function clearBootSync(): void {
  if (typeof window === 'undefined') return;
  Object.keys(sessionStorage)
    .filter((key) => key.startsWith(BOOT_SYNC_PREFIX))
    .forEach((key) => sessionStorage.removeItem(key));
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

export default function AuthGate({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const userRef = useRef<User | null>(null);
  const [view, setView] = useState<View>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [sessionError, setSessionError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [recovering, setRecovering] = useState(false);
  const [verifiedProfile, setVerifiedProfile] = useState<UserProfile | null>(null);
  const [readyUser, setReadyUser] = useState<string | null>(null);
  const recoveryRef = useRef(false);

  const setCurrentUser = (nextUser: User | null) => {
    userRef.current = nextUser;
    setUser(nextUser);
  };

  useEffect(() => {
    let cancelled = false;
    let syncInFlight: { owner: string; verified: Promise<void> } | null = null;
    let syncRun = 0;
    let bootDone = false;
    recoveryRef.current = new URLSearchParams(window.location.hash.slice(1)).get('type') === 'recovery';

    const syncUserSession = async (nextUser: User, kind: string): Promise<void> => {
      if (syncInFlight?.owner === nextUser.id) return syncInFlight.verified;
      const cacheWasCleared = await bindLocalDataToUser(nextUser.id);
      if (cancelled || recoveryRef.current) return;
      if (syncInFlight?.owner === nextUser.id) return syncInFlight.verified;
      const hasLocalData = hasLocalBusinessData();
      const shouldWriteEmptySnapshots = cacheWasCleared || !hasLocalData;
      const canSyncInBackground =
        !cacheWasCleared &&
        hasLocalData &&
        (hasBootSync(nextUser.id) || Boolean(localStorage.getItem(ACTIVE_TEAM_KEY)));
      const run = ++syncRun;
      const current = () =>
        !cancelled && !recoveryRef.current && run === syncRun && localStorage.getItem(ACTIVE_USER_KEY) === nextUser.id;
      let resolveVerification!: () => void;
      const verification = new Promise<void>((resolve) => {
        resolveVerification = resolve;
      });
      let verified = false;
      let showedTimeout = false;
      const runSync = async () => {
        const { pullFromCloud } = await import('@/lib/store-cloud');
        await pullFromCloud({
          replaceEmpty: shouldWriteEmptySnapshots,
          bootstrap: true,
          isCurrent: current,
          onVerified: async (profile) => {
            if (!current()) return;
            verified = true;
            setVerifiedProfile(profile);
            // The timeout only stops waiting. This same session can still finish verification.
            if (showedTimeout) setSessionError((message) => (message === BOOT_ERROR_MESSAGE ? '' : message));
            resolveVerification();
            const { readSyncQueue } = await import('@/lib/sync-queue');
            if (current() && readSyncQueue().length) {
              const { flushPendingSync } = await import('@/lib/sync-flush');
              if (current())
                await flushPendingSync().catch((e) => reportError(e, { kind: 'authBootstrapFlushPendingSync' }));
            }
          },
        });
        if (current() && verified) {
          markBootSynced(nextUser.id);
          setReadyUser(nextUser.id);
        }
      };
      const running = runSync()
        .catch((e) => {
          if (!current()) return;
          reportError(e, { kind });
          if (!canSyncInBackground && !verified) setSessionError(BOOT_ERROR_MESSAGE);
        })
        .finally(() => {
          if (run === syncRun) syncInFlight = null;
        });
      const untilVerified = Promise.race([verification, running]);
      syncInFlight = { owner: nextUser.id, verified: untilVerified };
      if (canSyncInBackground) return Promise.resolve();
      return withTimeout(untilVerified, BOOT_TIMEOUT_MS, BOOT_ERROR_MESSAGE).catch((e) => {
        if (current() && !userRef.current) {
          showedTimeout = true;
          setSessionError(BOOT_ERROR_MESSAGE);
        }
        if (e instanceof Error && e.message === BOOT_ERROR_MESSAGE) reportError(e, { kind });
      });
    };

    const boot = async () => {
      try {
        const {
          data: { session },
        } = await withTimeout(supabase.auth.getSession(), BOOT_TIMEOUT_MS, BOOT_ERROR_MESSAGE);
        if (cancelled) return;
        const nextUser = session?.user ?? null;
        setSessionError('');
        if (nextUser && (recoveryRef.current || sessionStorage.getItem(RECOVERY_KEY) === nextUser.id)) {
          recoveryRef.current = true;
          sessionStorage.setItem(RECOVERY_KEY, nextUser.id);
          setRecovering(true);
        } else if (nextUser) {
          await syncUserSession(nextUser, 'authBootstrapPullFromCloud');
        }
        if (cancelled) return;
        setCurrentUser(nextUser);
        setLoading(false);
        bootDone = true;
      } catch (e) {
        reportError(e, { kind: 'authBootstrapGetUser' });
        if (!cancelled) {
          setCurrentUser(null);
          setSessionError(BOOT_ERROR_MESSAGE);
          setLoading(false);
          bootDone = true;
        }
      }
    };

    void boot();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (_event === 'PASSWORD_RECOVERY' && session?.user) recoveryRef.current = true;
      // Leave the auth lock before calling Supabase APIs.
      setTimeout(() => {
        void (async () => {
          if (cancelled) return;
          const nextUser = session?.user ?? null;
          setSessionError('');
          // Auth events can arrive before boot restores recovery after a reload.
          if (nextUser && (recoveryRef.current || sessionStorage.getItem(RECOVERY_KEY) === nextUser.id)) {
            recoveryRef.current = true;
            syncRun++;
            syncInFlight = null;
            setReadyUser(null);
            setVerifiedProfile(null);
            sessionStorage.setItem(RECOVERY_KEY, nextUser.id);
            setRecovering(true);
            setCurrentUser(nextUser);
            setLoading(false);
            return;
          }
          if (_event === 'INITIAL_SESSION' && !bootDone) return;
          if (!nextUser) {
            syncRun++;
            syncInFlight = null;
            setVerifiedProfile(null);
            setReadyUser(null);
            recoveryRef.current = false;
            setRecovering(false);
            sessionStorage.removeItem(RECOVERY_KEY);
            setCurrentUser(null);
            setLoading(false);
            try {
              await preservePendingUserData();
            } catch (error) {
              reportError(error, { kind: 'pendingRecoveryFailed' });
              setSessionError('No se pudo conservar el respaldo de cambios pendientes.');
            } finally {
              clearSensitiveLocalData();
              clearBootSync();
            }
            return;
          }
          if (cancelled) return;
          const sameUser = userRef.current?.id === nextUser.id;
          if (sameUser) {
            setCurrentUser(nextUser);
            if (_event === 'SIGNED_IN') {
              void syncUserSession(nextUser, 'authStateBackgroundPullFromCloud');
            }
            return;
          }
          setLoading(true);
          await syncUserSession(nextUser, 'authStatePullFromCloud');
          if (cancelled) return;
          setCurrentUser(nextUser);
          setLoading(false);
        })().catch((e) => {
          reportError(e);
          setSessionError(BOOT_ERROR_MESSAGE);
          setLoading(false);
        });
      }, 0);
    });

    return () => {
      cancelled = true;
      subscription.unsubscribe();
    };
  }, []);

  if (loading) return <ConnectionScreen />;

  if (user && recovering)
    return (
      <PasswordRecovery
        onComplete={() => {
          recoveryRef.current = false;
          setLoading(true);
          sessionStorage.removeItem(RECOVERY_KEY);
          window.location.replace(process.env.NODE_ENV === 'production' ? '/studio24/' : '/');
        }}
      />
    );

  if (user && !sessionError)
    return (
      <StartupContext.Provider
        value={{ profile: verifiedProfile?.id === user.id ? verifiedProfile : null, dataReady: readyUser === user.id }}
      >
        {children}
      </StartupContext.Provider>
    );

  const handleLogin = async () => {
    setError('');
    if (!email || !password) {
      setError('Ingresa email y contraseña');
      return;
    }
    setSubmitting(true);
    try {
      await signIn(email, password);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error al iniciar sesión');
    }
    setSubmitting(false);
  };

  const handleRegister = async () => {
    setError('');
    if (!email || !password) {
      setError('Ingresa email y contraseña');
      return;
    }
    if (password.length < 6) {
      setError('La contraseña debe tener al menos 6 caracteres');
      return;
    }
    if (password !== confirmPassword) {
      setError('Las contraseñas no coinciden');
      return;
    }
    setSubmitting(true);
    try {
      await signUp(email, password);
      setView('check-email');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error al registrarse');
    }
    setSubmitting(false);
  };

  const handleReset = async () => {
    setError('');
    if (!email) {
      setError('Ingresa tu email');
      return;
    }
    setSubmitting(true);
    try {
      await resetPassword(email);
      setView('check-email');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error al enviar email');
    }
    setSubmitting(false);
  };

  const inputClass =
    'w-full border border-neutral-200 rounded-xl px-4 py-3 text-sm focus:outline-none focus:border-[#c72a09] focus:ring-1 focus:ring-[#c72a09]/20 transition-colors';

  return (
    <div className="flex items-center justify-center min-h-screen bg-[#0a0a0a] px-4">
      <div className="bg-white rounded-2xl p-8 w-full max-w-sm shadow-2xl">
        {/* Logo */}
        <div className="text-center mb-6">
          <div className="flex items-center justify-center gap-0 mb-4">
            <span className="text-[24px] font-black tracking-[-0.03em] text-[#0a0a0a] lowercase">studio</span>
            <span className="h-[1.5px] bg-[#0a0a0a] mx-2 w-8" />
            <span className="text-[24px] font-black tracking-[-0.03em] text-[#0a0a0a]">24</span>
          </div>
          <p className="text-xs text-neutral-400 mt-1">
            {view === 'login' && 'Inicia sesión para acceder'}
            {view === 'register' && 'Crea tu cuenta'}
            {view === 'reset' && 'Recupera tu contraseña'}
            {view === 'check-email' && 'Revisa tu correo'}
          </p>
        </div>

        {sessionError && (
          <div className="mb-4 rounded-xl border border-red-100 bg-red-50 px-3.5 py-3 text-xs font-semibold text-red-600">
            <p>{sessionError}</p>
            <button
              onClick={() => window.location.reload()}
              className="mt-2 text-[10px] font-bold uppercase tracking-[0.08em] text-red-700 hover:underline"
            >
              Recargar
            </button>
          </div>
        )}

        {view === 'check-email' ? (
          <div className="text-center">
            <div className="w-12 h-12 rounded-full bg-green-100 text-green-600 flex items-center justify-center text-xl mx-auto mb-3">
              ✓
            </div>
            <p className="text-sm text-neutral-600 mb-4">
              Te enviamos un email a <strong>{email}</strong>. Revisa tu bandeja de entrada.
            </p>
            <button
              onClick={() => {
                setView('login');
                setError('');
              }}
              className="text-xs text-[#c72a09] font-bold hover:underline"
            >
              Volver al login
            </button>
          </div>
        ) : (
          <>
            <form
              id="auth-form"
              className="space-y-3"
              onSubmit={async (event) => {
                event.preventDefault();
                if (submitting) return;
                const submit = view === 'login' ? handleLogin : view === 'register' ? handleRegister : handleReset;
                await submit();
              }}
            >
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Email"
                autoComplete="email"
                className={inputClass}
              />
              {view !== 'reset' && (
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Contraseña"
                  autoComplete={view === 'login' ? 'current-password' : 'new-password'}
                  className={inputClass}
                />
              )}
              {view === 'register' && (
                <input
                  type="password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Confirmar contraseña"
                  autoComplete="new-password"
                  className={inputClass}
                />
              )}
            </form>

            {error && (
              <p className="text-xs text-red-500 font-semibold bg-red-50 rounded-xl px-3.5 py-2.5 mt-3">{error}</p>
            )}

            <button
              type="submit"
              form="auth-form"
              disabled={submitting}
              className="w-full bg-[#c72a09] text-white py-3 rounded-xl text-xs font-bold tracking-[0.05em] uppercase hover:bg-[#a82207] transition-colors mt-4 disabled:opacity-50"
            >
              {submitting
                ? 'Cargando...'
                : view === 'login'
                  ? 'Iniciar Sesión'
                  : view === 'register'
                    ? 'Crear Cuenta'
                    : 'Enviar Email'}
            </button>

            <div className="text-center mt-4 space-y-2">
              {view === 'login' && (
                <>
                  <button
                    onClick={() => {
                      setView('register');
                      setError('');
                    }}
                    className="text-xs text-neutral-400 hover:text-[#c72a09] transition-colors block w-full"
                  >
                    ¿No tienes cuenta? <span className="font-bold">Regístrate</span>
                  </button>
                  <button
                    onClick={() => {
                      setView('reset');
                      setError('');
                    }}
                    className="text-xs text-neutral-400 hover:text-neutral-600 transition-colors block w-full"
                  >
                    ¿Olvidaste tu contraseña?
                  </button>
                </>
              )}
              {(view === 'register' || view === 'reset') && (
                <button
                  onClick={() => {
                    setView('login');
                    setError('');
                  }}
                  className="text-xs text-neutral-400 hover:text-[#c72a09] transition-colors"
                >
                  Volver al login
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
