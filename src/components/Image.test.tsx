import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { Image } from './Image';

afterEach(cleanup);

it('recovers from a failed image when a new photo URL arrives', () => {
  const { rerender } = render(<Image src="expired.jpg" alt="Dog" />);
  fireEvent.error(screen.getByRole('img', { name: 'Dog' }));
  expect(screen.queryByRole('img', { name: 'Dog' })).toBeNull();

  rerender(<Image src="fresh.jpg" alt="Dog" />);

  expect(screen.getByRole('img', { name: 'Dog' }).getAttribute('src')).toBe(
    'fresh.jpg'
  );
});
