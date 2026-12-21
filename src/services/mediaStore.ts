import { upload as vercelBlobUpload } from '@vercel/blob/client';
import { deleteDoc, doc, getDoc, setDoc } from 'firebase/firestore';
import { auth, db, isFirebaseConfigured } from '../firebaseConfig';
import type { DiagramImage, ExamTest, MediaAssetDoc } from '../types/exam';
import { apiFetch, ensureCsrfToken, getSessionToken } from './apiClient';

const DB_NAME = 'examflow_media_db';
const STORE_NAME = 'media_blobs';
const DB_VERSION = 1;

const MAX_RAW_IMAGE_BYTES = 700 * 1024; // 700 KB raw ceiling
const MAX_DATA_URL_LENGTH = 960_000; // safely below Firestore's 1 MiB doc cap
const COMPACT_FALLBACK_DATA_URL_LENGTH = 240_000;
const MAX_REMOTE_CACHE_BYTES = 25 * 1024 * 1024; // 25 MB safety cap per cached audio/image

const objectUrlCache = new Map<string, string>();
const inFlightFetches = new Map<string, Promise<string | null>>();
const failedRemoteUrls = new Set<string>();
let activePrewarmController: AbortController | null = null;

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

function remoteUrlCacheKey(url: string): string {
  return `url:${url}`;
}

export async function warmRemoteUrlInIndexedDb(
  url: string
): Promise<string | null> {
  if (
    !url ||
    url.startsWith('blob:') ||
    url.startsWith('data:') ||
    failedRemoteUrls.has(url)
  ) {
    return null;
  }

  const cacheKey = remoteUrlCacheKey(url);
  const existingObj = objectUrlCache.get(cacheKey);
  if (existingObj) return existingObj;

  const existingBlob = await getMediaBlobFromIndexedDb(cacheKey);
  if (existingBlob) {
    const created = URL.createObjectURL(existingBlob);
    objectUrlCache.set(cacheKey, created);
    return created;
  }

  const existingFetch = inFlightFetches.get(cacheKey);
  if (existingFetch) return existingFetch;

  const promise = (async (): Promise<string | null> => {
    try {
      const resp = await fetch(url);
      if (!resp.ok) {
        failedRemoteUrls.add(url);
        return null;
      }
      const blob = await resp.blob();
      if (!blob || blob.size === 0 || blob.size > MAX_REMOTE_CACHE_BYTES) {
        return null;
      }
      return await saveMediaToIndexedDb(cacheKey, blob);
    } catch {
      failedRemoteUrls.add(url);
      return null;
    } finally {
      inFlightFetches.delete(cacheKey);
    }
  })();

  inFlightFetches.set(cacheKey, promise);
  return promise;
}

