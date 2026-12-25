import { useContext, useState } from 'react';
import {
  Outlet,
  useLocation,
  useMatch,
  useNavigate,
  useParams,
} from 'react-router-dom';
import { Cake, Mars, MoveLeft, Pencil, Tag, Venus } from 'lucide-react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Trans, useTranslation } from 'react-i18next';
import classnames from 'classnames';
import { GENDER } from '../types/dog';
import {
  DOG_IMAGE_QUERY_REFRESH_MS,
  fetchAllDogImages,
  deleteDogImage,
  fetchDogPage,
} from '../services/dogs';
import { getLocalizedDogAgeText } from '../utils/dogAge';
import { capitalizeText } from '../utils/text';
import { useDelayedLoading } from '../hooks/useDelayedLoading';
import DogIcon from '../assets/dog.svg?react';
import { DogDetails } from '../components/dog/DogDetails';
import { DogGalleryContainer } from '../components/dog/DogGalleryContainer';
import { Loader } from '../components/Loader';
import { UnavailableNotificationTarget } from '../components/notifications/UnavailableNotificationTarget';
import { EnlargeImageModal } from '../components/EnlargeImageModal';
import { DeletePhotoConfirmation } from '../components/DeletePhotoConfirmation';
import { queryClient } from '../services/react-query';
import { Button } from '../components/Button';
import { DogPreferences } from '../components/dog/DogPreferences';
import { TabsList } from '../components/tabs/TabsList';
import { Header } from '../components/Header';
import { HeaderImage } from '../components/HeaderImage';
import { PrevLinks } from '../components/PrevLinks';
import { EditDogModal } from '../components/dog/EditDogModal';
import { UserContext } from '../context/UserContext';

import styles from './UserDog.module.scss';

