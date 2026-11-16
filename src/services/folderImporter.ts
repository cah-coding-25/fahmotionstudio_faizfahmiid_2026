/**
 * FAH AI Video Studio - Bulk Folder Media Importer & Playable Asset Resolver
 * Membaca seluruh berkas gambar atau audio dari folder pilihan pengguna/ekstensi,
 * menyimpannya secara persisten ke IndexedDB, mengaitkannya ke adegan secara otomatis,
 * serta menyinkronkan durasi gambar terhadap durasi audio asli.
 */

import { Asset, Project } from '../types';
import { storage } from './storage';
import { SyncEngine } from './syncEngine';
import { detectProjectAspectRatio, measureImageDimensions } from './aspectRatioDetector';

const IMAGE_EXT_REGEX = /\.(png|jpe?g|webp|gif|bmp|avif)$/i;
const AUDIO_EXT_REGEX = /\.(wav|mp3|ogg|m4a|aac|flac|webm)$/i;

export function readBlobAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('Gagal membaca berkas.'));
    reader.readAsDataURL(blob);
  });
}

function dataUrlToBlobSync(dataUrl: string): Blob | null {
  try {
    const commaIdx = dataUrl.indexOf(',');
    if (commaIdx === -1) return null;
    const header = dataUrl.slice(0, commaIdx);
    const body = dataUrl.slice(commaIdx + 1);
    const mimeMatch = header.match(/^data:([^;]+)/i);
    const mime = mimeMatch ? mimeMatch[1] : 'application/octet-stream';
    if (header.includes(';base64')) {
      const binStr = atob(body);
      const bytes = new Uint8Array(binStr.length);
      for (let i = 0; i < binStr.length; i++) {
        bytes[i] = binStr.charCodeAt(i);
      }
      return new Blob([bytes], { type: mime });
    }
    const decoded = decodeURIComponent(body);
    const bytes = new Uint8Array(decoded.length);
    for (let i = 0; i < decoded.length; i++) bytes[i] = decoded.charCodeAt(i);
    return new Blob([bytes], { type: mime });
  } catch {
    return null;
  }
}

export function resolveAssetPlayableUrl(
  asset: Asset | null | undefined,
  objectUrlCache?: Map<string, string>
): string | null {
  if (!asset) return null;

  if (objectUrlCache?.has(asset.id)) {
    return objectUrlCache.get(asset.id) || null;
  }

  if (asset.blob instanceof Blob && asset.blob.size > 0) {
    const normalizedBlob =
      asset.type === 'audio' && (!asset.blob.type || asset.blob.type === 'application/octet-stream')
        ? new Blob([asset.blob], { type: asset.mimeType || 'audio/wav' })
        : asset.blob;
    const objUrl = URL.createObjectURL(normalizedBlob);
    objectUrlCache?.set(asset.id, objUrl);
    return objUrl;
  }

  if (asset.dataUrl && asset.dataUrl.startsWith('data:')) {
    const blob = dataUrlToBlobSync(asset.dataUrl);
    if (blob && blob.size > 0) {
      const objUrl = URL.createObjectURL(blob);
      objectUrlCache?.set(asset.id, objUrl);
      return objUrl;
    }
    return asset.dataUrl;
  }

  if (asset.dataUrl && asset.dataUrl.startsWith('http')) {
    return asset.dataUrl;
  }

  if (asset.dataUrl) {
    return asset.dataUrl;
  }

  return null;
}

function extractSceneOrderFromFilename(filename: string): number | null {
  const clean = filename.toLowerCase();
  const explicitMatch = clean.match(/(?:scene|adegan|sc)[_\-\s]*0*(\d+)/i);
  if (explicitMatch) {
    const n = parseInt(explicitMatch[1], 10);
    if (!Number.isNaN(n) && n > 0) return n;
  }
  const leadingMatch = clean.match(/^0*(\d+)(?:[_\-\s.]|$)/);
  if (leadingMatch) {
    const n = parseInt(leadingMatch[1], 10);
    if (!Number.isNaN(n) && n > 0) return n;
  }
  return null;
}

export interface FolderImportResult {
  updatedProject: Project;
  importedCount: number;
  matchedSceneCount: number;
  folderName: string;
}

