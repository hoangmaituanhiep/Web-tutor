import { deleteDoc, doc, getDoc, setDoc } from 'firebase/firestore';
import { auth, db, isFirebaseConfigured } from '../firebaseConfig';
import type { DiagramImage, MediaAssetDoc } from '../types/exam';

const DB_NAME = 'examflow_media_db';
const STORE_NAME = 'media_blobs';
const DB_VERSION = 1;

const MAX_RAW_IMAGE_BYTES = 700 * 1024; // 700 KB raw ceiling
const MAX_DATA_URL_LENGTH = 960_000; // safely below Firestore's 1 MiB doc cap
const COMPACT_FALLBACK_DATA_URL_LENGTH = 240_000;

const objectUrlCache = new Map<string, string>();
const inFlightFetches = new Map<string, Promise<string | null>>();

function openMediaDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const idb = request.result;
      if (!idb.objectStoreNames.contains(STORE_NAME)) {
        idb.createObjectStore(STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function saveMediaToIndexedDb(
  key: string,
  blob: Blob
): Promise<string> {
  const idb = await openMediaDb();
  await new Promise<void>((resolve, reject) => {
    const tx = idb.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(blob, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  const previous = objectUrlCache.get(key);
  if (previous) {
    URL.revokeObjectURL(previous);
  }
  const url = URL.createObjectURL(blob);
  objectUrlCache.set(key, url);
  return url;
}

export async function getMediaBlobFromIndexedDb(
  key: string
): Promise<Blob | null> {
  try {
    const idb = await openMediaDb();
    return await new Promise((resolve, reject) => {
      const tx = idb.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => resolve((req.result as Blob) || null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

async function deleteMediaFromIndexedDb(key: string): Promise<void> {
  const cached = objectUrlCache.get(key);
  if (cached) {
    URL.revokeObjectURL(cached);
    objectUrlCache.delete(key);
  }
  try {
    const idb = await openMediaDb();
    await new Promise<void>((resolve) => {
      const tx = idb.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore local cache deletion failure
  }
}

function estimateDataUrlByteSize(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx < 0) return dataUrl.length;
  const base64 = dataUrl.slice(commaIdx + 1);
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return Math.max(1, Math.floor((base64.length * 3) / 4) - padding);
}

function dataUrlToBlob(dataUrl: string): Blob {
  const commaIdx = dataUrl.indexOf(',');
  const header = commaIdx >= 0 ? dataUrl.slice(0, commaIdx) : '';
  const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
  const mimeMatch = /data:([^;]+);/i.exec(header);
  const mimeType = mimeMatch?.[1] || 'image/webp';
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

function blobToDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

function isPermissionDeniedError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = (err as { code?: unknown }).code;
  const msg =
    err instanceof Error
      ? err.message
      : String((err as { message?: unknown }).message ?? err);
  return (
    code === 'permission-denied' ||
    msg.toLowerCase().includes('missing or insufficient permissions')
  );
}

export async function resolveMediaUrl(
  url?: string,
  indexedDbKey?: string,
  mediaAssetId?: string
): Promise<string | null> {
  if (url && !url.startsWith('blob:')) {
    return url;
  }

  const localKey = mediaAssetId || indexedDbKey;
  if (localKey) {
    const cached = objectUrlCache.get(localKey);
    if (cached) return cached;

    const blob = await getMediaBlobFromIndexedDb(localKey);
    if (blob) {
      const created = URL.createObjectURL(blob);
      objectUrlCache.set(localKey, created);
      return created;
    }
  }

  if (indexedDbKey && indexedDbKey !== localKey) {
    const cached = objectUrlCache.get(indexedDbKey);
    if (cached) return cached;
    const blob = await getMediaBlobFromIndexedDb(indexedDbKey);
    if (blob) {
      const created = URL.createObjectURL(blob);
      objectUrlCache.set(indexedDbKey, created);
      return created;
    }
  }

  if (mediaAssetId && isFirebaseConfigured && db) {
    const existingFetch = inFlightFetches.get(mediaAssetId);
    if (existingFetch) {
      return existingFetch;
    }

    const fetchPromise = (async (): Promise<string | null> => {
      try {
        const snap = await getDoc(doc(db!, 'media_assets', mediaAssetId));
        if (!snap.exists()) return null;
        const asset = snap.data() as Partial<MediaAssetDoc>;
        if (!asset.dataUrl || typeof asset.dataUrl !== 'string') return null;

        const blob = dataUrlToBlob(asset.dataUrl);
        return await saveMediaToIndexedDb(mediaAssetId, blob);
      } catch (err) {
        console.warn('[MediaStore] Failed to load media asset:', mediaAssetId, err);
        return null;
      } finally {
        inFlightFetches.delete(mediaAssetId);
      }
    })();

    inFlightFetches.set(mediaAssetId, fetchPromise);
    return fetchPromise;
  }

  return url || null;
}

interface CompressedImageResult {
  dataUrl: string;
  mimeType: 'image/webp' | 'image/png' | 'image/jpeg';
  sizeBytes: number;
  blob: Blob;
}

/**
 * Compresses an uploaded image into a crisp WebP or PNG under 700 KB
 * so charts, tables, and IELTS diagrams stay sharp while fitting cleanly
 * inside Firestore's free-tier media_assets collection.
 */
async function compressImageCrispUnder700KB(
  file: Blob,
  maxBytes = MAX_RAW_IMAGE_BYTES,
  maxDataUrlLen = MAX_DATA_URL_LENGTH
): Promise<CompressedImageResult> {
  // Keep compact PNG or WebP assets completely lossless if already within budget
  if (
    (file.type === 'image/png' || file.type === 'image/webp') &&
    file.size <= Math.min(maxBytes, 680 * 1024)
  ) {
    const dataUrl = await blobToDataUrl(file);
    if (dataUrl.length <= maxDataUrlLen) {
      return {
        dataUrl,
        mimeType: file.type,
        sizeBytes: Math.round(file.size),
        blob: file,
      };
    }
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image decode failed'));
      el.src = objectUrl;
    });

    const srcW = img.naturalWidth || img.width || 1200;
    const srcH = img.naturalHeight || img.height || 900;

    const tryDimensions = [1600, 1280, 1024, 800];
    for (const maxDim of tryDimensions) {
      const ratio = Math.min(1, maxDim / Math.max(srcW, srcH));
      const targetW = Math.max(1, Math.round(srcW * ratio));
      const targetH = Math.max(1, Math.round(srcH * ratio));

      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) break;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, targetW, targetH);

      // Try crisp PNG first if maxDim <= 1280 and original was PNG
      if (file.type === 'image/png' && maxDim <= 1280) {
        const pngCandidate = canvas.toDataURL('image/png');
        const pngBytes = estimateDataUrlByteSize(pngCandidate);
        if (pngBytes <= maxBytes && pngCandidate.length <= maxDataUrlLen) {
          return {
            dataUrl: pngCandidate,
            mimeType: 'image/png',
            sizeBytes: pngBytes,
            blob: dataUrlToBlob(pngCandidate),
          };
        }
      }

      // Try high-quality WebP (sharp lines and labels on charts/diagrams)
      for (const quality of [0.92, 0.86, 0.8, 0.72, 0.62]) {
        const webpCandidate = canvas.toDataURL('image/webp', quality);
        if (webpCandidate.startsWith('data:image/webp;base64,')) {
          const webpBytes = estimateDataUrlByteSize(webpCandidate);
          if (webpBytes <= maxBytes && webpCandidate.length <= maxDataUrlLen) {
            return {
              dataUrl: webpCandidate,
              mimeType: 'image/webp',
              sizeBytes: webpBytes,
              blob: dataUrlToBlob(webpCandidate),
            };
          }
        }
      }

      // JPEG fallback if WebP encoding is unavailable
      for (const quality of [0.86, 0.76, 0.65, 0.52]) {
        const jpgCanvas = document.createElement('canvas');
        jpgCanvas.width = targetW;
        jpgCanvas.height = targetH;
        const jCtx = jpgCanvas.getContext('2d');
        if (!jCtx) break;
        jCtx.fillStyle = '#FFFFFF';
        jCtx.fillRect(0, 0, targetW, targetH);
        jCtx.imageSmoothingEnabled = true;
        jCtx.imageSmoothingQuality = 'high';
        jCtx.drawImage(img, 0, 0, targetW, targetH);

        const jpgCandidate = jpgCanvas.toDataURL('image/jpeg', quality);
        const jpgBytes = estimateDataUrlByteSize(jpgCandidate);
        if (jpgBytes <= maxBytes && jpgCandidate.length <= maxDataUrlLen) {
          return {
            dataUrl: jpgCandidate,
            mimeType: 'image/jpeg',
            sizeBytes: jpgBytes,
            blob: dataUrlToBlob(jpgCandidate),
          };
        }
      }
    }

    // Final compact fallback
    const fallbackCanvas = document.createElement('canvas');
    const ratio = Math.min(1, 720 / Math.max(srcW, srcH));
    fallbackCanvas.width = Math.max(1, Math.round(srcW * ratio));
    fallbackCanvas.height = Math.max(1, Math.round(srcH * ratio));
    const fCtx = fallbackCanvas.getContext('2d');
    if (fCtx) {
      fCtx.drawImage(img, 0, 0, fallbackCanvas.width, fallbackCanvas.height);
      const webp = fallbackCanvas.toDataURL('image/webp', 0.6);
      const chosen = webp.startsWith('data:image/webp;base64,')
        ? webp
        : fallbackCanvas.toDataURL('image/jpeg', 0.55);
      const mimeType = chosen.startsWith('data:image/webp;')
        ? 'image/webp'
        : 'image/jpeg';
      return {
        dataUrl: chosen,
        mimeType,
        sizeBytes: estimateDataUrlByteSize(chosen),
        blob: dataUrlToBlob(chosen),
      };
    }

    const rawUrl = await blobToDataUrl(file);
    return {
      dataUrl: rawUrl,
      mimeType: file.type === 'image/png' ? 'image/png' : 'image/jpeg',
      sizeBytes: Math.round(file.size),
      blob: file,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function isImageBlob(file: Blob): boolean {
  if (file.type && file.type.startsWith('image/')) return true;
  if (file instanceof File) {
    return /\.(png|jpe?g|webp|gif|bmp|svg)$/i.test(file.name);
  }
  return false;
}

export interface UploadedMediaResult {
  url?: string;
  indexedDbKey?: string;
  mediaAssetId?: string;
  sourceType: 'firestore' | 'local';
  mimeType?: string;
  sizeBytes?: number;
  warning?: string;
}

export async function uploadExamMedia(
  file: File | Blob,
  _pathPrefix: string,
  mediaKey: string,
  useDemoMode: boolean
): Promise<UploadedMediaResult> {
  if (isImageBlob(file)) {
    const compressed = await compressImageCrispUnder700KB(file);
    await saveMediaToIndexedDb(mediaKey, compressed.blob);

    if (
      !useDemoMode &&
      isFirebaseConfigured &&
      db &&
      auth?.currentUser?.uid
    ) {
      const assetDoc: MediaAssetDoc = {
        id: mediaKey,
        teacherId: auth.currentUser.uid,
        mimeType: compressed.mimeType,
        dataUrl: compressed.dataUrl,
        sizeBytes: compressed.sizeBytes,
        createdAt: new Date().toISOString(),
      };

      try {
        await setDoc(doc(db, 'media_assets', mediaKey), assetDoc);
        return {
          mediaAssetId: mediaKey,
          indexedDbKey: mediaKey,
          sourceType: 'firestore',
          mimeType: compressed.mimeType,
          sizeBytes: compressed.sizeBytes,
        };
      } catch (err) {
        if (isPermissionDeniedError(err)) {
          console.warn(
            '[MediaStore] media_assets rules not deployed yet; falling back to compact inline Data URL.'
          );
          const compact = await compressImageCrispUnder700KB(
            file,
            180 * 1024,
            COMPACT_FALLBACK_DATA_URL_LENGTH
          );
          return {
            url: compact.dataUrl,
            indexedDbKey: mediaKey,
            sourceType: 'local',
            mimeType: compact.mimeType,
            sizeBytes: compact.sizeBytes,
            warning:
              'Firestore media_assets rules not published yet; saved compact inline image.',
          };
        }
        throw err;
      }
    }

    return {
      indexedDbKey: mediaKey,
      sourceType: 'local',
      mimeType: compressed.mimeType,
      sizeBytes: compressed.sizeBytes,
    };
  }

  // Non-image media (audio tracks) stored in IndexedDB without paid bucket calls
  const localUrl = await saveMediaToIndexedDb(mediaKey, file);
  return {
    url: localUrl,
    indexedDbKey: mediaKey,
    sourceType: 'local',
    mimeType: file.type || 'audio/mpeg',
    sizeBytes: Math.round(file.size),
  };
}

export async function validateAndBuildUrlDiagramImage(
  rawUrl: string,
  customLabel?: string
): Promise<DiagramImage> {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new Error('Enter an image URL.');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Enter a valid https:// image URL.');
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Image URL must start with https:// or http://.');
  }

  // Probe image loadability cleanly with a 5s timeout
  const loadable = await new Promise<boolean>((resolve) => {
    const img = new Image();
    img.referrerPolicy = 'no-referrer';
    const timer = window.setTimeout(() => resolve(false), 5000);
    img.onload = () => {
      window.clearTimeout(timer);
      resolve(true);
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      resolve(false);
    };
    img.src = parsed.toString();
  });

  if (!loadable) {
    throw new Error(
      'Could not load image from URL. Use a direct public image link.'
    );
  }

  const lastSegment = parsed.pathname.split('/').filter(Boolean).pop() || 'Image';
  const cleanName = decodeURIComponent(lastSegment)
    .replace(/\.(png|jpe?g|webp|gif|svg)$/i, '')
    .replace(/[_-]+/g, ' ')
    .slice(0, 48);

  return {
    id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    label: (customLabel || cleanName || 'Linked Image').trim(),
    url: parsed.toString(),
    sourceType: 'url',
    fileName: lastSegment,
    mimeType: 'image/*',
  };
}

export async function deleteMediaAssetsByIds(
  ids: string[],
  useDemoMode: boolean
): Promise<void> {
  const uniqueIds = Array.from(new Set(ids.filter(Boolean)));
  if (uniqueIds.length === 0) return;

  for (const id of uniqueIds) {
    await deleteMediaFromIndexedDb(id);
    if (!useDemoMode && isFirebaseConfigured && db) {
      try {
        await deleteDoc(doc(db, 'media_assets', id));
      } catch (err) {
        if (!isPermissionDeniedError(err)) {
          console.warn('[MediaStore] Could not delete media_asset:', id, err);
        }
      }
    }
  }
}

export function formatByteSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  return `${Math.round(bytes / 1024)} KB`;
}

export function fileToBase64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/**
 * Generates a real playable WAV audio Blob with gentle section chime cues
 * so the pre-loaded Demo IELTS Listening exam works immediately offline.
 */
export function generateDemoIeltsAudioBlob(durationSeconds = 22): Blob {
  const sampleRate = 16000;
  const numSamples = sampleRate * durationSeconds;
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);

  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeString(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeString(36, 'data');
  view.setUint32(40, numSamples * 2, true);

  // Subtle ambient tone + clear IELTS-style bell markers at t=0.5s, 6s, 12s, 18s
  const chimes = [0.5, 6.0, 12.0, 18.0];
  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    let sample = 0.008 * Math.sin(2 * Math.PI * 196 * t); // quiet warm room tone
    for (const start of chimes) {
      const dt = t - start;
      if (dt >= 0 && dt < 1.2) {
        const env = Math.exp(-3.5 * dt) * Math.min(1, dt * 40);
        sample +=
          env *
          0.25 *
          (Math.sin(2 * Math.PI * 523.25 * dt) +
            0.5 * Math.sin(2 * Math.PI * 659.25 * dt));
      }
    }
    const clamped = Math.max(-1, Math.min(1, sample));
    view.setInt16(44 + i * 2, clamped * 32767, true);
  }

  return new Blob([buffer], { type: 'audio/wav' });
}
