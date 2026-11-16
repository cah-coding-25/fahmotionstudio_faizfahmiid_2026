import { AspectRatio, Asset, Project } from '../types';

/**
 * Klasifikasikan rasio aspek video berdasarkan dimensi lebar & tinggi gambar asli:
 * - Lanskap (lebar dominan) -> '16:9'
 * - Potret / Vertikal (tinggi dominan, sering disebut 9:16) -> '9:16'
 * - Persegi -> '1:1'
 */
export function classifyAspectRatio(width: number, height: number): AspectRatio {
  if (!width || !height || width <= 0 || height <= 0) return '16:9';
  const ratio = width / height;
  if (ratio >= 1.22) return '16:9';
  if (ratio <= 0.82) return '9:16';
  return '1:1';
}

/**
 * Mengukur naturalWidth & naturalHeight gambar dari Blob, File, atau dataUrl/URL
 */
export function measureImageDimensions(
  source: Blob | string | null | undefined
): Promise<{ width: number; height: number } | null> {
  return new Promise((resolve) => {
    if (!source) {
      resolve(null);
      return;
    }

    let objectUrl: string | null = null;
    const src =
      typeof source === 'string'
        ? source
        : (() => {
            objectUrl = URL.createObjectURL(source);
            return objectUrl;
          })();

    if (!src) {
      resolve(null);
      return;
    }

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const w = img.naturalWidth;
      const h = img.naturalHeight;
      if (objectUrl) {
        try {
          URL.revokeObjectURL(objectUrl);
        } catch {}
      }
      if (w > 0 && h > 0) {
        resolve({ width: w, height: h });
      } else {
        resolve(null);
      }
    };
    img.onerror = () => {
      if (objectUrl) {
        try {
          URL.revokeObjectURL(objectUrl);
        } catch {}
      }
      resolve(null);
    };
    img.src = src;
  });
}

/**
 * Menentukan rasio video proyek secara otomatis dari gambar yang dimasukkan di sesi ini
 */
export function detectProjectAspectRatio(
  project: Project,
  assets: Asset[],
  preferredDimensions?: { width: number; height: number } | null
): AspectRatio {
  const counts: Record<'16:9' | '9:16' | '1:1', number> = {
    '16:9': 0,
    '9:16': 0,
    '1:1': 0,
  };

  const sceneOrderMap = new Map(project.scenes.map((s) => [s.id, s.order]));
  const assetById = new Map(assets.map((a) => [a.id, a]));

  const orderedImageAssets: Asset[] = [];
  for (const sc of [...project.scenes].sort((a, b) => a.order - b.order)) {
    const asset =
      (sc.imageAssetId ? assetById.get(sc.imageAssetId) : undefined) ||
      assets
        .filter((a) => a.sceneId === sc.id && a.type === 'image')
        .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))[0];
    if (asset && asset.width && asset.height) {
      orderedImageAssets.push(asset);
    }
  }

  // Jika belum terhubung ke adegan, cek gambar mana saja milik proyek ini
  if (orderedImageAssets.length === 0) {
    const fallbackImages = assets
      .filter((a) => a.type === 'image' && a.width && a.height)
      .sort((a, b) => {
        const oa = a.sceneId ? sceneOrderMap.get(a.sceneId) ?? 999 : 999;
        const ob = b.sceneId ? sceneOrderMap.get(b.sceneId) ?? 999 : 999;
        return oa - ob;
      });
    orderedImageAssets.push(...fallbackImages);
  }

  for (const asset of orderedImageAssets) {
    if (asset.width && asset.height) {
      const cls = classifyAspectRatio(asset.width, asset.height);
      if (cls === '16:9' || cls === '9:16' || cls === '1:1') {
        counts[cls]++;
      }
    }
  }

  // Jika gambar baru baru saja diunggah dan belum ada suara mayoritas yang mengalahkan, utamakan gambar terbaru
  if (preferredDimensions && preferredDimensions.width > 0 && preferredDimensions.height > 0) {
    const latestRatio = classifyAspectRatio(preferredDimensions.width, preferredDimensions.height);
    if (latestRatio === '16:9' || latestRatio === '9:16' || latestRatio === '1:1') {
      // Bila proyek baru saja memiliki 1 gambar atau seluruh gambar mengikuti rasio ini, langsung ikuti
      const totalVotes = counts['16:9'] + counts['9:16'] + counts['1:1'];
      if (totalVotes <= 1 || counts[latestRatio] >= totalVotes / 2) {
        return latestRatio;
      }
    }
  }

  const entries = (Object.entries(counts) as Array<['16:9' | '9:16' | '1:1', number]>).filter(
    ([, c]) => c > 0
  );
  if (entries.length > 0) {
    entries.sort((a, b) => b[1] - a[1]);
    return entries[0][0];
  }

  return project.aspectRatio || '16:9';
}

export function getPreviewCanvasLayout(aspectRatio: AspectRatio): {
  width: number;
  height: number;
  containerClass: string;
} {
  if (aspectRatio === '9:16') {
    return {
      width: 360,
      height: 640,
      containerClass: 'aspect-[9/16] max-w-[270px] mx-auto',
    };
  }
  if (aspectRatio === '1:1') {
    return {
      width: 480,
      height: 480,
      containerClass: 'aspect-square max-w-[400px] mx-auto',
    };
  }
  return {
    width: 640,
    height: 360,
    containerClass: 'aspect-video w-full max-w-[640px] mx-auto',
  };
}
