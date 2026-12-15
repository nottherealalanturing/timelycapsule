'use client';

import type { OwnerKeys } from '@tc/crypto/v2';
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';

interface KeysContextValue {
  /** In memory only, lost on refresh by design. Never written anywhere as it is. */
  keys: OwnerKeys | null;
  setKeys: (keys: OwnerKeys) => void;
  clearKeys: () => void;
}

const KeysContext = createContext<KeysContextValue | null>(null);

export function KeysProvider({ children }: { children: ReactNode }) {
  const [keys, setState] = useState<OwnerKeys | null>(null);
  const setKeys = useCallback((next: OwnerKeys) => setState(next), []);
  const clearKeys = useCallback(() => setState(null), []);
  const value = useMemo(() => ({ keys, setKeys, clearKeys }), [keys, setKeys, clearKeys]);
  return <KeysContext.Provider value={value}>{children}</KeysContext.Provider>;
}

export function useKeys(): KeysContextValue {
  const ctx = useContext(KeysContext);
  if (!ctx) throw new Error('useKeys must be used within a KeysProvider');
  return ctx;
}