export async function importMediaFolderToProject(params: {
  files: FileList | File[];
  mediaType: 'image' | 'audio';
  project: Project;
}): Promise<FolderImportResult> {
  const { files, mediaType, project } = params;
  const rawArray = Array.from(files || []);

  const validFiles = rawArray
    .filter((f) => {
      if (mediaType === 'image') {
        return f.type.startsWith('image/') || IMAGE_EXT_REGEX.test(f.name);
      }
      return f.type.startsWith('audio/') || AUDIO_EXT_REGEX.test(f.name);
    })
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));

  const firstRel = rawArray[0]?.webkitRelativePath || '';
  const folderName = firstRel.includes('/')
    ? firstRel.split('/')[0]
    : mediaType === 'image'
      ? 'Folder Gambar'
      : 'Folder Audio';

  if (validFiles.length === 0) {
    return {
      updatedProject: project,
      importedCount: 0,
      matchedSceneCount: 0,
      folderName,
    };
  }

  const sortedScenes = [...project.scenes].sort((a, b) => a.order - b.order);
  const sceneAssignments = new Map<
    string,
    { assetId: string; duration?: number }
  >();
  const usedSceneIds = new Set<string>();

  let lastImageDimensions: { width: number; height: number } | null = null;

  for (let i = 0; i < validFiles.length; i++) {
    const file = validFiles[i];
    const dataUrl = await readBlobAsDataUrl(file);
    let duration: number | undefined;
    let imgDims: { width: number; height: number } | null = null;

    if (mediaType === 'audio') {
      try {
        duration = await SyncEngine.measureAudioDuration(file);
      } catch {
        duration = undefined;
      }
    } else if (mediaType === 'image') {
      imgDims = await measureImageDimensions(file);
      if (imgDims) {
        lastImageDimensions = imgDims;
      }
    }

    // Tentukan adegan target: cocokan nomor scene pada nama berkas, atau urutan berikutnya
    const parsedOrder = extractSceneOrderFromFilename(file.name);
    let targetScene = parsedOrder
      ? sortedScenes.find((s) => s.order === parsedOrder && !usedSceneIds.has(s.id))
      : undefined;

    if (!targetScene) {
      targetScene =
        sortedScenes.find((s) => !usedSceneIds.has(s.id)) ||
        (sortedScenes.length > 0 ? sortedScenes[i % sortedScenes.length] : undefined);
    }

    const assetId = `folder-${mediaType}-${targetScene?.id || 'unlinked'}-${Date.now()}-${i}`;
    const fallbackMime =
      mediaType === 'image'
        ? 'image/png'
        : file.name.toLowerCase().endsWith('.mp3')
          ? 'audio/mpeg'
          : 'audio/wav';

    const asset: Asset = {
      id: assetId,
      projectId: project.id,
      sceneId: targetScene?.id,
      type: mediaType,
      filename: file.name,
      mimeType: file.type || fallbackMime,
      fileSize: file.size,
      duration,
      width: imgDims?.width,
      height: imgDims?.height,
      blob: file,
      dataUrl,
      validationStatus: 'valid',
      createdAt: new Date().toISOString(),
    };

    await storage.saveAsset(asset);

    if (targetScene && !usedSceneIds.has(targetScene.id)) {
      usedSceneIds.add(targetScene.id);
      sceneAssignments.set(targetScene.id, { assetId, duration });
    }
  }

  const updatedScenes = project.scenes.map((scene) => {
    const assigned = sceneAssignments.get(scene.id);
    if (!assigned) return scene;

    if (mediaType === 'audio') {
      const dur = assigned.duration || scene.actualAudioDuration || scene.targetDuration;
      return {
        ...scene,
        audioAssetId: assigned.assetId,
        actualAudioDuration: dur,
        audioStatus: 'complete' as const,
        updatedAt: new Date().toISOString(),
      };
    }

    return {
      ...scene,
      imageAssetId: assigned.assetId,
      imageStatus: 'complete' as const,
      updatedAt: new Date().toISOString(),
    };
  });

  let detectedAspectRatio = project.aspectRatio;
  if (mediaType === 'image') {
    const allAssets = await storage.getAssetsByProjectId(project.id);
    const provisionalProject = { ...project, scenes: updatedScenes };
    detectedAspectRatio = detectProjectAspectRatio(provisionalProject, allAssets, lastImageDimensions);
  }

  const synchronized = SyncEngine.synchronizeProject({
    ...project,
    aspectRatio: detectedAspectRatio,
    scenes: updatedScenes,
  });

  await storage.saveProject(synchronized);

  return {
    updatedProject: synchronized,
    importedCount: validFiles.length,
    matchedSceneCount: sceneAssignments.size,
    folderName,
  };
}
