import { useLayoutEffect } from 'react';
import { useModeContext } from '../context/ModeContext';

const useThemeMode = () => {
  const mode = useModeContext((state) => state.mode);

  // Apply the resolved appearance before the browser paints the layout.
  useLayoutEffect(() => {
    document.body.classList.toggle('dark', mode === 'dark');
    document.body.style.colorScheme = mode;
  }, [mode]);
};

export { useThemeMode };
