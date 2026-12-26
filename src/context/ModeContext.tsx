import { createStore, StoreApi, useStore } from 'zustand';
import { createContext, ReactNode, useContext, useEffect, useState } from 'react';
import { ModePreference } from '../types/theme';

type Mode = 'light' | 'dark';

interface ModeStoreProps {
  mode: Mode;
  preference: ModePreference;
  setPreference: (preference: ModePreference) => void;
}

const ModeContext = createContext<StoreApi<ModeStoreProps> | undefined>(
  undefined
);

interface ModeProviderProps {
  children: ReactNode;
}

const getInitialPreference = (): ModePreference => {
  try {
    const stored = localStorage.getItem('theme');
    // Preserve explicit choices saved by earlier versions.
    if (stored === 'light' || stored === 'dark') {
      return stored;
    }
  } catch {
    // Storage may be unavailable in private browsing.
  }

  return 'system';
};

const ModeProvider = (props: ModeProviderProps) => {
  const { children } = props;
  const [deviceTheme] = useState(() =>
    window.matchMedia('(prefers-color-scheme: dark)')
  );
  const resolveMode = (preference: ModePreference): Mode => {
    if (preference === 'system') {
      return deviceTheme.matches ? 'dark' : 'light';
    }

    return preference;
  };

  const [store] = useState(() => {
    const preference = getInitialPreference();

    return createStore<ModeStoreProps>((set) => ({
      preference,
      mode: resolveMode(preference),
      setPreference: (nextPreference) => {
        set({ preference: nextPreference, mode: resolveMode(nextPreference) });
        try {
          localStorage.setItem('theme', nextPreference);
        } catch {
          // The selection still applies for the current session.
        }
      },
    }));
  });

  useEffect(() => {
    // Follow device appearance changes while automatic mode is selected.
    const updateDeviceTheme = () => {
      if (store.getState().preference === 'system') {
        store.setState({ mode: deviceTheme.matches ? 'dark' : 'light' });
      }
    };

    deviceTheme.addEventListener('change', updateDeviceTheme);
    updateDeviceTheme();
    return () => deviceTheme.removeEventListener('change', updateDeviceTheme);
  }, [deviceTheme, store]);

  return <ModeContext.Provider value={store}>{children}</ModeContext.Provider>;
};

const useModeContext = <T,>(selector: (state: ModeStoreProps) => T) => {
  const context = useContext(ModeContext);

  if (!context) {
    throw new Error('mode context was used outside of its provider');
  }

  return useStore(context, selector);
};

// eslint-disable-next-line react-refresh/only-export-components
export { ModeProvider, useModeContext };
