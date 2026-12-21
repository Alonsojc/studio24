import { act, useContext } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AuthGate from '@/components/AuthGate';
import { StartupContext } from '@/components/StartupContext';

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  onAuthStateChange: vi.fn(),
  pullFromCloud: vi.fn(),
  flushPendingSync: vi.fn(),
  bindLocalDataToUser: vi.fn(),
  hasLocalBusinessData: vi.fn(),
  reportError: vi.fn(),
  preservePendingUserData: vi.fn(),
  clearSensitiveLocalData: vi.fn(),
}));

vi.mock('@/lib/supabase', () => ({
  supabase: { auth: { getSession: mocks.getSession, onAuthStateChange: mocks.onAuthStateChange } },
}));
vi.mock('@/lib/store-cloud', () => ({ pullFromCloud: mocks.pullFromCloud }));
vi.mock('@/lib/sync-flush', () => ({ flushPendingSync: mocks.flushPendingSync }));
vi.mock('@/lib/sync-queue', () => ({ readSyncQueue: () => [] }));
vi.mock('@/lib/store', () => ({
  bindLocalDataToUser: mocks.bindLocalDataToUser,
  hasLocalBusinessData: mocks.hasLocalBusinessData,
  clearSensitiveLocalData: mocks.clearSensitiveLocalData,
  preservePendingUserData: mocks.preservePendingUserData,
  ACTIVE_TEAM_KEY: 'bordados_active_team_id',
  ACTIVE_USER_KEY: 'bordados_active_user_id',
}));
vi.mock('@/lib/sentry', () => ({ reportError: mocks.reportError }));
vi.mock('@/lib/auth', () => ({ signIn: vi.fn(), signUp: vi.fn(), resetPassword: vi.fn() }));

