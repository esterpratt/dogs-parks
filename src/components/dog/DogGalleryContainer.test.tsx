import { cleanup, render, screen } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import { queryClient } from '../../services/react-query';
import { DogImage } from '../../types/dog-image';
import { DogGalleryContainer } from './DogGalleryContainer';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('../../services/dogs', () => ({
  deleteDogImage: vi.fn(),
  uploadDogImage: vi.fn(),
  setDogPrimaryImage: vi.fn(),
}));
vi.mock('../../context/NotificationContext', () => ({
  useNotification: () => ({ notify: vi.fn() }),
}));
vi.mock('../camera/CameraModal', () => ({
  CameraModal: () => null,
}));
vi.mock('../Carousel', () => ({
  Carousel: (props: { images: string[]; addImage?: (() => void) | null }) => {
    const { images, addImage } = props;
    return (
      <>
        {images.map((image) => (
          <img key={image} src={image} alt={image} />
        ))}
        {addImage ? (
          <button onClick={addImage}>Carousel add photo</button>
        ) : null}
      </>
    );
  },
}));

const dog = { id: 'dog', name: 'Rex', owner: 'owner' };
const photo = (id: string, isPrimary = false): DogImage => ({
  id,
  isPrimary,
  canDelete: true,
  url: id,
  storagePath: id,
});

afterEach(() => {
  cleanup();
  queryClient.clear();
});

// Both storage backends supply the same DogImage records.
it('shows only secondary photos and swaps the gallery when the main photo changes', () => {
  const renderGallery = (images: DogImage[]) => (
    <QueryClientProvider client={queryClient}>
      <DogGalleryContainer
        dog={dog}
        dogImages={images}
        isSignedInUser
        isLoading={false}
      />
    </QueryClientProvider>
  );
  const { rerender } = render(
    renderGallery([photo('first', true), photo('second')]),
  );
  expect(screen.queryByAltText('first')).toBeNull();
  expect(screen.getByAltText('second')).toBeTruthy();

  rerender(renderGallery([photo('first'), photo('second', true)]));
  expect(screen.getByAltText('first')).toBeTruthy();
  expect(screen.queryByAltText('second')).toBeNull();
});

it('counts the hidden main photo toward the limit on both add controls', () => {
  const images = [
    photo('main', true),
    ...Array.from({ length: 5 }, (_, index) => photo(`secondary-${index}`)),
  ];
  render(
    <QueryClientProvider client={queryClient}>
      <DogGalleryContainer
        dog={dog}
        dogImages={images}
        isSignedInUser
        isLoading={false}
      />
    </QueryClientProvider>,
  );
  expect(screen.getAllByRole('img')).toHaveLength(5);
  expect(
    screen.queryByRole('button', { name: 'components.carousel.addPhoto' }),
  ).toBeNull();
  expect(
    screen.queryByRole('button', { name: 'Carousel add photo' }),
  ).toBeNull();
});

it('keeps an empty owner gallery available for uploads and hides it for visitors', () => {
  const renderGallery = (isSignedInUser: boolean) => (
    <QueryClientProvider client={queryClient}>
      <DogGalleryContainer
        dog={dog}
        dogImages={[photo('main', true)]}
        isSignedInUser={isSignedInUser}
        isLoading={false}
      />
    </QueryClientProvider>
  );
  const { rerender } = render(renderGallery(true));
  expect(
    screen.getByRole('button', { name: 'components.carousel.addPhoto' }),
  ).toBeTruthy();
  expect(
    screen.getByRole('button', { name: 'Carousel add photo' }),
  ).toBeTruthy();
  expect(screen.queryByAltText('main')).toBeNull();
  rerender(renderGallery(false));
  expect(screen.queryByText('components.gallery.title')).toBeNull();
});
