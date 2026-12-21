import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bold,
  Braces,
  Check,
  Code,
  Copy,
  CopyPlus,
  FileCode2,
  Heading2,
  Heading3,
  History,
  ImagePlus,
  Italic,
  Lightbulb,
  Link2,
  List,
  ListOrdered,
  Pin,
  Plus,
  Quote,
  Trash2,
  Underline,
  Upload,
  X,
} from 'lucide-react';
import {
  CopyFormat,
  InspectorViewMode,
  SnippetTemplate,
  TemplateCategory,
} from '../types/workspace';
import { saveLocalImage } from '../utils/mediaStore';
import { extractVariables } from '../utils/templateEngine';
import {
  generateTemplateSuggestions,
  isUntitled,
  normalizeComparisonKey,
  TemplateSuggestionResult,
} from '../utils/templateSuggestions';
import { GhostTagInput } from './GhostTagInput';
import { RenderedTemplateView } from './RenderedTemplateView';
import { SuggestionStrip } from './SuggestionStrip';

interface TemplateInspectorProps {
  template: SnippetTemplate | null;
  tabName: string;
  categories: TemplateCategory[];
  templatesInTab: SnippetTemplate[];
  availableTags: string[];
  viewMode: InspectorViewMode;
  copiedFormat: CopyFormat | null;
  onChangeViewMode: (mode: InspectorViewMode) => void;
  onUpdateTemplate: (
    templateId: string,
    patch: Partial<Pick<SnippetTemplate, 'title' | 'content' | 'categoryId' | 'tags'>>
  ) => void;
  onTogglePinTemplate: (templateId: string) => void;
  onDuplicateTemplate: (template: SnippetTemplate) => void;
  onDeleteTemplate: (templateId: string) => void;
  onCopyTemplate: (template: SnippetTemplate, format: CopyFormat) => void;
  onCreateCategoryInline: (name: string) => string;
  onCreateTemplate: () => void;
  onOpenCommandPalette: () => void;
  onOpenHistory: () => void;
  onEditorFocus?: (templateId: string) => void;
  onEditorBlur: () => void;
  onBackToListMobile: () => void;
  onNotifyToast?: (message: string, tone?: 'default' | 'error') => void;
  externalSyncVersion?: number;
}

