import { Trash2, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from './Button';
import { TopModal } from './modals/TopModal';
import styles from './Carousel.module.scss';

interface DeletePhotoConfirmationProps {
  open: boolean;
  onClose: () => void;
  onDelete: () => void;
}

// Use the same confirmation for gallery photos and the dog's main photo.
const DeletePhotoConfirmation = (props: DeletePhotoConfirmationProps) => {
  const { open, onClose, onDelete } = props;
  const { t } = useTranslation();

  return (
    <TopModal open={open} onClose={onClose} className={styles.approveModal}>
      <div className={styles.approveContent}>
        <span>{t('components.carousel.confirmTitle')}</span>
        <span>{t('components.carousel.confirmBody')}</span>
      </div>
      <div className={styles.buttonsContainer}>
        <Button variant="primary" onClick={onDelete} className={styles.button}>
          <Trash2 size={16} />
          <span>{t('common.actions.delete')}</span>
        </Button>
        <Button variant="secondary" onClick={onClose} className={styles.button}>
          <X size={16} />
          <span>{t('common.actions.cancel')}</span>
        </Button>
      </div>
    </TopModal>
  );
};

export { DeletePhotoConfirmation };