export async function resolveMediaUrl(
  url?: string,
  indexedDbKey?: string,
  mediaAssetId?: string
): Promise<string | null> {
  if (url && url.startsWith('data:')) {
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

  if (url && !url.startsWith('blob:')) {
    const cacheKey = remoteUrlCacheKey(url);
    const cachedRemote = objectUrlCache.get(cacheKey);
    if (cachedRemote) return cachedRemote;

    const cachedBlob = await getMediaBlobFromIndexedDb(cacheKey);
    if (cachedBlob) {
      const created = URL.createObjectURL(cachedBlob);
      objectUrlCache.set(cacheKey, created);
      return created;
    }

    // Stream/render remote URL immediately, while caching it in IndexedDB for next load
    void warmRemoteUrlInIndexedDb(url);
    return url;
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

export function cancelMediaPrewarm(): void {
  if (activePrewarmController) {
    activePrewarmController.abort();
    activePrewarmController = null;
  }
}

export async function prewarmTestsMedia(tests: ExamTest[]): Promise<void> {
  if (typeof window === 'undefined' || tests.length === 0) return;

  cancelMediaPrewarm();
  const controller = new AbortController();
  activePrewarmController = controller;

  const queue: Array<{
    url?: string;
    indexedDbKey?: string;
    mediaAssetId?: string;
  }> = [];
  const seen = new Set<string>();

  for (const test of tests.slice(0, 8)) {
    for (const img of test.images || []) {
      const sig = img.mediaAssetId || img.indexedDbKey || img.url;
      if (sig && !seen.has(sig) && !sig.startsWith('data:') && !sig.startsWith('blob:')) {
        seen.add(sig);
        queue.push({
          url: img.url,
          indexedDbKey: img.indexedDbKey,
          mediaAssetId: img.mediaAssetId,
        });
      }
      if (queue.length >= 24) break;
    }
    for (const track of test.audioTracks || []) {
      const sig = track.indexedDbKey || track.url;
      if (sig && !seen.has(sig) && !sig.startsWith('data:') && !sig.startsWith('blob:')) {
        seen.add(sig);
        queue.push({
          url: track.url,
          indexedDbKey: track.indexedDbKey,
        });
      }
      if (queue.length >= 24) break;
    }
    if (queue.length >= 24) break;
  }

  if (queue.length === 0) return;

  await new Promise<void>((resolve) => {
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
    };
    if (typeof win.requestIdleCallback === 'function') {
      win.requestIdleCallback(() => resolve(), { timeout: 1200 });
    } else {
      window.setTimeout(resolve, 250);
    }
  });

  if (controller.signal.aborted) return;

  const CONCURRENCY = 2;
  let index = 0;

  const worker = async () => {
    while (!controller.signal.aborted && index < queue.length) {
      const item = queue[index++];
      if (!item) break;
      try {
        if (item.mediaAssetId || item.indexedDbKey) {
          await resolveMediaUrl(item.url, item.indexedDbKey, item.mediaAssetId);
        } else if (item.url) {
          await warmRemoteUrlInIndexedDb(item.url);
        }
      } catch {
        // Ignore non-critical prewarm errors
      }
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, queue.length) }, () => worker())
  );
}

