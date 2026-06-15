const META_NAME = 'launchrpa-embed-base';

/** 213technic `launchrpa-design.html` içindeki meta içeriği (örn. `launchrpa-design/browser/`) */
export function readLaunchrpaEmbedRel(): string | null {
  if (typeof document === 'undefined') return null;
  const c = document.querySelector(`meta[name="${META_NAME}"]`)?.getAttribute('content')?.trim();
  return c || null;
}

/** Mutlak kök URL, sonda `/` — yalnızca asset/i18n/p5 için (APP_BASE_HREF değil) */
export function launchrpaEmbedAssetRoot(): string | null {
  const rel = readLaunchrpaEmbedRel();
  if (!rel || typeof location === 'undefined') return null;
  return new URL(rel, location.href).href.replace(/\/?$/, '/');
}

/** `assets/...` yollarını gömülü yayında `…/launchrpa-design/browser/assets/...` yapar */
export function embedAssetUrl(relativePath: string): string {
  const p = relativePath.replace(/^\//, '');
  const root = launchrpaEmbedAssetRoot();
  if (root) {
    try {
      return new URL(p, root).href;
    } catch {
      return p;
    }
  }
  return p;
}
