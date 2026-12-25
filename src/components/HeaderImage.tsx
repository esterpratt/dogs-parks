import { CSSProperties } from 'react';
import { Camera, LucideIcon } from 'lucide-react';
import classnames from 'classnames';
import { Button } from './Button';
import { Image } from './Image';
import styles from './HeaderImage.module.scss';

interface HeaderImageProps {
  imgSrc?: string | null;
  onClickImg?: (imgSrc: string) => void;
  NoImgIcon?: LucideIcon | React.FC<React.SVGProps<SVGSVGElement>>;
  onClickEditPhoto?: null | (() => void);
  className?: string;
  editButtonClassName?: string;
  style?: CSSProperties;
  size?: number;
  isLoading?: boolean;
  testId?: string;
}

const HeaderImage = (props: HeaderImageProps) => {
  const {
    size = 124,
    imgSrc,
    onClickImg,
    NoImgIcon,
    onClickEditPhoto,
    className,
    style,
    editButtonClassName,
    isLoading,
    testId,
  } = props;

  return (
    <div
      className={classnames(styles.imgContainer, className)}
      data-test={testId}
      style={{ '--img-size': `${size}px`, ...style }}
    >
      {imgSrc ? (
        <Image
          onClick={onClickImg && (() => onClickImg(imgSrc))}
          src={imgSrc}
          className={styles.img}
          isLoading={isLoading}
        />
      ) : (
        <div className={styles.img}>
          <div className={styles.noImg}>
            {!!NoImgIcon && (
              <NoImgIcon
                width={'100%'}
                height={'100%'}
                size={'100%'}
                color={styles.green}
                strokeWidth={1}
              />
            )}
          </div>
        </div>
      )}
      {!!onClickEditPhoto && (
        <Button
          variant="round"
          className={classnames(styles.editPhotoIcon, editButtonClassName)}
          onClick={onClickEditPhoto}
        >
          <Camera size={18} />
        </Button>
      )}
    </div>
  );
};

export { HeaderImage };
