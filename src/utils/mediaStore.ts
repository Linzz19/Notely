import { SnippetTemplate } from '../types/workspace';

export interface LocalImageAsset {
  id: string;
  mimeType: string;
  dataUrl: string;
}

export interface BackupImageEntry {
  mimeType: string;
  dataUrl: string;
}

export const SAFE_LOCAL_IMAGE_ID_REGEX = /^img_[a-zA-Z0-9_-]{4,64}$/;
export const SAFE_IMAGE_DATA_URL_REGEX =
  /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/;
const LOCAL_IMAGE_REF_REGEX = /local-img:\/\/(img_[a-zA-Z0-9_-]{4,64})/g;

const IDB_NAME = 'notely_media_v1';
const IDB_STORE = 'images';
const MAX_IMAGE_WIDTH = 1600;
const MAX_PNG_DATAURL_BYTES = 1_500_000;
const MAX_GIF_BYTES = 4_000_000;
const MAX_ACCEPTED_FILE_BYTES = 15_000_000;

const memoryCache = new Map<string, LocalImageAsset>();
const subscribers = new Set<() => void>();
let dbPromise: Promise<IDBDatabase | null> | null = null;
let hydrated = false;

function notifySubscribers(): void {
  subscribers.forEach((fn) => {
    try {
      fn();
    } catch {
      // Ignore subscriber errors
    }
  });
}

export function subscribeMediaStore(listener: () => void): () => void {
  subscribers.add(listener);
  return () => {
    subscribers.delete(listener);
  };
}

export function isSafeLocalImageId(id: string): boolean {
  return SAFE_LOCAL_IMAGE_ID_REGEX.test(id);
}

export function isSafeImageDataUrl(dataUrl: string): boolean {
  return SAFE_IMAGE_DATA_URL_REGEX.test(dataUrl);
}

export function extractLocalImageIds(markdown: string): string[] {
  if (!markdown) return [];
  const found = new Set<string>();
  const regex = new RegExp(LOCAL_IMAGE_REF_REGEX.source, 'g');
  let match: RegExpExecArray | null;
  while ((match = regex.exec(markdown)) !== null) {
    if (match[1] && isSafeLocalImageId(match[1])) {
      found.add(match[1]);
    }
  }
  return Array.from(found);
}

export function getCachedImage(id: string): LocalImageAsset | null {
  return memoryCache.get(id) ?? null;
}

function openMediaDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve) => {
    try {
      const request = indexedDB.open(IDB_NAME, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE, { keyPath: 'id' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });

  return dbPromise;
}

async function idbPut(asset: LocalImageAsset): Promise<boolean> {
  const db = await openMediaDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(asset);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

async function idbGet(id: string): Promise<LocalImageAsset | null> {
  const db = await openMediaDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(id);
      req.onsuccess = () => {
        const val = req.result as LocalImageAsset | undefined;
        if (val && typeof val.dataUrl === 'string' && isSafeImageDataUrl(val.dataUrl)) {
          resolve({
            id: val.id,
            mimeType: val.mimeType || 'image/png',
            dataUrl: val.dataUrl,
          });
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbGetAll(): Promise<LocalImageAsset[]> {
  const db = await openMediaDb();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).getAll();
      req.onsuccess = () => {
        const list = Array.isArray(req.result) ? req.result : [];
        resolve(
          list.filter(
            (item): item is LocalImageAsset =>
              Boolean(
                item &&
                  typeof item.id === 'string' &&
                  isSafeLocalImageId(item.id) &&
                  typeof item.dataUrl === 'string' &&
                  isSafeImageDataUrl(item.dataUrl)
              )
          )
        );
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

async function idbDelete(id: string): Promise<boolean> {
  const db = await openMediaDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(id);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

function isElectronMediaAvailable(): boolean {
  return Boolean(
    typeof window !== 'undefined' &&
      window.fluentDesktop?.isElectron &&
      window.fluentDesktop.saveMediaImage &&
      window.fluentDesktop.loadMediaImage &&
      window.fluentDesktop.loadAllMediaImages &&
      window.fluentDesktop.deleteMediaImage
  );
}

/**
 * Loads all locally stored screenshots into the fast synchronous memory cache.
 */
export async function hydrateMediaStore(): Promise<void> {
  if (hydrated) return;
  hydrated = true;

  let changed = false;

  if (isElectronMediaAvailable() && window.fluentDesktop?.loadAllMediaImages) {
    try {
      const all = await window.fluentDesktop.loadAllMediaImages();
      if (all && typeof all === 'object') {
        for (const [id, item] of Object.entries(all)) {
          if (
            isSafeLocalImageId(id) &&
            item &&
            typeof item.dataUrl === 'string' &&
            isSafeImageDataUrl(item.dataUrl)
          ) {
            memoryCache.set(id, {
              id,
              mimeType: item.mimeType || 'image/png',
              dataUrl: item.dataUrl,
            });
            changed = true;
          }
        }
      }
    } catch {
      // Ignore desktop media read error
    }
  } else {
    const all = await idbGetAll();
    for (const item of all) {
      memoryCache.set(item.id, item);
      changed = true;
    }
  }

  if (changed) {
    notifySubscribers();
  }
}

/**
 * Ensures specific local image IDs are loaded into the synchronous memory cache.
 */
export async function ensureImagesLoaded(ids: string[]): Promise<void> {
  const missing = ids.filter((id) => isSafeLocalImageId(id) && !memoryCache.has(id));
  if (missing.length === 0) return;

  let changed = false;
  for (const id of missing) {
    let loaded: LocalImageAsset | null = null;
    if (isElectronMediaAvailable() && window.fluentDesktop?.loadMediaImage) {
      try {
        loaded = await window.fluentDesktop.loadMediaImage(id);
      } catch {
        loaded = null;
      }
    } else {
      loaded = await idbGet(id);
    }

    if (loaded && isSafeImageDataUrl(loaded.dataUrl)) {
      memoryCache.set(id, loaded);
      changed = true;
    }
  }

  if (changed) {
    notifySubscribers();
  }
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to read image data.'));
      }
    };
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(blob);
  });
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Unable to decode image.'));
    img.src = src;
  });
}

/**
 * Optimizes an uploaded/pasted image Blob:
 * - Preserves animated GIFs under 4MB as-is
 * - Downscales screenshots wider than 1600px proportionally for crisp, lightweight storage
 * - Keeps PNG for sharp UI text unless oversized, falling back to high-quality WebP/JPEG
 */
export async function optimizeImageBlob(
  file: Blob
): Promise<{ dataUrl: string; mimeType: string }> {
  if (file.size > MAX_ACCEPTED_FILE_BYTES) {
    throw new Error('Image is larger than 15 MB. Please choose a smaller screenshot.');
  }

  const rawType = (file.type || '').toLowerCase();
  const supportedTypes = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/gif'];
  if (rawType && !supportedTypes.includes(rawType)) {
    throw new Error('Unsupported image format. Use PNG, JPEG, WebP, or GIF.');
  }

  // Keep GIFs untouched to preserve animations
  if (rawType === 'image/gif' && file.size <= MAX_GIF_BYTES) {
    const dataUrl = await blobToDataUrl(file);
    if (!isSafeImageDataUrl(dataUrl)) {
      throw new Error('Invalid image file data.');
    }
    return { dataUrl, mimeType: 'image/gif' };
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadImageElement(objectUrl);
    const naturalWidth = img.naturalWidth || img.width;
    const naturalHeight = img.naturalHeight || img.height;

    if (!naturalWidth || !naturalHeight) {
      throw new Error('Image dimensions could not be read.');
    }

    const scale = naturalWidth > MAX_IMAGE_WIDTH ? MAX_IMAGE_WIDTH / naturalWidth : 1;
    const targetWidth = Math.max(1, Math.round(naturalWidth * scale));
    const targetHeight = Math.max(1, Math.round(naturalHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas is unavailable for image processing.');
    }

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

    // Prefer PNG for crisp UI screenshots; if huge photo, switch to JPEG/WebP
    if (rawType === 'image/jpeg' || rawType === 'image/jpg') {
      const jpegUrl = canvas.toDataURL('image/jpeg', 0.88);
      return { dataUrl: jpegUrl, mimeType: 'image/jpeg' };
    }

    const pngUrl = canvas.toDataURL('image/png');
    if (pngUrl.length <= MAX_PNG_DATAURL_BYTES) {
      return { dataUrl: pngUrl, mimeType: 'image/png' };
    }

    const webpUrl = canvas.toDataURL('image/webp', 0.88);
    if (webpUrl.startsWith('data:image/webp;base64,')) {
      return { dataUrl: webpUrl, mimeType: 'image/webp' };
    }

    const jpegFallback = canvas.toDataURL('image/jpeg', 0.86);
    return { dataUrl: jpegFallback, mimeType: 'image/jpeg' };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function generateLocalImageId(): string {
  const timePart = Date.now().toString(36);
  const randPart = Math.random().toString(36).slice(2, 8);
  return `img_${timePart}_${randPart}`;
}

/**
 * Optimizes and saves a pasted/dropped/uploaded screenshot locally on this device.
 */
export async function saveLocalImage(file: Blob): Promise<LocalImageAsset> {
  const { dataUrl, mimeType } = await optimizeImageBlob(file);
  if (!isSafeImageDataUrl(dataUrl)) {
    throw new Error('Image could not be encoded safely.');
  }

  const id = generateLocalImageId();
  const asset: LocalImageAsset = { id, mimeType, dataUrl };
  memoryCache.set(id, asset);

  if (isElectronMediaAvailable() && window.fluentDesktop?.saveMediaImage) {
    const ok = await window.fluentDesktop.saveMediaImage(id, mimeType, dataUrl);
    if (!ok) {
      memoryCache.delete(id);
      throw new Error('Could not write screenshot to local desktop storage.');
    }
  } else {
    const ok = await idbPut(asset);
    if (!ok) {
      // Keep in memory for active session even if IndexedDB is restricted
    }
  }

  notifySubscribers();
  return asset;
}

/**
 * Restores screenshots bundled inside an imported JSON backup into local storage.
 */
export async function restoreBackupImages(
  images: Record<string, BackupImageEntry> | undefined
): Promise<number> {
  if (!images || typeof images !== 'object') return 0;

  let restoredCount = 0;
  for (const [id, entry] of Object.entries(images)) {
    if (
      !isSafeLocalImageId(id) ||
      !entry ||
      typeof entry.dataUrl !== 'string' ||
      !isSafeImageDataUrl(entry.dataUrl)
    ) {
      continue;
    }

    const asset: LocalImageAsset = {
      id,
      mimeType: typeof entry.mimeType === 'string' ? entry.mimeType : 'image/png',
      dataUrl: entry.dataUrl,
    };
    memoryCache.set(id, asset);

    if (isElectronMediaAvailable() && window.fluentDesktop?.saveMediaImage) {
      await window.fluentDesktop.saveMediaImage(asset.id, asset.mimeType, asset.dataUrl);
    } else {
      await idbPut(asset);
    }
    restoredCount++;
  }

  if (restoredCount > 0) {
    notifySubscribers();
  }
  return restoredCount;
}

function collectAllReferencedImageIds(templates: SnippetTemplate[]): Set<string> {
  const referenced = new Set<string>();
  for (const tpl of templates) {
    for (const id of extractLocalImageIds(tpl.content)) {
      referenced.add(id);
    }
    for (const version of tpl.history || []) {
      for (const id of extractLocalImageIds(version.content)) {
        referenced.add(id);
      }
    }
  }
  return referenced;
}

/**
 * Collects all locally stored screenshots currently referenced by workspace templates
 * so they can be bundled cleanly inside JSON backup exports.
 */
export async function collectReferencedBackupImages(
  templates: SnippetTemplate[]
): Promise<Record<string, BackupImageEntry>> {
  const ids = Array.from(collectAllReferencedImageIds(templates));
  if (ids.length === 0) return {};

  await ensureImagesLoaded(ids);

  const result: Record<string, BackupImageEntry> = {};
  for (const id of ids) {
    const asset = memoryCache.get(id);
    if (asset && isSafeImageDataUrl(asset.dataUrl)) {
      result[id] = {
        mimeType: asset.mimeType,
        dataUrl: asset.dataUrl,
      };
    }
  }
  return result;
}

/**
 * Removes locally stored screenshots that are no longer referenced by any template
 * or saved version history in the workspace.
 */
export async function pruneOrphanLocalImages(templates: SnippetTemplate[]): Promise<void> {
  await hydrateMediaStore();
  const referenced = collectAllReferencedImageIds(templates);
  const toDelete: string[] = [];

  for (const id of memoryCache.keys()) {
    if (!referenced.has(id)) {
      toDelete.push(id);
    }
  }

  if (toDelete.length === 0) return;

  for (const id of toDelete) {
    memoryCache.delete(id);
    if (isElectronMediaAvailable() && window.fluentDesktop?.deleteMediaImage) {
      await window.fluentDesktop.deleteMediaImage(id);
    } else {
      await idbDelete(id);
    }
  }

  notifySubscribers();
}

async function imageSrcToPngDataUrlAndBlob(
  src: string
): Promise<{ dataUrl: string; blob: Blob }> {
  const img = await loadImageElement(src);
  const width = img.naturalWidth || img.width;
  const height = img.naturalHeight || img.height;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas unavailable.');
  }
  ctx.drawImage(img, 0, 0, width, height);
  const dataUrl = canvas.toDataURL('image/png');
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => {
      if (b) resolve(b);
      else reject(new Error('PNG export failed.'));
    }, 'image/png');
  });
  return { dataUrl, blob };
}

/**
 * Copies a rendered screenshot (local data URL or HTTPS image URL) directly to the
 * OS clipboard as a real image bitmap for pasting into Outlook, Teams, Slack, Word, etc.
 */
export async function copyImageToClipboard(src: string): Promise<boolean> {
  try {
    const { dataUrl, blob } = await imageSrcToPngDataUrlAndBlob(src);

    if (window.fluentDesktop?.isElectron && window.fluentDesktop.writeClipboardImage) {
      const ok = await window.fluentDesktop.writeClipboardImage(dataUrl);
      if (ok) return true;
    }

    if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      return true;
    }
  } catch {
    // External image might block canvas export due to CORS
  }

  // Fallback for CORS-blocked external HTTPS URLs: copy the image URL text if remote
  if (/^https?:\/\//i.test(src)) {
    try {
      await navigator.clipboard.writeText(src);
      return true;
    } catch {
      return false;
    }
  }

  return false;
}