describe('AuthGate background sync', () => {
  let container: HTMLDivElement;
  let root: Root;
  let authCallback: (event: string, session: unknown) => void;

  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
    localStorage.clear();
    vi.useFakeTimers();
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    mocks.getSession.mockResolvedValue({ data: { session: { user: { id: 'user-1' } } } });
    mocks.onAuthStateChange.mockImplementation((callback) => {
      authCallback = callback;
      return { data: { subscription: { unsubscribe: vi.fn() } } };
    });
    mocks.bindLocalDataToUser.mockImplementation((owner: string) => {
      localStorage.setItem('bordados_active_user_id', owner);
      return false;
    });
    mocks.hasLocalBusinessData.mockReturnValue(true);
    mocks.flushPendingSync.mockResolvedValue(0);
    sessionStorage.setItem('bordados_boot_synced_user-1', '1');
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.useRealTimers();
  });

  it('keeps one background pull in flight without reporting a connection timeout', async () => {
    let completePull!: () => void;
    mocks.pullFromCloud.mockImplementation(() => new Promise<void>((resolve) => (completePull = resolve)));

    await act(async () =>
      root.render(
        <AuthGate>
          <div>Aplicacion</div>
        </AuthGate>,
      ),
    );
    expect(container.textContent).toContain('Aplicacion');
    expect(mocks.pullFromCloud).toHaveBeenCalledTimes(1);

    await act(async () => {
      authCallback('SIGNED_IN', { user: { id: 'user-1' } });
      await vi.advanceTimersByTimeAsync(9_000);
    });
    expect(mocks.pullFromCloud).toHaveBeenCalledTimes(1);
    expect(mocks.reportError).not.toHaveBeenCalled();

    await act(async () => completePull());
    expect(sessionStorage.getItem('bordados_boot_synced_user-1')).toBe('1');
  });

  it('reports an actual background pull failure', async () => {
    mocks.pullFromCloud.mockRejectedValue(new Error('Supabase no disponible'));
    await act(async () =>
      root.render(
        <AuthGate>
          <div>Aplicacion</div>
        </AuthGate>,
      ),
    );
    expect(mocks.reportError).toHaveBeenCalledWith(expect.objectContaining({ message: 'Supabase no disponible' }), {
      kind: 'authBootstrapPullFromCloud',
    });
    expect(container.textContent).toContain('Aplicacion');
  });
  it('uses an existing team cache in a new tab without awaiting the cloud download', async () => {
    sessionStorage.clear();
    localStorage.setItem('bordados_active_team_id', 'team');
    mocks.pullFromCloud.mockImplementation(() => new Promise(() => {}));
    await act(async () =>
      root.render(
        <AuthGate>
          <div>Aplicacion</div>
        </AuthGate>,
      ),
    );
    expect(container.textContent).toContain('Aplicacion');
    expect(mocks.pullFromCloud).toHaveBeenCalledWith(expect.objectContaining({ replaceEmpty: false, bootstrap: true }));
  });
  it('shows login on a new signed-out device without pulling business data', async () => {
    sessionStorage.clear();
    mocks.getSession.mockResolvedValue({ data: { session: null } });
    await act(async () =>
      root.render(
        <AuthGate>
          <div>Aplicacion</div>
        </AuthGate>,
      ),
    );
    expect(container.querySelector('input[type="email"]')).not.toBeNull();
    expect(container.textContent).not.toContain('Aplicacion');
    expect(mocks.bindLocalDataToUser).not.toHaveBeenCalled();
    expect(mocks.pullFromCloud).not.toHaveBeenCalled();
  });
  it('keeps recovery outside business startup and resumes it on refresh', async () => {
    sessionStorage.setItem('studio24_password_recovery_user', 'user-1');
    await act(async () =>
      root.render(
        <AuthGate>
          <div>Aplicacion</div>
        </AuthGate>,
      ),
    );
    expect(container.textContent).toContain('Nueva contrasena');
    expect(container.textContent).not.toContain('Aplicacion');
    expect(mocks.pullFromCloud).not.toHaveBeenCalled();
  });
  it.each(['SIGNED_IN', 'TOKEN_REFRESHED', 'INITIAL_SESSION'])(
    'resumes saved recovery when %s arrives before getSession',
    async (event) => {
      sessionStorage.setItem('studio24_password_recovery_user', 'user-1');
      let completeSession!: (value: { data: { session: { user: { id: string } } } }) => void;
      mocks.getSession.mockImplementation(() => new Promise((resolve) => (completeSession = resolve)));
      mocks.pullFromCloud.mockResolvedValue(0);
      await act(async () =>
        root.render(
          <AuthGate>
            <div>Aplicacion</div>
          </AuthGate>,
        ),
      );
      await act(async () => {
        authCallback(event, { user: { id: 'user-1' } });
        await vi.advanceTimersByTimeAsync(1);
      });
      expect(container.textContent).toContain('Nueva contrasena');
      expect(container.textContent).not.toContain('Aplicacion');
      expect(mocks.bindLocalDataToUser).not.toHaveBeenCalled();
      expect(mocks.flushPendingSync).not.toHaveBeenCalled();
      expect(mocks.pullFromCloud).not.toHaveBeenCalled();

      await act(async () => completeSession({ data: { session: { user: { id: 'user-1' } } } }));
      expect(container.textContent).toContain('Nueva contrasena');
      expect(mocks.pullFromCloud).not.toHaveBeenCalled();
    },
  );
  it('does not apply a saved recovery marker to another signed-in user', async () => {
    sessionStorage.setItem('studio24_password_recovery_user', 'another-user');
    mocks.pullFromCloud.mockResolvedValue(0);
    await act(async () =>
      root.render(
        <AuthGate>
          <div>Aplicacion</div>
        </AuthGate>,
      ),
    );
    await act(async () => {
      authCallback('SIGNED_IN', { user: { id: 'user-1' } });
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(container.textContent).toContain('Aplicacion');
    expect(container.textContent).not.toContain('Nueva contrasena');
    expect(mocks.pullFromCloud).toHaveBeenCalled();
  });
  it('handles recovery events even for the already signed-in user', async () => {
    mocks.pullFromCloud.mockResolvedValue(0);
    await act(async () =>
      root.render(
        <AuthGate>
          <div>Aplicacion</div>
        </AuthGate>,
      ),
    );
    await act(async () => {
      authCallback('PASSWORD_RECOVERY', { user: { id: 'user-1' } });
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(container.textContent).toContain('Nueva contrasena');
    expect(container.textContent).not.toContain('Aplicacion');
    expect(sessionStorage.getItem('studio24_password_recovery_user')).toBe('user-1');
  });
  it('waits for the first cloud pull before mounting startup effects on a new device', async () => {
    sessionStorage.clear();
    mocks.hasLocalBusinessData.mockReturnValue(false);
    let completePull!: () => void;
    mocks.pullFromCloud.mockImplementation(() => new Promise<void>((resolve) => (completePull = resolve)));
    await act(async () =>
      root.render(
        <AuthGate>
          <div>Aplicacion</div>
        </AuthGate>,
      ),
    );
    expect(container.querySelector('[role="status"]')).not.toBeNull();
    expect(container.textContent).not.toContain('Aplicacion');
    expect(mocks.pullFromCloud).toHaveBeenCalledWith(expect.objectContaining({ replaceEmpty: true, bootstrap: true }));
    await act(async () => completePull());
    expect(container.textContent).toContain('Aplicacion');
  });
  it('recovers after a slow first verification without reloading or starting a second pull', async () => {
    sessionStorage.clear();
    mocks.hasLocalBusinessData.mockReturnValue(false);
    const profileReady = Promise.withResolvers<void>();
    const pullDone = Promise.withResolvers<void>();
    mocks.pullFromCloud.mockImplementation(async ({ onVerified }) => {
      await profileReady.promise;
      await onVerified({ id: 'user-1', role: 'contador' });
      await pullDone.promise;
    });
    await act(async () => root.render(<AuthGate>Aplicacion</AuthGate>));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(8_001);
    });
    expect(container.textContent).toContain('No se pudo conectar');
    expect(container.textContent).not.toContain('Aplicacion');
    expect(mocks.reportError).toHaveBeenCalledTimes(1);

    await act(async () => profileReady.resolve());
    expect(container.textContent).not.toContain('No se pudo conectar');
    expect(container.textContent).toContain('Aplicacion');
    expect(sessionStorage.getItem('bordados_boot_synced_user-1')).toBeNull();
    await act(async () => pullDone.resolve());
    expect(sessionStorage.getItem('bordados_boot_synced_user-1')).toBe('1');
    expect(mocks.pullFromCloud).toHaveBeenCalledTimes(1);
  });
  it('ignores late verification if the user signed out after the timeout', async () => {
    sessionStorage.clear();
    mocks.hasLocalBusinessData.mockReturnValue(false);
    const profileReady = Promise.withResolvers<void>();
    mocks.pullFromCloud.mockImplementation(async ({ onVerified }) => {
      await profileReady.promise;
      await onVerified({ id: 'user-1', role: 'admin' });
    });
    await act(async () => root.render(<AuthGate>Aplicacion</AuthGate>));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(8_001);
    });
    expect(container.textContent).toContain('No se pudo conectar');
    await act(async () => {
      authCallback('SIGNED_OUT', null);
      await vi.advanceTimersByTimeAsync(1);
    });
    await act(async () => profileReady.resolve());
    expect(container.querySelector('input[type="email"]')).not.toBeNull();
    expect(container.textContent).not.toContain('Aplicacion');
    expect(sessionStorage.getItem('bordados_boot_synced_user-1')).toBeNull();
    expect(mocks.flushPendingSync).not.toHaveBeenCalled();
  });
  it('opens the dashboard after verification but blocks startup writers until the pull finishes', async () => {
    sessionStorage.clear();
    mocks.hasLocalBusinessData.mockReturnValue(false);
    let finish!: () => void;
    mocks.pullFromCloud.mockImplementation(async ({ onVerified }) => {
      await onVerified({ id: 'user-1', email: 'test@example.invalid', role: 'admin', nombre: 'Prueba' });
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
    });
    function Dashboard() {
      const { profile, dataReady } = useContext(StartupContext);
      return (
        <>
          {profile?.role === 'admin' && 'Dashboard verificado'}
          {dataReady && ' Escrituras de inicio habilitadas'}
        </>
      );
    }
    await act(async () =>
      root.render(
        <AuthGate>
          <Dashboard />
        </AuthGate>,
      ),
    );
    expect(container.textContent).toContain('Dashboard verificado');
    expect(container.textContent).not.toContain('Escrituras');
    await act(async () => finish());
    expect(container.textContent).toContain('Escrituras de inicio habilitadas');
  });
  it('preserves pending data before clearing a lost session', async () => {
    mocks.pullFromCloud.mockResolvedValue(0);
    await act(async () =>
      root.render(
        <AuthGate>
          <div>Aplicacion</div>
        </AuthGate>,
      ),
    );
    await act(async () => {
      authCallback('SIGNED_OUT', null);
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(mocks.preservePendingUserData).toHaveBeenCalledOnce();
    expect(mocks.preservePendingUserData.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.clearSensitiveLocalData.mock.invocationCallOrder[0],
    );
    expect(container.textContent).not.toContain('Aplicacion');
  });
  it('hides the signed-out application and cleans data even if recovery fails', async () => {
    mocks.pullFromCloud.mockResolvedValue(0);
    mocks.preservePendingUserData.mockRejectedValueOnce(new Error('Storage full'));
    await act(async () =>
      root.render(
        <AuthGate>
          <div>Aplicacion</div>
        </AuthGate>,
      ),
    );
    await act(async () => {
      authCallback('SIGNED_OUT', null);
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(container.textContent).not.toContain('Aplicacion');
    expect(mocks.clearSensitiveLocalData).toHaveBeenCalledOnce();
    expect(mocks.reportError).toHaveBeenCalledWith(expect.any(Error), { kind: 'pendingRecoveryFailed' });
  });
});
