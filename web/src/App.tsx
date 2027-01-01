import { useCallback, useEffect, useState } from 'react';
import { api } from './api';
import { SetupScreen } from './components/SetupScreen';
import { AppProvider, type AuthInfo } from './app/context';
import { Shell } from './app/Shell';

export default function App() {
  const [auth, setAuth] = useState<AuthInfo | null>(null);

  const check = useCallback(() => {
    api
      .authStatus()
      .then(setAuth)
      .catch(() => setAuth({ initialized: true, unlocked: false, authenticated: false }));
  }, []);

  useEffect(check, [check]);

  if (auth === null) {
    return <div className="flex h-screen w-screen items-center justify-center bg-app text-xs text-fg-subtle">正在检查系统状态…</div>;
  }

  if (!auth.initialized || !auth.unlocked || !auth.authenticated) {
    return (
      <SetupScreen
        mode={!auth.initialized ? 'setup' : 'unlock'}
        version={auth.version}
        initialRemoteUrl={auth.remoteUrl}
        onComplete={check}
      />
    );
  }

  return (
    <AppProvider auth={auth} onLocked={check}>
      <Shell />
    </AppProvider>
  );
}