const UserDog = () => {
  const { dogId } = useParams();
  const ownershipRoute = useMatch('/dogs/:dogId/ownership/*');
  const requestRoute = useMatch('/dogs/:dogId/ownership/request');
  const navigate = useNavigate();
  const location = useLocation();
  const { userId } = useContext(UserContext);
  const [isEditDogsModalOpen, setIsEditDogsModalOpen] = useState(false);
  const [imageToEnlarge, setImageToEnlarge] = useState<string>('');
  const [isEnlargedImageModalOpen, setIsEnlargeImageModalOpen] =
    useState(false);
  const [imageIdToDelete, setImageIdToDelete] = useState<string | null>(null);
  const { t } = useTranslation();

  const { data: dogPage, isLoading: isLoadingDog } = useQuery({
    // Permissions belong to this viewer, never a previous account.
    queryKey: ['dogPage', dogId, userId],
    queryFn: () => fetchDogPage(dogId!),
    throwOnError: true,
  });
  const dog = dogPage?.dog;
  const userName = dogPage?.profile_user.name ?? '';

  // Derive the header and gallery from the same records so a primary change
  // cannot temporarily show the same photo in both places.
  const { data: dogImages, isLoading: isLoadingImages } = useQuery({
    queryKey: ['dogImages', dogId],
    queryFn: async () => fetchAllDogImages(dogId!),
    refetchInterval: DOG_IMAGE_QUERY_REFRESH_MS,
    staleTime: DOG_IMAGE_QUERY_REFRESH_MS,
    enabled: !!dogId,
  });
  const primaryImage = dogImages?.find((image) => image.isPrimary);

  const { mutate: removePrimaryImage } = useMutation({
    mutationFn: deleteDogImage,
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['dogImage', dogId] }),
        queryClient.invalidateQueries({ queryKey: ['dogImages', dogId] }),
      ]);
    },
  });

  const { showLoader } = useDelayedLoading({
    isLoading: isLoadingDog,
    minDuration: 750,
  });

  const onCloseDogsModal = () => {
    setIsEditDogsModalOpen(false);
  };

  const onEditDog = (scrollToInput?: boolean) => {
    setIsEditDogsModalOpen(true);
    if (scrollToInput) {
      sessionStorage.setItem('scroll-to-element', 'true');
    }
  };

  const onClickImage = (img: string) => {
    setImageToEnlarge(img);
    setIsEnlargeImageModalOpen(true);
  };

  if (showLoader) {
    return <Loader style={{ paddingTop: '64px' }} />;
  }

  if (!dogPage || !dog) {
    // A saved dog link may remain after deletion or access removal.
    return <UnavailableNotificationTarget />;
  }

  // The server derives ownership for direct URLs and refreshes; router state
  // is presentation context only and is never an authorization input.
  const isSignedInUser = dogPage.viewer.is_owner;
  // A new request is composed over Details; pending requests belong to Ownership.
  const showOwnership =
    !!ownershipRoute &&
    (!requestRoute ||
      location.state?.ownershipBackground === true ||
      !!dogPage.capabilities.pending_action);
  const canEdit = dogPage.viewer.can_edit;
  const ownershipCapabilities = dogPage.capabilities;

  const ageText = getLocalizedDogAgeText({
    birthday: dog.birthday,
    gender: dog.gender,
    t,
  });

  return (
    <>
      <div className={styles.container}>
        <Header
          prevLinksCmp={
            <PrevLinks
              links={{
                to: `/profile/${isSignedInUser ? userId : dogPage.profile_user.id}/dogs`,
                icon: <MoveLeft size={16} />,
                text: isSignedInUser ? (
                  t('userDogs.titleMyPack')
                ) : (
                  <Trans
                    i18nKey="userDogs.titleUsersPack"
                    values={{ name: userName }}
                    components={{
                      name: <span className={styles.name} />,
                    }}
                  />
                ),
              }}
            />
          }
          imgCmp={
            <HeaderImage
              imgSrc={primaryImage?.url}
              testId="dog-primary-image"
              onClickImg={onClickImage}
              NoImgIcon={DogIcon}
              onClickEditPhoto={null}
            />
          }
          bottomCmp={
            <>
              <div className={styles.details}>
                <div className={styles.topPart}>
                  <div className={styles.dogDetails}>
                    <span className={styles.name}>{dog.name}</span>
                    {dog.gender && (
                      <span className={styles.gender}>
                        {dog.gender === GENDER.FEMALE ? (
                          <Venus color={styles.green} size={18} />
                        ) : (
                          <Mars color={styles.green} size={18} />
                        )}
                      </span>
                    )}
                  </div>
                  {!isSignedInUser && (
                    <span className={styles.userName}>
                      {dog.gender === GENDER.FEMALE
                        ? t('dogs.labels.ownersDogFemale', {
                            name: capitalizeText(userName),
                          })
                        : t('dogs.labels.ownersDogMale', {
                            name: capitalizeText(userName),
                          })}
                    </span>
                  )}
                </div>
                <div className={styles.bottomPart}>
                  {ageText && (
                    <span className={styles.age}>
                      <Cake color={styles.green} size={14} />
                      <span>{ageText}</span>
                    </span>
                  )}
                  {dog.breed && (
                    <span className={styles.breed}>
                      <Tag color={styles.green} size={14} />
                      <span>
                        {t(`dogs.breeds.${dog.breed}`, {
                          defaultValue: dog.breed,
                        })}
                      </span>
                    </span>
                  )}
                </div>
              </div>
              {canEdit && (
                <Button
                  variant="secondary"
                  onClick={() => onEditDog()}
                  className={styles.editButton}
                >
                  <Pencil size={18} />
                </Button>
              )}
            </>
          }
          bottomClassName={classnames(styles.bottom, {
            [styles.center]: !isSignedInUser,
          })}
        />
        {isSignedInUser ||
        ownershipCapabilities?.pending_action ||
        showOwnership ? (
          <TabsList
            className={styles.tabs}
            tabs={[
              {
                text: t('dogOwnership.detailsTab'),
                url: `/dogs/${dog.id}`,
              },
              {
                text: t('dogOwnership.manageTitle'),
                url: `/dogs/${dog.id}/ownership`,
                end: false,
              },
            ]}
          />
        ) : null}
        <div
          className={classnames(
            styles.content,
            showOwnership && styles.ownershipContent,
          )}
        >
          {showOwnership ? (
            <Outlet />
          ) : (
            <>
              <DogDetails
                isSignedInUser={canEdit}
                dog={dog}
                userName={userName}
                onEditDog={() => onEditDog()}
              />
              <DogPreferences
                dog={dog}
                isSignedInUser={canEdit}
                userName={userName}
                onEditDog={() => onEditDog(true)}
              />
              <DogGalleryContainer
                dog={dog}
                isSignedInUser={isSignedInUser}
                dogImages={dogImages ?? []}
                isLoading={isLoadingImages}
              />
              {/* Infrequent ownership requests sit after the everyday dog content. */}
              {ownershipCapabilities?.enabled &&
              !isSignedInUser &&
              (ownershipCapabilities.can_request ||
                ownershipCapabilities.pending_action) ? (
                <Button
                  variant="secondary"
                  className={styles.ownershipAction}
                  onClick={() => navigate(`/dogs/${dog.id}/ownership/request`)}
                >
                  {t('dogOwnership.requestAction')}
                </Button>
              ) : null}
              <Outlet />
            </>
          )}
        </div>
      </div>
      <EnlargeImageModal
        isOpen={isEnlargedImageModalOpen}
        onClose={() => setIsEnlargeImageModalOpen(false)}
        imgSrc={imageToEnlarge}
        setImgSrc={setImageToEnlarge}
        onClickDeleteImage={
          isSignedInUser &&
          primaryImage?.canDelete &&
          primaryImage.url === imageToEnlarge
            ? () => setImageIdToDelete(primaryImage.id)
            : null
        }
      />
      <DeletePhotoConfirmation
        open={imageIdToDelete !== null}
        onClose={() => setImageIdToDelete(null)}
        onDelete={() => {
          if (imageIdToDelete) {
            removePrimaryImage(imageIdToDelete);
          }
          setImageIdToDelete(null);
          setIsEnlargeImageModalOpen(false);
        }}
      />
      <EditDogModal
        dog={dog}
        isOpen={canEdit && isEditDogsModalOpen}
        onClose={onCloseDogsModal}
      />
    </>
  );
};

export default UserDog;