export async function clearUserMediaCache(): Promise<void> {
  cancelMediaPrewarm();
  for (const objUrl of objectUrlCache.values()) {
    URL.revokeObjectURL(objUrl);
  }
  objectUrlCache.clear();
  inFlightFetches.clear();
  failedRemoteUrls.clear();
  try {
    const idb = await openMediaDb();
    await new Promise<void>((resolve) => {
      const tx = idb.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore cache clear failure
  }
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
  sourceType: 'firestore' | 'blob' | 'url' | 'local';
  mimeType?: string;
  sizeBytes?: number;
  warning?: string;
}

export function isVercelBlobUrl(rawUrl?: string): boolean {
  if (!rawUrl || !rawUrl.startsWith('https://')) return false;
  try {
    const parsed = new URL(rawUrl);
    return (
      parsed.protocol === 'https:' &&
      parsed.hostname.endsWith('.public.blob.vercel-storage.com')
    );
  } catch {
    return false;
  }
}

function buildSafeAudioPathname(file: File | Blob, mediaKey: string): string {
  const safeKey =
    mediaKey.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 60) ||
    `audio-${Date.now()}`;
  const rawName = file instanceof File ? file.name : 'track.mp3';
  const dotIdx = rawName.lastIndexOf('.');
  const rawExt = dotIdx >= 0 ? rawName.slice(dotIdx + 1).toLowerCase() : 'mp3';
  const safeExt = /^[a-z0-9]{2,5}$/.test(rawExt) ? rawExt : 'mp3';
  const baseName = (dotIdx >= 0 ? rawName.slice(0, dotIdx) : rawName)
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  const filePart = baseName
    ? `${safeKey}-${baseName}.${safeExt}`
    : `${safeKey}.${safeExt}`;
  return `audio/${filePart}`.slice(0, 150);
}

export async function deleteBlobAudioUrls(urls: string[]): Promise<void> {
  const validUrls = Array.from(
    new Set(urls.filter((u): u is string => isVercelBlobUrl(u)))
  ).slice(0, 30);
  if (validUrls.length === 0) return;
  try {
    await apiFetch('/api/media/audio', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ urls: validUrls }),
    });
  } catch (err) {
    console.warn('[MediaStore] Blob audio cleanup failed:', err);
  }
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

  // Non-image media (audio tracks): always cache locally in IndexedDB,
  // and upload directly to Vercel Blob when authenticated outside Demo Mode.
  const localUrl = await saveMediaToIndexedDb(mediaKey, file);
  const rawMime = (file.type || '').toLowerCase().trim();
  const fileName = file instanceof File ? file.name.toLowerCase() : '';
  const mimeType = (() => {
    if (
      rawMime === 'audio/mpeg' ||
      rawMime === 'audio/mp3' ||
      rawMime === 'audio/wav' ||
      rawMime === 'audio/wave' ||
      rawMime === 'audio/x-wav' ||
      rawMime === 'audio/mp4' ||
      rawMime === 'audio/m4a' ||
      rawMime === 'audio/x-m4a' ||
      rawMime === 'audio/aac' ||
      rawMime === 'audio/ogg' ||
      rawMime === 'audio/webm'
    ) {
      return rawMime === 'audio/mp3' ? 'audio/mpeg' : rawMime;
    }
    if (fileName.endsWith('.wav')) return 'audio/wav';
    if (fileName.endsWith('.m4a') || fileName.endsWith('.mp4')) return 'audio/mp4';
    if (fileName.endsWith('.aac')) return 'audio/aac';
    if (fileName.endsWith('.ogg')) return 'audio/ogg';
    if (fileName.endsWith('.webm')) return 'audio/webm';
    return 'audio/mpeg';
  })();
  const sizeBytes = Math.round(file.size);

  if (!useDemoMode) {
    try {
      const statusResp = await apiFetch('/api/media/audio/status', {
        method: 'GET',
      });
      if (statusResp.ok) {
        const statusData = (await statusResp.json()) as {
          vercelBlobConfigured?: boolean;
        };
        if (statusData.vercelBlobConfigured) {
          const headers: Record<string, string> = {};
          const csrfToken = await ensureCsrfToken();
          if (csrfToken) headers['X-CSRF-Token'] = csrfToken;
          const jwtToken = getSessionToken();
          if (jwtToken) headers.Authorization = `Bearer ${jwtToken}`;

          const pathname = buildSafeAudioPathname(file, mediaKey);
          const blob = await vercelBlobUpload(pathname, file, {
            access: 'public',
            handleUploadUrl: '/api/media/audio/upload',
            contentType: mimeType,
            multipart: file.size > 4 * 1024 * 1024,
            headers,
          });
          return {
            url: blob.url,
            indexedDbKey: mediaKey,
            sourceType: 'blob',
            mimeType,
            sizeBytes,
          };
        }
      }
      return {
        url: localUrl,
        indexedDbKey: mediaKey,
        sourceType: 'local',
        mimeType,
        sizeBytes,
        warning:
          'Cloud audio not configured (saved in this browser only). Add BLOB_READ_WRITE_TOKEN to Vercel/Secrets.',
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Cloud audio upload failed.';
      const lower = msg.toLowerCase();
      if (lower.includes('not configured')) {
        return {
          url: localUrl,
          indexedDbKey: mediaKey,
          sourceType: 'local',
          mimeType,
          sizeBytes,
          warning:
            'Cloud audio not configured (saved in this browser only). Add BLOB_READ_WRITE_TOKEN to Vercel/Secrets.',
        };
      }
      if (
        lower.includes('cannot use public access on a private store') ||
        lower.includes('failed to fetch') ||
        lower.includes('service is currently unavailable') ||
        lower.includes('blob service')
      ) {
        throw new Error(
          'Vercel Blob rejected the upload (400/CORS). Check in Vercel Dashboard -> Storage -> Blob that your store Access is set to Public (not Private). If it is Private, create a new Public Blob store and reconnect it.'
        );
      }
      throw new Error(`Audio upload failed: ${msg}`);
    }
  }

  return {
    url: localUrl,
    indexedDbKey: mediaKey,
    sourceType: 'local',
    mimeType,
    sizeBytes,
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
