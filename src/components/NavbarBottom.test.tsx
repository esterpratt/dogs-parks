import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { ModeProvider } from '../context/ModeContext';
import { NavbarBottom } from './NavbarBottom';

vi.mock('../context/UserContext', async () => {
  const { createContext } = await import('react');
  return { UserContext: createContext({ userId: null }) };
});

vi.mock('../hooks/api/useUnseenNotificationsCount', () => ({
  useUnseenNotificationsCount: () => 0,
}));
vi.mock('./NavbarLogoutButton', () => ({ NavbarLogoutButton: () => null }));
vi.mock('./LanguageSwitcher', () => ({ LanguageSwitcher: () => null }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

afterEach(() => {
  cleanup();
  localStorage.clear();
});

it('lets a guest select an appearance from the bottom navigation menu', () => {
  render(
    <MemoryRouter>
      <ModeProvider>
        <NavbarBottom />
      </ModeProvider>
    </MemoryRouter>
  );

  const moreButton = document.querySelector('[data-test="navbar-more"]')!;
  fireEvent.click(moreButton);
  const getOption = (name: string) =>
    screen.getByRole('button', { name: `settings.theme.${name}` });

  expect(getOption('system').getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByText('nav.bottom.login')).toBeTruthy();

  fireEvent.click(getOption('dark'));
  expect(getOption('dark').getAttribute('aria-pressed')).toBe('true');
  expect(getOption('system').getAttribute('aria-pressed')).toBe('false');
  expect(localStorage.getItem('theme')).toBe('dark');
});
