import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { isFirebaseConfigured, storage } from '../firebaseConfig';

const DB_NAME = 'examflow_media_db';
const STORE_NAME = 'media_blobs';
const DB_VERSION = 1;

const objectUrlCache = new Map<string, string>();

function openMediaDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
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
  const db = await openMediaDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(blob, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  const url = URL.createObjectURL(blob);
  objectUrlCache.set(key, url);
  return url;
}

export async function getMediaBlobFromIndexedDb(
  key: string
): Promise<Blob | null> {
  const db = await openMediaDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).get(key);
    req.onsuccess = () => resolve((req.result as Blob) || null);
    req.onerror = () => reject(req.error);
  });
}

export async function resolveMediaUrl(
  url?: string,
  indexedDbKey?: string
): Promise<string | null> {
  if (url && !url.startsWith('blob:')) {
    return url;
  }
  if (indexedDbKey) {
    const cached = objectUrlCache.get(indexedDbKey);
    if (cached) return cached;
    const blob = await getMediaBlobFromIndexedDb(indexedDbKey);
    if (blob) {
      const created = URL.createObjectURL(blob);
      objectUrlCache.set(indexedDbKey, created);
      return created;
    }
  }
  return url || null;
}

export async function uploadExamMedia(
  file: File | Blob,
  pathPrefix: string,
  mediaKey: string,
  useDemoMode: boolean
): Promise<{ url?: string; indexedDbKey?: string }> {
  if (!useDemoMode && isFirebaseConfigured && storage) {
    const storageRef = ref(storage, `examflow/${pathPrefix}/${mediaKey}`);
    await uploadBytes(storageRef, file);
    const url = await getDownloadURL(storageRef);
    return { url };
  }
  const url = await saveMediaToIndexedDb(mediaKey, file);
  return { url, indexedDbKey: mediaKey };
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
