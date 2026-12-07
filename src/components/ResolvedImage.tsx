import React, { useEffect, useState } from 'react';
import { ImageOff } from 'lucide-react';
import { resolveMediaUrl } from '../services/mediaStore';
import type { DiagramImage } from '../types/exam';

interface ResolvedImageProps {
  image?: DiagramImage;
  src?: string;
  indexedDbKey?: string;
  mediaAssetId?: string;
  alt: string;
  className?: string;
  fallbackClassName?: string;
  onClick?: () => void;
  onResolvedUrl?: (url: string | null) => void;
}

export const ResolvedImage: React.FC<ResolvedImageProps> = ({
  image,
  src,
  indexedDbKey,
  mediaAssetId,
  alt,
  className = 'max-h-48 object-contain rounded',
  fallbackClassName,
  onClick,
  onResolvedUrl,
}) => {
  const targetUrl = image?.url ?? src;
  const targetIdb = image?.indexedDbKey ?? indexedDbKey;
  const targetAssetId = image?.mediaAssetId ?? mediaAssetId;

  const [resolvedUrl, setResolvedUrl] = useState<string | null>(() =>
    targetUrl && !targetUrl.startsWith('blob:') ? targetUrl : null
  );
  const [loading, setLoading] = useState<boolean>(
    () =>
      !(targetUrl && !targetUrl.startsWith('blob:')) &&
      Boolean(targetIdb || targetAssetId || targetUrl)
  );
  const [broken, setBroken] = useState(false);

  useEffect(() => {
    let active = true;
    setBroken(false);

    if (targetUrl && !targetUrl.startsWith('blob:')) {
      setResolvedUrl(targetUrl);
      setLoading(false);
      onResolvedUrl?.(targetUrl);
      return () => {
        active = false;
      };
    }

    if (!targetIdb && !targetAssetId && !targetUrl) {
      setResolvedUrl(null);
      setLoading(false);
      onResolvedUrl?.(null);
      return () => {
        active = false;
      };
    }

    setLoading(true);
    void resolveMediaUrl(targetUrl, targetIdb, targetAssetId).then((url) => {
      if (!active) return;
      setResolvedUrl(url);
      setLoading(false);
      onResolvedUrl?.(url);
    });

    return () => {
      active = false;
    };
  }, [targetUrl, targetIdb, targetAssetId, onResolvedUrl]);

  if (loading) {
    return (
      <div
        aria-label="Loading image"
        className={
          fallbackClassName ||
          'h-24 w-full rounded-lg bg-[#F7E1D7]/60 border border-[#DEDBD2] animate-pulse'
        }
      />
    );
  }

  if (!resolvedUrl || broken) {
    return (
      <div
        className={
          fallbackClassName ||
          'h-20 w-full rounded-lg bg-[#EDAFB8]/20 border border-[#EDAFB8] flex items-center justify-center gap-1.5 px-3 text-xs font-medium text-[#4A5759]'
        }
      >
        <ImageOff className="w-4 h-4 shrink-0" />
        <span>Image unavailable</span>
      </div>
    );
  }

  return (
    <img
      src={resolvedUrl}
      alt={alt}
      referrerPolicy="no-referrer"
      onClick={onClick}
      onError={() => setBroken(true)}
      className={className}
    />
  );
};