export const TemplateInspector: React.FC<TemplateInspectorProps> = ({
  template,
  tabName,
  categories,
  templatesInTab,
  availableTags,
  viewMode,
  copiedFormat,
  onChangeViewMode,
  onUpdateTemplate,
  onTogglePinTemplate,
  onDuplicateTemplate,
  onDeleteTemplate,
  onCopyTemplate,
  onCreateCategoryInline,
  onCreateTemplate,
  onOpenCommandPalette,
  onOpenHistory,
  onEditorFocus,
  onEditorBlur,
  onBackToListMobile,
  onNotifyToast,
  externalSyncVersion = 0,
}) => {
  const [tagInput, setTagInput] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [isAddingInlineCat, setIsAddingInlineCat] = useState(false);
  const [inlineCatName, setInlineCatName] = useState('');
  const [suggestionResult, setSuggestionResult] =
    useState<TemplateSuggestionResult | null>(null);
  const [titleVariantIndex, setTitleVariantIndex] = useState(0);
  const [draftContent, setDraftContent] = useState(() => template?.content ?? '');
  const [draftTitle, setDraftTitle] = useState(() => template?.title ?? '');
  const [isImagePopoverOpen, setIsImagePopoverOpen] = useState(false);
  const [imageUrlInput, setImageUrlInput] = useState('');
  const [imageCaptionInput, setImageCaptionInput] = useState('');
  const [imageUrlError, setImageUrlError] = useState<string | null>(null);
  const [isDraggingImage, setIsDraggingImage] = useState(false);
  const [isSavingImage, setIsSavingImage] = useState(false);

  const lastSuggestedContentRef = useRef<string | null>(null);
  const prevTemplateIdRef = useRef<string | null>(null);
  const prevShowEditorRef = useRef<boolean>(false);
  const prevExternalSyncVersionRef = useRef<number>(externalSyncVersion);
  const dragDepthRef = useRef<number>(0);

  const titleInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const imageFileInputRef = useRef<HTMLInputElement>(null);
  const imagePopoverRef = useRef<HTMLDivElement>(null);

  const showEditor = viewMode === 'edit' || viewMode === 'split';
  const showPreview = viewMode === 'preview' || viewMode === 'split';

  useEffect(() => {
    setConfirmDelete(false);
    setTagInput('');
    setIsAddingInlineCat(false);
    setInlineCatName('');
    setSuggestionResult(null);
    setTitleVariantIndex(0);
    setIsImagePopoverOpen(false);
    setImageUrlInput('');
    setImageCaptionInput('');
    setImageUrlError(null);
    setIsDraggingImage(false);
    dragDepthRef.current = 0;
    lastSuggestedContentRef.current = null;
  }, [template?.id, tabName]);

  useEffect(() => {
    if (!isImagePopoverOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (
        imagePopoverRef.current &&
        !imagePopoverRef.current.contains(e.target as Node)
      ) {
        setIsImagePopoverOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsImagePopoverOpen(false);
      }
    };
    window.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleKey);
    };
  }, [isImagePopoverOpen]);

  // Keep DOM-owned inputs in sync ONLY on template switch, editor mount, or
  // explicit external updates (Version History restore, backup import, remote
  // cloud merge) — NEVER during active local typing/pasting/backspacing.
  useLayoutEffect(() => {
    const nextId = template?.id ?? null;
    const nextContent = template?.content ?? '';
    const nextTitle = template?.title ?? '';

    const switchedTemplate = prevTemplateIdRef.current !== nextId;
    const editorJustMounted = showEditor && !prevShowEditorRef.current;
    const externalSyncChanged =
      prevExternalSyncVersionRef.current !== externalSyncVersion;

    prevTemplateIdRef.current = nextId;
    prevShowEditorRef.current = showEditor;
    prevExternalSyncVersionRef.current = externalSyncVersion;

    if (!switchedTemplate && !editorJustMounted && !externalSyncChanged) {
      return;
    }

    const textareaEl = textareaRef.current;
    const isTextareaFocused =
      textareaEl !== null && document.activeElement === textareaEl;

    if (switchedTemplate || editorJustMounted || !isTextareaFocused) {
      if (textareaEl && textareaEl.value !== nextContent) {
        textareaEl.value = nextContent;
      }
      setDraftContent(nextContent);
    }

    const titleEl = titleInputRef.current;
    const isTitleFocused =
      titleEl !== null && document.activeElement === titleEl;

    if (switchedTemplate || editorJustMounted || !isTitleFocused) {
      if (titleEl && titleEl.value !== nextTitle) {
        titleEl.value = nextTitle;
      }
      setDraftTitle(nextTitle);
    }
  }, [template?.id, template?.content, template?.title, showEditor, externalSyncVersion]);

  const detectedVariables = useMemo(
    () => (template ? extractVariables(draftContent) : []),
    [template?.id, draftContent]
  );

  if (!template) {
    return (
      <main className="flex-1 min-w-0 h-full hidden md:flex flex-col items-center justify-center p-8 bg-[var(--surface-subtle)] text-center">
        <div className="max-w-sm space-y-3">
          <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
            Select a template to preview or edit
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 leading-relaxed">
            Choose any snippet from the list, create a new template in{' '}
            <span className="font-medium text-slate-700 dark:text-slate-200">{tabName}</span>,
            or press <kbd className="font-mono text-xs px-1.5 py-0.5 rounded bg-[var(--surface-frame)] border border-[var(--surface-border)]">Ctrl+K</kbd> to jump anywhere.
          </p>
          <div className="pt-2 flex items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={onCreateTemplate}
              className="px-4 py-2 rounded-md bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] text-xs font-semibold transition-colors"
            >
              Create Template
            </button>
            <button
              type="button"
              onClick={onOpenCommandPalette}
              className="px-4 py-2 rounded-md border border-[var(--surface-border)] bg-[var(--surface-panel)] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-[var(--surface-hover)] transition-colors"
            >
              Open Command Palette
            </button>
          </div>
        </div>
      </main>
    );
  }

  const activeCategoryName =
    categories.find((c) => c.id === template.categoryId)?.name || 'Unassigned';

  const insertFormatting = (
    prefix: string,
    suffix: string,
    placeholder: string,
    selectInserted = true
  ) => {
    const el = textareaRef.current;
    if (!el) return;

    const start = el.selectionStart;
    const end = el.selectionEnd;
    const current = el.value;
    const hasSelection = end > start;

    // Smart toggle-off when clicking Bold / Italic / Underline / Code again on already-wrapped text
    const isToggleable =
      hasSelection &&
      suffix.length > 0 &&
      (prefix === '**' || prefix === '*' || prefix === '<u>' || prefix === '`');

    if (isToggleable) {
      let isWrappedOutside =
        start >= prefix.length &&
        current.slice(start - prefix.length, start) === prefix &&
        current.slice(end, end + suffix.length) === suffix;

      // Distinguish single *italic* from **bold** so clicking Italic on **bold** wraps to ***bold italic***
      if (isWrappedOutside && prefix === '*' && suffix === '*') {
        let beforeStars = 0;
        while (start - 1 - beforeStars >= 0 && current[start - 1 - beforeStars] === '*') {
          beforeStars++;
        }
        let afterStars = 0;
        while (end + afterStars < current.length && current[end + afterStars] === '*') {
          afterStars++;
        }
        isWrappedOutside = beforeStars % 2 === 1 && afterStars % 2 === 1;
      }

      if (isWrappedOutside) {
        const selectedText = current.slice(start, end);
        const nextContent =
          current.slice(0, start - prefix.length) +
          selectedText +
          current.slice(end + suffix.length);
        el.value = nextContent;
        setDraftContent(nextContent);
        onUpdateTemplate(template.id, { content: nextContent });
        el.focus();
        el.setSelectionRange(
          start - prefix.length,
          start - prefix.length + selectedText.length
        );
        return;
      }
    }

    const selected = current.slice(start, end) || placeholder;
    const nextContent =
      current.slice(0, start) + prefix + selected + suffix + current.slice(end);

    el.value = nextContent;
    setDraftContent(nextContent);
    onUpdateTemplate(template.id, { content: nextContent });

    el.focus();
    if (selectInserted) {
      el.setSelectionRange(
        start + prefix.length,
        start + prefix.length + selected.length
      );
    } else {
      const cursor = start + prefix.length + selected.length + suffix.length;
      el.setSelectionRange(cursor, cursor);
    }
  };

  const insertLinePrefix = (linePrefix: string) => {
    const el = textareaRef.current;
    if (!el) return;

    const start = el.selectionStart;
    const end = el.selectionEnd;
    const current = el.value;

    const lineStart = current.lastIndexOf('\n', start - 1) + 1;
    const nextNewline = current.indexOf('\n', end);
    const lineEnd = nextNewline === -1 ? current.length : nextNewline;

    const block = current.slice(lineStart, lineEnd);
    const updatedBlock = block
      .split('\n')
      .map((line) => (line.startsWith(linePrefix) ? line : `${linePrefix}${line}`))
      .join('\n');

    const nextContent =
      current.slice(0, lineStart) + updatedBlock + current.slice(lineEnd);
    el.value = nextContent;
    setDraftContent(nextContent);
    onUpdateTemplate(template.id, { content: nextContent });

    el.focus();
    el.setSelectionRange(lineStart, lineStart + updatedBlock.length);
  };

  const insertImageMarkdownAtCursor = (markdownLines: string[]) => {
    if (markdownLines.length === 0) return;
    const el = textareaRef.current;
    const joined = markdownLines.join('\n');

    if (!el) {
      const nextContent = draftContent.trim()
        ? `${draftContent.replace(/\s+$/, '')}\n\n${joined}\n`
        : `${joined}\n`;
      setDraftContent(nextContent);
      onUpdateTemplate(template.id, { content: nextContent });
      return;
    }

    const start = el.selectionStart ?? el.value.length;
    const end = el.selectionEnd ?? el.value.length;
    const current = el.value;
    const before = current.slice(0, start);
    const after = current.slice(end);
    const leadingBreak = before.length > 0 && !before.endsWith('\n') ? '\n' : '';
    const trailingBreak = after.length > 0 && !after.startsWith('\n') ? '\n' : '';
    const inserted = `${leadingBreak}${joined}${trailingBreak}`;
    const nextContent = before + inserted + after;

    el.value = nextContent;
    setDraftContent(nextContent);
    onUpdateTemplate(template.id, { content: nextContent });

    const cursor = start + inserted.length;
    el.focus();
    el.setSelectionRange(cursor, cursor);
  };

  const deriveImageCaption = (file: Blob, fallback = 'Screenshot'): string => {
    if ('name' in file && typeof (file as File).name === 'string') {
      const base = (file as File).name
        .replace(/\.[^.]+$/, '')
        .replace(/[\[\]()\r\n]+/g, ' ')
        .trim();
      if (base && !/^image$/i.test(base)) {
        return base.slice(0, 60);
      }
    }
    return fallback;
  };

  const handleInsertImageBlobs = async (files: Blob[], isClipboardPaste = false) => {
    const validImages = files.filter((file) => {
      const type = (file.type || '').toLowerCase();
      return (
        type === 'image/png' ||
        type === 'image/jpeg' ||
        type === 'image/jpg' ||
        type === 'image/webp' ||
        type === 'image/gif'
      );
    });

    if (validImages.length === 0) {
      onNotifyToast?.('Only PNG, JPEG, WebP, or GIF images can be inserted.', 'error');
      return;
    }

    setIsSavingImage(true);
    const insertedMarkdown: string[] = [];
    let firstError: string | null = null;

    try {
      for (const file of validImages) {
        try {
          const asset = await saveLocalImage(file);
          const caption = isClipboardPaste
            ? 'Screenshot'
            : deriveImageCaption(file, 'Screenshot');
          insertedMarkdown.push(`![${caption}](local-img://${asset.id})`);
        } catch (err) {
          if (!firstError) {
            firstError =
              err instanceof Error ? err.message : 'Unable to save screenshot.';
          }
        }
      }

      if (insertedMarkdown.length > 0) {
        insertImageMarkdownAtCursor(insertedMarkdown);
        onNotifyToast?.(
          insertedMarkdown.length === 1
            ? 'Screenshot inserted into template'
            : `Inserted ${insertedMarkdown.length} screenshots`
        );
      } else if (firstError) {
        onNotifyToast?.(firstError, 'error');
      }
    } finally {
      setIsSavingImage(false);
    }
  };

  const handleInsertImageUrlSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedUrl = imageUrlInput.trim();
    if (!/^https?:\/\/\S+$/i.test(cleanedUrl)) {
      setImageUrlError('Enter a valid image URL starting with https:// or http://');
      return;
    }
    const cleanCaption =
      imageCaptionInput
        .replace(/[\[\]()\r\n]+/g, ' ')
        .trim() || 'Screenshot';

    insertImageMarkdownAtCursor([`![${cleanCaption}](${cleanedUrl})`]);
    setImageUrlInput('');
    setImageCaptionInput('');
    setImageUrlError(null);
    setIsImagePopoverOpen(false);
    onNotifyToast?.('Image URL inserted into template');
  };

  const handleAddTag = (raw: string) => {
    const cleaned = raw
      .split(',')
      .map((t) => t.trim().toLowerCase().replace(/^#+/, ''))
      .filter(Boolean);
    if (cleaned.length === 0) return;
    const merged = Array.from(new Set([...template.tags, ...cleaned]));
    onUpdateTemplate(template.id, { tags: merged });
    setTagInput('');
  };

  const handleRemoveTag = (tagToRemove: string) => {
    onUpdateTemplate(template.id, {
      tags: template.tags.filter((t) => t !== tagToRemove),
    });
  };

  const handleInlineCategorySubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = inlineCatName.trim();
    if (trimmed) {
      const newCatId = onCreateCategoryInline(trimmed);
      onUpdateTemplate(template.id, { categoryId: newCatId });
    }
    setInlineCatName('');
    setIsAddingInlineCat(false);
  };

  const runLocalSuggester = () => {
    const next = generateTemplateSuggestions({
      template: { ...template, title: draftTitle, content: draftContent },
      categories,
      templatesInTab,
      availableTags,
    });
    lastSuggestedContentRef.current = draftContent;
    setSuggestionResult(next);
    setTitleVariantIndex(0);
  };

  const handleToggleSuggest = () => {
    if (
      suggestionResult !== null &&
      lastSuggestedContentRef.current === draftContent
    ) {
      setSuggestionResult(null);
      return;
    }
    runLocalSuggester();
  };

  const handleRefreshSuggestions = () => {
    const next = generateTemplateSuggestions({
      template: { ...template, title: draftTitle, content: draftContent },
      categories,
      templatesInTab,
      availableTags,
    });
    const sameTitles =
      suggestionResult !== null &&
      next.titles.length > 1 &&
      suggestionResult.titles.length === next.titles.length &&
      suggestionResult.titles.every((t, idx) => t === next.titles[idx]);

    lastSuggestedContentRef.current = draftContent;
    setSuggestionResult(next);
    setTitleVariantIndex((prev) => (sameTitles ? prev + 1 : 0));
  };

  const handleApplySuggestedTitle = (title: string) => {
    if (titleInputRef.current) {
      titleInputRef.current.value = title;
    }
    setDraftTitle(title);
    onUpdateTemplate(template.id, { title });
  };

  const handleApplySuggestedExistingCategory = (categoryId: string) => {
    onUpdateTemplate(template.id, { categoryId });
  };

  const handleCreateAndApplySuggestedCategory = (categoryName: string) => {
    const existing = categories.find(
      (c) => normalizeComparisonKey(c.name) === normalizeComparisonKey(categoryName)
    );
    const targetId = existing ? existing.id : onCreateCategoryInline(categoryName);
    if (targetId) {
      onUpdateTemplate(template.id, { categoryId: targetId });
    }
  };

  const handleApplySuggestedTag = (tag: string) => {
    const clean = tag.trim().toLowerCase().replace(/^#+/, '');
    if (!clean) return;
    const key = normalizeComparisonKey(clean);
    const alreadyExists = template.tags.some(
      (existing) => normalizeComparisonKey(existing) === key
    );
    if (alreadyExists) return;
    onUpdateTemplate(template.id, { tags: [...template.tags, clean] });
  };

  const handleApplyAllSuggestions = () => {
    if (!suggestionResult || suggestionResult.status !== 'ready') return;
    const patch: Partial<Pick<SnippetTemplate, 'title' | 'categoryId' | 'tags'>> = {};

    // Apply short title only if the template is still untitled
    if (isUntitled(draftTitle) && suggestionResult.titles.length > 0) {
      const nextTitle =
        suggestionResult.titles[titleVariantIndex % suggestionResult.titles.length];
      patch.title = nextTitle;
      if (titleInputRef.current) {
        titleInputRef.current.value = nextTitle;
      }
      setDraftTitle(nextTitle);
    }

    // Assign top suggested category only if template is currently unassigned
    if (!template.categoryId && suggestionResult.categories.length > 0) {
      const topCat = suggestionResult.categories[0];
      if (topCat.kind === 'existing' && topCat.id) {
        patch.categoryId = topCat.id;
      } else {
        const existing = categories.find(
          (c) =>
            normalizeComparisonKey(c.name) === normalizeComparisonKey(topCat.name)
        );
        const createdId = existing
          ? existing.id
          : onCreateCategoryInline(topCat.name);
        if (createdId) {
          patch.categoryId = createdId;
        }
      }
    }

    // Merge all non-duplicate suggested tags
    const currentKeys = new Set(
      template.tags.map((t) => normalizeComparisonKey(t))
    );
    const nextTags = [...template.tags];
    for (const item of suggestionResult.tags) {
      const key = normalizeComparisonKey(item.tag);
      if (!currentKeys.has(key)) {
        currentKeys.add(key);
        nextTags.push(item.tag);
      }
    }
    if (nextTags.length > template.tags.length) {
      patch.tags = nextTags;
    }

    if (Object.keys(patch).length > 0) {
      onUpdateTemplate(template.id, patch);
    }
  };

  const updatedLabel = new Date(template.updatedAt).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  });

  return (
    <main className="flex-1 min-w-0 h-full flex flex-col bg-[var(--surface-panel)]">
      {/* Top Action Toolbar */}
      <div className="px-4 py-2.5 border-b border-[var(--surface-border)] flex flex-wrap items-center justify-between gap-3 bg-[var(--surface-sidebar)]">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={onBackToListMobile}
            aria-label="Back to template list"
            className="md:hidden p-1.5 -ml-1 rounded-md text-slate-600 dark:text-slate-300 hover:bg-[var(--surface-hover)]"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>

          {/* Segmented Mode Control */}
          <div className="flex items-center p-0.5 rounded-md bg-[var(--surface-frame)] border border-[var(--surface-border)]">
            {(['preview', 'split', 'edit'] as InspectorViewMode[]).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => {
                  onEditorBlur();
                  onChangeViewMode(mode);
                }}
                className={`px-2.5 py-1 text-xs font-medium rounded capitalize transition-colors whitespace-nowrap ${
                  viewMode === mode
                    ? 'bg-[var(--surface-elevated)] text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                } ${mode === 'split' ? 'hidden xl:inline-flex' : ''}`}
              >
                {mode}
              </button>
            ))}
          </div>

          <span className="hidden sm:inline text-xs text-slate-400 dark:text-slate-500 truncate">
            {tabName} / {activeCategoryName}
          </span>
        </div>

        {/* Copy & Management Actions */}
        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            onClick={() => onCopyTemplate(template, 'rich')}
            className={`flex items-center gap-1.5 h-8 px-3 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              copiedFormat === 'rich'
                ? 'bg-emerald-600 text-white'
                : 'bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)]'
            }`}
          >
            {copiedFormat === 'rich' ? (
              <>
                <Check className="w-3.5 h-3.5" />
                <span>Copied Formatted</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                <span>
                  {detectedVariables.length > 0 ? 'Fill & Copy Formatted' : 'Copy Formatted'}
                </span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => onCopyTemplate(template, 'plain')}
            title="Copy stripped plain text"
            className={`flex items-center gap-1 h-8 px-2.5 rounded-md border text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              copiedFormat === 'plain'
                ? 'border-emerald-600 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                : 'border-[var(--surface-border)] bg-[var(--surface-elevated)] text-slate-700 dark:text-slate-200 hover:bg-[var(--surface-hover)]'
            }`}
          >
            {copiedFormat === 'plain' ? (
              <Check className="w-3.5 h-3.5" />
            ) : (
              <Copy className="w-3.5 h-3.5 opacity-70" />
            )}
            <span>Plain</span>
          </button>

          <button
            type="button"
            onClick={() => onCopyTemplate(template, 'markdown')}
            title="Copy raw Markdown source"
            className={`flex items-center gap-1 h-8 px-2.5 rounded-md border text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              copiedFormat === 'markdown'
                ? 'border-emerald-600 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                : 'border-[var(--surface-border)] bg-[var(--surface-elevated)] text-slate-700 dark:text-slate-200 hover:bg-[var(--surface-hover)]'
            }`}
          >
            {copiedFormat === 'markdown' ? (
              <Check className="w-3.5 h-3.5" />
            ) : (
              <FileCode2 className="w-3.5 h-3.5 opacity-70" />
            )}
            <span>MD</span>
          </button>

          <div className="h-4 w-px bg-[var(--surface-border)] mx-0.5" />

          <button
            type="button"
            onClick={() => onTogglePinTemplate(template.id)}
            title={template.isPinned ? 'Unpin template' : 'Pin template to top'}
            aria-label={template.isPinned ? 'Unpin template' : 'Pin template'}
            aria-pressed={Boolean(template.isPinned)}
            className={`h-8 w-8 flex items-center justify-center rounded-md transition-colors ${
              template.isPinned
                ? 'bg-[var(--accent-soft)] text-[var(--accent)] hover:bg-[var(--accent-soft-strong)]'
                : 'text-slate-600 dark:text-slate-300 hover:bg-[var(--surface-hover)] hover:text-[var(--accent)]'
            }`}
          >
            <Pin
              className={`w-3.5 h-3.5 ${
                template.isPinned ? 'fill-current rotate-45' : ''
              }`}
            />
          </button>

          <button
            type="button"
            onClick={() => {
              onEditorBlur();
              onOpenHistory();
            }}
            title="View & restore last 3 saved content versions"
            aria-label="Template version history"
            className="flex items-center gap-1 h-8 px-2 rounded-md text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-[var(--surface-hover)] hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            <History className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">History</span>
            {(template.history?.length ?? 0) > 0 && (
              <span className="font-mono text-[11px] tabular-nums text-[var(--accent)]">
                {template.history?.length}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => onDuplicateTemplate(template)}
            title="Duplicate template"
            aria-label="Duplicate template"
            className="h-8 w-8 flex items-center justify-center rounded-md text-slate-600 dark:text-slate-300 hover:bg-[var(--surface-hover)] transition-colors"
          >
            <CopyPlus className="w-3.5 h-3.5" />
          </button>

          {confirmDelete ? (
            <div className="flex items-center gap-1 pl-1">
              <button
                type="button"
                onClick={() => onDeleteTemplate(template.id)}
                className="h-8 px-2.5 rounded-md bg-red-600 hover:bg-red-700 text-white text-xs font-semibold transition-colors whitespace-nowrap"
              >
                Confirm Delete
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="h-8 px-2 rounded-md text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-white/10"
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              title="Delete template"
              aria-label="Delete template"
              className="h-8 w-8 flex items-center justify-center rounded-md text-slate-500 hover:text-red-600 dark:text-slate-400 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Main Content Area (Preview, Split, or Edit) */}
      <div
        className={`flex-1 min-h-0 flex ${
          viewMode === 'split' ? 'divide-x divide-[var(--surface-border)]' : ''
        }`}
      >
        {/* Editor Column */}
        {showEditor && (
          <div className="flex-1 min-w-0 flex flex-col h-full overflow-hidden">
            {/* Title, Category & Tag Metadata Inputs */}
            <div className="p-4 border-b border-[var(--surface-border)] space-y-3">
              <input
                ref={titleInputRef}
                type="text"
                onFocus={() => onEditorFocus?.(template.id)}
                onBlur={onEditorBlur}
                onChange={(e) => {
                  const nextTitle = e.target.value;
                  setDraftTitle(nextTitle);
                  onUpdateTemplate(template.id, { title: nextTitle });
                }}
                placeholder="Template title..."
                aria-label="Template title"
                className="w-full font-display text-lg font-semibold bg-transparent text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
              />

              <div className="flex flex-wrap items-center gap-3">
                {/* Category Selector */}
                <div className="flex items-center gap-1.5">
                  <label
                    htmlFor="template-category-select"
                    className="text-xs font-medium text-slate-500 dark:text-slate-400"
                  >
                    Category
                  </label>
                  {isAddingInlineCat ? (
                    <form
                      onSubmit={handleInlineCategorySubmit}
                      className="flex items-center gap-1"
                    >
                      <input
                        type="text"
                        autoFocus
                        value={inlineCatName}
                        onChange={(e) => setInlineCatName(e.target.value)}
                        placeholder="New category..."
                        className="w-32 h-7 px-2 text-xs bg-[var(--surface-input)] border border-[var(--accent)] rounded text-slate-900 dark:text-slate-100 focus:outline-none"
                      />
                      <button
                        type="submit"
                        aria-label="Confirm category"
                        className="p-1 text-[var(--accent)]"
                      >
                        <Check className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setIsAddingInlineCat(false)}
                        aria-label="Cancel category"
                        className="p-1 text-slate-400"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </form>
                  ) : (
                    <div className="flex items-center gap-1">
                      <select
                        id="template-category-select"
                        value={template.categoryId}
                        onChange={(e) =>
                          onUpdateTemplate(template.id, {
                            categoryId: e.target.value,
                          })
                        }
                        className="h-7 px-2 text-xs font-medium bg-[var(--surface-input)] border border-[var(--surface-border)] rounded text-slate-800 dark:text-slate-200 focus:outline-none focus:border-[var(--accent)]"
                      >
                        <option value="">Unassigned</option>
                        {categories.map((cat) => (
                          <option key={cat.id} value={cat.id}>
                            {cat.name}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => setIsAddingInlineCat(true)}
                        title="Create new category"
                        className="h-7 px-1.5 rounded border border-[var(--surface-border)] text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-[var(--surface-hover)]"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>

                {/* Tags Editor */}
                <div className="flex-1 min-w-[200px] flex items-center flex-wrap gap-1.5">
                  <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    Tags
                  </span>
                  {template.tags.map((tag) => (
                    <span
                      key={tag}
                      className="inline-flex items-center gap-1 text-xs text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-[#2A2A2F] px-2 py-0.5 rounded"
                    >
                      <span>#{tag}</span>
                      <button
                        type="button"
                        onClick={() => handleRemoveTag(tag)}
                        aria-label={`Remove tag ${tag}`}
                        className="text-slate-400 hover:text-red-500"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                  <GhostTagInput
                    value={tagInput}
                    onChange={setTagInput}
                    suggestions={availableTags}
                    excludeTags={template.tags}
                    allowCommaSeparated
                    placeholder="+ Add tag (Enter)"
                    ariaLabel="Add tag"
                    containerClassName="min-w-[140px] flex-1 max-w-[260px] h-7"
                    paddingClassName="px-1.5"
                    inputTextClassName="text-slate-800 dark:text-slate-200 placeholder:text-slate-400"
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ',') {
                        e.preventDefault();
                        handleAddTag(tagInput);
                      } else if (
                        e.key === 'Backspace' &&
                        !tagInput &&
                        template.tags.length > 0
                      ) {
                        handleRemoveTag(template.tags[template.tags.length - 1]);
                      }
                    }}
                    onBlur={() => {
                      if (tagInput.trim()) handleAddTag(tagInput);
                    }}
                  />
                </div>
              </div>
            </div>

            {/* On-Demand Local Smart Suggestions Strip */}
            {suggestionResult && (
              <SuggestionStrip
                result={suggestionResult}
                currentTitle={draftTitle}
                currentCategoryId={template.categoryId}
                currentTags={template.tags}
                categories={categories}
                titleVariantIndex={titleVariantIndex}
                onApplyTitle={handleApplySuggestedTitle}
                onApplyExistingCategory={handleApplySuggestedExistingCategory}
                onCreateAndApplyCategory={handleCreateAndApplySuggestedCategory}
                onApplyTag={handleApplySuggestedTag}
                onApplyAll={handleApplyAllSuggestions}
                onRefresh={handleRefreshSuggestions}
                onDismiss={() => setSuggestionResult(null)}
              />
            )}

            {/* Formatting Toolbar */}
            <div className="px-3 py-1.5 border-b border-[var(--surface-border)] bg-[var(--surface-sidebar)] flex items-center flex-wrap gap-1">
              <ToolbarButton
                icon={<Heading2 className="w-3.5 h-3.5" />}
                label="Heading 2"
                onClick={() => insertLinePrefix('## ')}
              />
              <ToolbarButton
                icon={<Heading3 className="w-3.5 h-3.5" />}
                label="Heading 3"
                onClick={() => insertLinePrefix('### ')}
              />
              <div className="h-4 w-px bg-[var(--surface-border)] mx-0.5" />
              <ToolbarButton
                icon={<Bold className="w-3.5 h-3.5" />}
                label="Bold (Ctrl+B)"
                onClick={() => insertFormatting('**', '**', 'bold text')}
              />
              <ToolbarButton
                icon={<Italic className="w-3.5 h-3.5" />}
                label="Italic (Ctrl+I)"
                onClick={() => insertFormatting('*', '*', 'italic text')}
              />
              <ToolbarButton
                icon={<Underline className="w-3.5 h-3.5" />}
                label="Underline (Ctrl+U)"
                onClick={() => insertFormatting('<u>', '</u>', 'underlined text')}
              />
              <ToolbarButton
                icon={<Link2 className="w-3.5 h-3.5" />}
                label="Link"
                onClick={() =>
                  insertFormatting('[', '](https://example.com)', 'link label')
                }
              />

              {/* Insert Screenshot / Image Popover */}
              <div className="relative" ref={imagePopoverRef}>
                <button
                  type="button"
                  onClick={() => {
                    setImageUrlError(null);
                    setIsImagePopoverOpen((open) => !open);
                  }}
                  title="Insert screenshot or image (Upload, URL, Ctrl+V paste, or Drag & Drop)"
                  aria-label="Insert screenshot or image"
                  aria-expanded={isImagePopoverOpen}
                  className={`h-7 px-1.5 flex items-center gap-1 rounded text-xs font-medium transition-colors ${
                    isImagePopoverOpen
                      ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-white/10 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <ImagePlus className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Image</span>
                </button>

                <input
                  ref={imageFileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    const fileList = e.target.files ? Array.from(e.target.files) : [];
                    e.target.value = '';
                    if (fileList.length > 0) {
                      setIsImagePopoverOpen(false);
                      void handleInsertImageBlobs(fileList, false);
                    }
                  }}
                />

                {isImagePopoverOpen && (
                  <div className="absolute left-0 top-full mt-1.5 z-40 w-72 rounded-lg border border-[var(--surface-border)] bg-[var(--surface-elevated)] shadow-lg p-3 space-y-3">
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                        Add Screenshot or Image
                      </div>
                      <button
                        type="button"
                        disabled={isSavingImage}
                        onClick={() => imageFileInputRef.current?.click()}
                        className="w-full h-8 px-3 rounded-md border border-[var(--surface-border)] bg-[var(--surface-subtle)] hover:bg-[var(--surface-hover)] text-xs font-medium text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        <span>{isSavingImage ? 'Saving image...' : 'Upload Image File'}</span>
                      </button>
                    </div>

                    <div className="border-t border-[var(--surface-border)] pt-2.5">
                      <form onSubmit={handleInsertImageUrlSubmit} className="space-y-2">
                        <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                          Or insert external URL (syncs to cloud)
                        </div>
                        <input
                          type="url"
                          value={imageUrlInput}
                          onChange={(e) => {
                            setImageUrlInput(e.target.value);
                            if (imageUrlError) setImageUrlError(null);
                          }}
                          placeholder="https://example.com/screenshot.png"
                          aria-label="Image URL"
                          className="w-full h-8 px-2.5 text-xs rounded-md bg-[var(--surface-input)] border border-[var(--surface-border)] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[var(--accent)]"
                        />
                        <input
                          type="text"
                          value={imageCaptionInput}
                          onChange={(e) => setImageCaptionInput(e.target.value)}
                          placeholder="Caption (optional)"
                          aria-label="Image caption"
                          className="w-full h-8 px-2.5 text-xs rounded-md bg-[var(--surface-input)] border border-[var(--surface-border)] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[var(--accent)]"
                        />
                        {imageUrlError && (
                          <p className="text-[11px] text-red-600 dark:text-red-400">
                            {imageUrlError}
                          </p>
                        )}
                        <button
                          type="submit"
                          className="w-full h-8 px-3 rounded-md bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] text-xs font-semibold transition-colors"
                        >
                          Insert Image URL
                        </button>
                      </form>
                    </div>

                    <p className="text-[11px] text-slate-400 dark:text-slate-500 leading-snug">
                      Tip: Press <kbd className="font-mono text-[10px]">Ctrl+V</kbd> or drag &amp; drop screenshots straight into the editor.
                    </p>
                  </div>
                )}
              </div>

              <div className="h-4 w-px bg-[var(--surface-border)] mx-0.5" />
              <ToolbarButton
                icon={<List className="w-3.5 h-3.5" />}
                label="Bullet list"
                onClick={() => insertLinePrefix('- ')}
              />
              <ToolbarButton
                icon={<ListOrdered className="w-3.5 h-3.5" />}
                label="Numbered list"
                onClick={() => insertLinePrefix('1. ')}
              />
              <ToolbarButton
                icon={<Quote className="w-3.5 h-3.5" />}
                label="Blockquote"
                onClick={() => insertLinePrefix('> ')}
              />
              <ToolbarButton
                icon={<Code className="w-3.5 h-3.5" />}
                label="Inline code"
                onClick={() => insertFormatting('`', '`', 'code')}
              />
              <div className="h-4 w-px bg-[var(--surface-border)] mx-0.5" />
              <button
                type="button"
                onClick={() =>
                  insertFormatting('{{', '}}', 'variable_name')
                }
                className="flex items-center gap-1 h-7 px-2 rounded text-xs font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)] transition-colors whitespace-nowrap"
                title="Insert dynamic variable placeholder"
              >
                <Braces className="w-3.5 h-3.5" />
                <span>Insert {'{{var}}'}</span>
              </button>
              <button
                type="button"
                onClick={handleToggleSuggest}
                aria-pressed={suggestionResult !== null}
                title="Suggest a short title, category, and tags offline from this template"
                className={`ml-auto flex items-center gap-1.5 h-7 px-2.5 rounded text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  suggestionResult !== null
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'text-slate-700 dark:text-slate-200 hover:bg-[var(--surface-hover)] hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Lightbulb className="w-3.5 h-3.5" />
                <span>Suggest</span>
              </button>
            </div>

            {/* Markdown Body Textarea (DOM-owned to prevent cursor jumps) */}
            <div
              className="relative flex-1 min-h-0 flex flex-col"
              onDragEnter={(e) => {
                if (e.dataTransfer?.types?.includes('Files')) {
                  e.preventDefault();
                  dragDepthRef.current += 1;
                  setIsDraggingImage(true);
                }
              }}
              onDragOver={(e) => {
                if (e.dataTransfer?.types?.includes('Files')) {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'copy';
                }
              }}
              onDragLeave={(e) => {
                if (e.dataTransfer?.types?.includes('Files')) {
                  e.preventDefault();
                  dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
                  if (dragDepthRef.current === 0) {
                    setIsDraggingImage(false);
                  }
                }
              }}
              onDrop={(e) => {
                const droppedFiles = e.dataTransfer?.files
                  ? Array.from(e.dataTransfer.files)
                  : [];
                const imageFiles = droppedFiles.filter((f) =>
                  f.type.toLowerCase().startsWith('image/')
                );
                dragDepthRef.current = 0;
                setIsDraggingImage(false);
                if (imageFiles.length > 0) {
                  e.preventDefault();
                  void handleInsertImageBlobs(imageFiles, false);
                }
              }}
            >
              {isDraggingImage && (
                <div className="pointer-events-none absolute inset-3 z-20 rounded-lg border-2 border-dashed border-[var(--accent)] bg-[var(--surface-panel)]/90 flex flex-col items-center justify-center gap-1.5 text-center">
                  <ImagePlus className="w-6 h-6 text-[var(--accent)]" />
                  <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Drop screenshot or image to insert at cursor
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    PNG, JPEG, WebP, or GIF — stored locally &amp; included in JSON backups
                  </p>
                </div>
              )}

              <textarea
                ref={textareaRef}
                onFocus={() => onEditorFocus?.(template.id)}
                onChange={(e) => {
                  const nextContent = e.target.value;
                  setDraftContent(nextContent);
                  onUpdateTemplate(template.id, { content: nextContent });
                }}
                onBlur={onEditorBlur}
                onPaste={(e) => {
                  const items = e.clipboardData?.items
                    ? Array.from(e.clipboardData.items)
                    : [];
                  const pastedImages: Blob[] = [];
                  for (const item of items) {
                    if (item.kind === 'file' && item.type.startsWith('image/')) {
                      const blob = item.getAsFile();
                      if (blob) pastedImages.push(blob);
                    }
                  }
                  if (pastedImages.length > 0) {
                    e.preventDefault();
                    void handleInsertImageBlobs(pastedImages, true);
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Tab') {
                    e.preventDefault();
                    insertFormatting('  ', '', '', false);
                    return;
                  }
                  if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey) {
                    const lowerKey = e.key.toLowerCase();
                    if (lowerKey === 'u') {
                      e.preventDefault();
                      insertFormatting('<u>', '</u>', 'underlined text');
                    } else if (lowerKey === 'b') {
                      e.preventDefault();
                      insertFormatting('**', '**', 'bold text');
                    } else if (lowerKey === 'i') {
                      e.preventDefault();
                      insertFormatting('*', '*', 'italic text');
                    }
                  }
                }}
                placeholder="Write your email, chat, or documentation template in Markdown... Paste (Ctrl+V) or drop screenshots, or use {{customer_name}} for quick-fill variables."
                aria-label="Template content editor"
                className="flex-1 w-full p-4 resize-none bg-[var(--surface-panel)] text-sm leading-relaxed text-slate-800 dark:text-slate-200 placeholder:text-slate-400 focus:outline-none font-sans"
              />
              <div className="px-4 py-2 border-t border-[var(--surface-border)] text-[11px] text-slate-400 dark:text-slate-500 flex items-center justify-between gap-3">
                <span className="truncate">
                  Supports Markdown, <kbd className="font-mono text-slate-600 dark:text-slate-300">Ctrl+U</kbd> underline,{' '}
                  <code className="font-mono text-slate-600 dark:text-slate-300">
                    {'{{var|default}}'}
                  </code>
                  , &amp; <kbd className="font-mono text-slate-600 dark:text-slate-300">Ctrl+V</kbd> / drop screenshots
                </span>
                <span className="font-mono tabular-nums shrink-0">
                  {draftContent.length} chars
                </span>
              </div>
            </div>
          </div>
        )}

        {/* Formatted Preview Column */}
        {showPreview && (
          <div className="flex-1 min-w-0 h-full overflow-y-auto p-5 sm:p-7 bg-[var(--surface-panel)]">
            <div className="max-w-3xl space-y-5">
              {/* Preview Header (only when not showing editor header in split mode) */}
              {viewMode === 'preview' && (
                <header className="pb-4 border-b border-[var(--surface-border)] space-y-2">
                  <h1 className="font-display text-xl sm:text-2xl font-semibold text-slate-900 dark:text-slate-100 text-balance">
                    {template.title || 'Untitled Template'}
                  </h1>
                  <div className="flex items-center flex-wrap gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                    <span className="font-medium text-slate-700 dark:text-slate-300">
                      {activeCategoryName}
                    </span>
                    {template.tags.length > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{template.tags.map((t) => `#${t}`).join('  ')}</span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span>Updated {updatedLabel}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      Copied {template.usageCount}×
                    </span>
                  </div>
                </header>
              )}

              {/* Detected Dynamic Variables Banner (clean hairline container, no thick left border) */}
              {detectedVariables.length > 0 && (
                <div className="px-3.5 py-2.5 rounded-md bg-[var(--surface-subtle)] border border-[var(--surface-border)] flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center flex-wrap gap-x-2 gap-y-1 text-xs">
                    <span className="font-medium text-slate-600 dark:text-slate-300">
                      Dynamic variables:
                    </span>
                    {detectedVariables.map((v) => (
                      <code
                        key={v.name}
                        className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-[var(--accent-soft)] text-[var(--accent)]"
                      >
                        {v.defaultValue ? `{{${v.name}|${v.defaultValue}}}` : `{{${v.name}}}`}
                      </code>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => onCopyTemplate(template, 'rich')}
                    className="text-xs font-semibold text-[var(--accent)] hover:underline whitespace-nowrap"
                  >
                    Fill &amp; Copy →
                  </button>
                </div>
              )}

              {/* Rendered Rich Output */}
              {draftContent.trim() ? (
                <RenderedTemplateView
                  content={draftContent}
                  highlightVariables
                  onNotifyToast={onNotifyToast}
                />
              ) : (
                <p className="text-sm text-slate-400 dark:text-slate-500 italic">
                  This template has no content yet. Switch to Edit mode to add text.
                </p>
              )}
            </div>
          </div>
        )}
      </div>
    </main>
  );
};

interface ToolbarButtonProps {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
}

const ToolbarButton: React.FC<ToolbarButtonProps> = ({ icon, label, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    title={label}
    aria-label={label}
    className="h-7 w-7 flex items-center justify-center rounded text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-white/10 hover:text-slate-900 dark:hover:text-white transition-colors"
  >
    {icon}
  </button>
);
