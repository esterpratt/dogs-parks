import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { Dog } from '../../types/dog';
import { DogImage } from '../../types/dog-image';
import {
  deleteDogImage,
  uploadDogImage,
  setDogPrimaryImage,
} from '../../services/dogs';
import { DogGallery } from './DogGallery';
import { queryClient } from '../../services/react-query';
import { Section } from '../section/Section';
import { Button } from '../Button';
import styles from './DogGalleryContainer.module.scss';
import { CameraModal } from '../camera/CameraModal';
import { MAX_DOG_IMAGES } from '../../utils/consts';
import { useUploadImage } from '../../hooks/api/useUploadImage';

interface DogGalleryContainerProps {
  dog: Dog;
  isSignedInUser: boolean;
  dogImages: DogImage[];
  isLoading: boolean;
}

const DogGalleryContainer = (props: DogGalleryContainerProps) => {
  const { dog, isSignedInUser, dogImages, isLoading } = props;
  const [isAddImageModalOpen, setIsAddImageModalOpen] = useState(false);
  const { t } = useTranslation();

  // The main photo counts toward the six-photo limit but belongs in the header.
  const galleryImages = dogImages.filter((image) => !image.isPrimary);
  const canAddImage = isSignedInUser && dogImages.length < MAX_DOG_IMAGES;

  const { mutate, isPending } = useUploadImage({
    mutationFn: (img: string | File) => uploadDogImage(img, dog.id),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['dogImage', dog.id] }),
        queryClient.invalidateQueries({ queryKey: ['dogImages', dog.id] }),
      ]);
    },
  });

  const { mutate: removeImage } = useMutation({
    mutationFn: (imageId: string) => deleteDogImage(imageId),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['dogImage', dog.id] }),
        queryClient.invalidateQueries({ queryKey: ['dogImages', dog.id] }),
      ]);
    },
  });

  const { mutate: setPrimaryImage } = useMutation({
    mutationFn: (imageId: string) => setDogPrimaryImage(imageId),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['dogImage', dog.id] }),
        queryClient.invalidateQueries({ queryKey: ['dogImages', dog.id] }),
      ]);
    },
  });

  const onUploadImg = async (img: string | File) => {
    setIsAddImageModalOpen(false);
    mutate(img);
  };

  const openCameraModal = () => {
    setIsAddImageModalOpen(true);
  };

  // The named header control stays reachable when the carousel's add slide
  // scrolls out of view, including for keyboard and screen-reader users.
  const onClickAddPhoto = () => {
    openCameraModal();
  };

  if ((!isSignedInUser && !galleryImages.length) || isLoading) {
    return null;
  }

  return (
    <>
      <Section
        contentClassName={styles.contentContainer}
        title={t('components.gallery.title')}
        actions={
          canAddImage ? (
            <Button
              aria-label={t('components.carousel.addPhoto')}
              variant="simple"
              color={styles.white}
              className={styles.button}
              onClick={onClickAddPhoto}
            >
              <Plus size={24} />
            </Button>
          ) : undefined
        }
        contentCmp={
          <DogGallery
            isLoading={isPending}
            images={galleryImages}
            canAddImage={canAddImage}
            isSignedInUser={isSignedInUser}
            openCameraModal={openCameraModal}
            removeImage={isSignedInUser ? removeImage : null}
            setPrimaryImage={isSignedInUser ? setPrimaryImage : null}
          />
        }
      />
      <CameraModal
        open={isAddImageModalOpen}
        setOpen={setIsAddImageModalOpen}
        onUploadImg={onUploadImg}
      />
    </>
  );
};

export { DogGalleryContainer };
