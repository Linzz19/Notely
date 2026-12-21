import React, { useEffect, useMemo, useState } from 'react';
import { Check, Copy, ImageOff, Maximize2, X } from 'lucide-react';
import {
  copyImageToClipboard,
  ensureImagesLoaded,
  extractLocalImageIds,
  getCachedImage,
  subscribeMediaStore,
} from '../utils/mediaStore';
import {
  markdownToHtml,
  resolveMarkdownImageSrc,
  splitMarkdownForPreview,
} from '../utils/templateEngine';

interface RenderedTemplateViewProps {
  content: string;
  highlightVariables?: boolean;
  onNotifyToast?: (message: string, tone?: 'default' | 'error') => void;
}

interface LightboxImage {
  src: string;
  alt: string;
}

export const RenderedTemplateView: React.FC<RenderedTemplateViewProps> = ({
  content,
  highlightVariables = true,
  onNotifyToast,
}) => {
  const [mediaVersion, setMediaVersion] = useState(0);
  const [lightboxImage, setLightboxImage] = useState<LightboxImage | null>(null);
  const [lightboxCopied, setLightboxCopied] = useState(false);

  useEffect(() => {
    return subscribeMediaStore(() => {
      setMediaVersion((v) => v + 1);
    });
  }, []);

  useEffect(() => {
    const ids = extractLocalImageIds(content);
    if (ids.length > 0) {
      void ensureImagesLoaded(ids);
    }
  }, [content]);

  useEffect(() => {
    if (!lightboxImage) return;
    setLightboxCopied(false);
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setLightboxImage(null);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [lightboxImage]);

  const segments = useMemo(() => splitMarkdownForPreview(content), [content]);

  const resolveLocalImage = (id: string): string | null =>
    getCachedImage(id)?.dataUrl ?? null;

  const handleCopyLightboxImage = async () => {
    if (!lightboxImage) return;
    const ok = await copyImageToClipboard(lightboxImage.src);
    if (ok) {
      setLightboxCopied(true);
      onNotifyToast?.('Screenshot copied to clipboard');
      window.setTimeout(() => setLightboxCopied(false), 1800);
    } else {
      onNotifyToast?.('Unable to copy this image to clipboard.', 'error');
    }
  };

  return (
    <div className="template-prose text-slate-800 dark:text-slate-200 space-y-3" data-media-v={mediaVersion}>
      {segments.map((segment, index) => {
        if (segment.type === 'image') {
          return (
            <TemplateImageCard
              key={`img-${index}-${segment.rawSrc}`}
              alt={segment.alt}
              rawSrc={segment.rawSrc}
              resolveLocalImage={resolveLocalImage}
              onZoom={(img) => setLightboxImage(img)}
              onNotifyToast={onNotifyToast}
            />
          );
        }

        const html = markdownToHtml(segment.content, {
          highlightVariables,
          resolveLocalImage,
        });

        return (
          <div
            key={`md-${index}`}
            onClick={(e) => {
              const target = e.target as HTMLElement | null;
              if (target && target.tagName === 'IMG') {
                const imgEl = target as HTMLImageElement;
                if (imgEl.src) {
                  setLightboxImage({
                    src: imgEl.src,
                    alt: imgEl.alt || 'Screenshot',
                  });
                }
              }
            }}
            dangerouslySetInnerHTML={{ __html: html }}
          />
        );
      })}

      {/* Fullscreen Lightbox Modal */}
      {lightboxImage && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={lightboxImage.alt || 'Screenshot preview'}
          className="fixed inset-0 z-[70] flex flex-col items-center justify-center p-4 sm:p-8 bg-black/80 backdrop-blur-xs"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) {
              setLightboxImage(null);
            }
          }}
        >
          <div className="w-full max-w-5xl flex items-center justify-between gap-3 mb-3">
            <span className="text-xs font-medium text-white/90 truncate">
              {lightboxImage.alt || 'Screenshot'}
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleCopyLightboxImage}
                className="flex items-center gap-1.5 h-8 px-3 rounded-md bg-white/15 hover:bg-white/25 text-white text-xs font-medium transition-colors"
              >
                {lightboxCopied ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Copied Image</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy Image</span>
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => setLightboxImage(null)}
                aria-label="Close image preview"
                className="h-8 w-8 flex items-center justify-center rounded-md bg-white/15 hover:bg-white/25 text-white transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
          <img
            src={lightboxImage.src}
            alt={lightboxImage.alt}
            referrerPolicy="no-referrer"
            className="max-h-[82vh] max-w-full object-contain rounded-lg border border-white/15 shadow-2xl bg-slate-950/40"
          />
        </div>
      )}
    </div>
  );
};

