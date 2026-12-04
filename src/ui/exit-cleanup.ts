import {createContext, useCallback, useContext, useEffect, useRef} from 'react';

type Cleanup = () => Promise<void>;
type RegisterCleanup = (cleanup: Cleanup) => () => void;
export const ExitCleanupContext = createContext<RegisterCleanup | undefined>(undefined);

/** Confirmed exit waits for registered processes to finish cancellation and close logs. */
export function useExitCleanups(): {
  register: RegisterCleanup;
  finish: Cleanup;
} {
  const cleanups = useRef(new Set<Cleanup>());
  const register = useCallback<RegisterCleanup>(cleanup => {
    cleanups.current.add(cleanup);
    return () => {
      cleanups.current.delete(cleanup);
    };
  }, []);
  const finish = useCallback(async () => {
    await Promise.allSettled([...cleanups.current].map(cleanup => cleanup()));
  }, []);
  return {
    register,
    finish,
  };
}

export function useExitCleanup(cleanup: Cleanup): void {
  const register = useContext(ExitCleanupContext);
  const latest = useRef(cleanup);
  latest.current = cleanup;
  useEffect(() => register?.(() => latest.current()), [register]);
}