interface TemplateImageCardProps {
  alt: string;
  rawSrc: string;
  resolveLocalImage: (id: string) => string | null;
  onZoom: (img: LightboxImage) => void;
  onNotifyToast?: (message: string, tone?: 'default' | 'error') => void;
}

const TemplateImageCard: React.FC<TemplateImageCardProps> = ({
  alt,
  rawSrc,
  resolveLocalImage,
  onZoom,
  onNotifyToast,
}) => {
  const [hasLoadError, setHasLoadError] = useState(false);
  const [copied, setCopied] = useState(false);

  const resolved = resolveMarkdownImageSrc(rawSrc, resolveLocalImage);

  useEffect(() => {
    setHasLoadError(false);
  }, [rawSrc, resolved.status === 'ok' ? resolved.src : '']);

  const captionText = alt.trim();
  const displayAlt = captionText || 'Screenshot';

  if (resolved.status === 'missing-local') {
    return (
      <figure className="my-3 rounded-lg border border-dashed border-[var(--surface-border-strong)] bg-[var(--surface-subtle)] px-4 py-3.5 flex items-center gap-3">
        <div className="h-9 w-9 rounded-md bg-[var(--surface-frame)] border border-[var(--surface-border)] flex items-center justify-center text-slate-400 dark:text-slate-500 shrink-0">
          <ImageOff className="w-4 h-4" />
        </div>
        <div className="min-w-0">
          <div className="text-xs font-semibold text-slate-700 dark:text-slate-200 truncate">
            {displayAlt}
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug mt-0.5">
            Local screenshot not found on this device. Import a JSON backup from the original device or paste it again.
          </p>
        </div>
      </figure>
    );
  }

  if (resolved.status === 'invalid' || hasLoadError) {
    return (
      <figure className="my-3 rounded-lg border border-dashed border-[var(--surface-border-strong)] bg-[var(--surface-subtle)] px-4 py-3.5 flex items-center gap-3">
        <div className="h-9 w-9 rounded-md bg-[var(--surface-frame)] border border-[var(--surface-border)] flex items-center justify-center text-slate-400 dark:text-slate-500 shrink-0">
          <ImageOff className="w-4 h-4" />
        </div>
        <div className="min-w-0">
          <div className="text-xs font-semibold text-slate-700 dark:text-slate-200 truncate">
            {displayAlt}
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug mt-0.5">
            Unable to load image. Verify the HTTPS URL is publicly accessible or paste the screenshot directly.
          </p>
        </div>
      </figure>
    );
  }

  const handleCopyImage = async (e: React.MouseEvent) => {
    e.stopPropagation();
    const ok = await copyImageToClipboard(resolved.src);
    if (ok) {
      setCopied(true);
      onNotifyToast?.('Screenshot copied to clipboard');
      window.setTimeout(() => setCopied(false), 1800);
    } else {
      onNotifyToast?.('Could not copy image to clipboard.', 'error');
    }
  };

  return (
    <figure className="group relative my-3 inline-block max-w-full rounded-lg border border-[var(--surface-border)] bg-[var(--surface-subtle)] overflow-hidden">
      <div className="relative">
        <img
          src={resolved.src}
          alt={displayAlt}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setHasLoadError(true)}
          onClick={() => onZoom({ src: resolved.src, alt: displayAlt })}
          className="block max-h-[420px] max-w-full w-auto h-auto object-contain cursor-zoom-in"
        />

        {/* High-contrast hover / focus-within action toolbar */}
        <div className="absolute top-2 right-2 flex items-center gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
          <button
            type="button"
            onClick={handleCopyImage}
            title="Copy screenshot image to clipboard"
            className="flex items-center gap-1 h-7 px-2.5 rounded-md bg-slate-900/80 hover:bg-slate-900/95 text-white text-[11px] font-medium shadow-sm backdrop-blur-xs transition-colors"
          >
            {copied ? (
              <>
                <Check className="w-3 h-3 text-emerald-400" />
                <span>Copied</span>
              </>
            ) : (
              <>
                <Copy className="w-3 h-3" />
                <span>Copy Image</span>
              </>
            )}
          </button>
          <button
            type="button"
            onClick={() => onZoom({ src: resolved.src, alt: displayAlt })}
            title="View full size"
            aria-label="View screenshot full size"
            className="h-7 w-7 flex items-center justify-center rounded-md bg-slate-900/80 hover:bg-slate-900/95 text-white shadow-sm backdrop-blur-xs transition-colors"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {captionText && captionText.toLowerCase() !== 'screenshot' && (
        <figcaption className="px-3 py-1.5 border-t border-[var(--surface-border)] text-[11px] text-slate-500 dark:text-slate-400 bg-[var(--surface-sidebar)] truncate">
          {captionText}
        </figcaption>
      )}
    </figure>
  );
};
