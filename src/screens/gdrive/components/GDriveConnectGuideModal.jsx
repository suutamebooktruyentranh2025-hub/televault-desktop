import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { publicAsset } from '../../../utils/publicAsset';
import {
  GDRIVE_CONNECT_FAQ_ITEMS,
  GDRIVE_CONNECT_GUIDE_STEPS,
  clampGuideStepIndex,
  getAdjacentGuideStep,
} from '../../../utils/gdriveConnectGuideSteps';

const STEP_COUNT = GDRIVE_CONNECT_GUIDE_STEPS.length;

function GuideIcon({ name, className = 'h-4 w-4 shrink-0' }) {
  switch (name) {
    case 'menu_book':
      return (
        <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253" />
        </svg>
      );
    case 'close':
      return (
        <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
        </svg>
      );
    case 'open_in_new':
      return (
        <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
        </svg>
      );
    case 'zoom_in':
      return (
        <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-4.35-4.35M11 18a7 7 0 100-14 7 7 0 000 14zm0-10v6m-3-3h6" />
        </svg>
      );
    case 'help':
      return (
        <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M8.228 9c.549-1.165 2.03-2 3.772-2 2.21 0 4 1.343 4 3 0 1.4-1.278 2.575-3.006 2.907-.542.104-.994.54-.994 1.093m0 3h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
        </svg>
      );
    case 'warning':
      return (
        <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
        </svg>
      );
    case 'lightbulb':
      return (
        <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z" />
        </svg>
      );
    case 'chevron_left':
      return (
        <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
        </svg>
      );
    case 'chevron_right':
      return (
        <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
        </svg>
      );
    case 'check':
      return (
        <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
        </svg>
      );
    case 'cloud_done':
      return (
        <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M3 15a4 4 0 004 4h9a5 5 0 10-.1-9.999 5.002 5.002 0 10-9.78 2.096A4.001 4.001 0 003 15z" />
        </svg>
      );
    case 'person_add':
      return (
        <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M18 9v3m0 0v3m0-3h3m-3 0h-3m-2-5a4 4 0 11-8 0 4 4 0 018 0zM3 20a6 6 0 0112 0v1H3v-1z" />
        </svg>
      );
    case 'key':
    case 'key_off':
      return (
        <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M15 7a2 2 0 012 2m4 0a6 6 0 01-7.743 5.743L11 17H9v2H7v2H4a1 1 0 01-1-1v-2.586a1 1 0 01.293-.707l5.964-5.964A6 6 0 1121 9z" />
        </svg>
      );
    case 'content_paste':
      return (
        <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" />
        </svg>
      );
    case 'verified_user':
      return (
        <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
        </svg>
      );
    case 'block':
      return (
        <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M18.364 18.364A9 9 0 005.636 5.636m12.728 12.728A9 9 0 015.636 5.636m12.728 12.728L5.636 5.636" />
        </svg>
      );
    case 'gpp_maybe':
      return (
        <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M12 2l7 4v6c0 5-3.5 9.74-7 11-3.5-1.26-7-6-7-11V6l7-4zm0 6v4m0 4h.01" />
        </svg>
      );
    case 'link_off':
      return (
        <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1" />
        </svg>
      );
    default:
      return null;
  }
}

/**
 * Step-by-step Google Drive OAuth setup guide modal with offline SVG illustrations,
 * zoom lightbox, keyboard navigation, and 4-item troubleshooting FAQ.
 * Ported from crawler_pc and adapted to TeleVault Desktop's --gd-* theme tokens.
 */
export function GDriveConnectGuideModal({ t, open, onClose, openExternal }) {
  const [activeTab, setActiveTab] = useState(0); // 0..4 = steps, 'faq' = FAQ tab
  const [lightbox, setLightbox] = useState(null);
  const bodyScrollRef = useRef(null);

  useEffect(() => {
    if (!open) {
      setLightbox(null);
      return undefined;
    }
    setActiveTab(0);
    setLightbox(null);
    return undefined;
  }, [open]);

  useEffect(() => {
    if (!open) return;
    bodyScrollRef.current?.scrollTo({ top: 0 });
  }, [open, activeTab]);

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        if (lightbox) {
          setLightbox(null);
        } else {
          onClose?.();
        }
        return;
      }
      if (lightbox || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        setActiveTab((prev) => {
          if (prev === 'faq') return 'faq';
          if (prev >= STEP_COUNT - 1) return 'faq';
          return getAdjacentGuideStep(prev, 1, STEP_COUNT);
        });
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setActiveTab((prev) => {
          if (prev === 'faq') return STEP_COUNT - 1;
          return getAdjacentGuideStep(prev, -1, STEP_COUNT);
        });
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, lightbox, onClose]);

  if (!open || typeof document === 'undefined') return null;

  const isFaq = activeTab === 'faq';
  const stepIndex = isFaq ? STEP_COUNT - 1 : clampGuideStepIndex(activeTab, STEP_COUNT);
  const currentStep = GDRIVE_CONNECT_GUIDE_STEPS[stepIndex];
  const currentImageSrc = currentStep ? publicAsset(currentStep.assetPath) : '';

  const handleOpenExternal = (url) => {
    if (!url) return;
    if (typeof openExternal === 'function') {
      openExternal(url);
      return;
    }
    const api = window.televault?.shell;
    if (api?.openExternal) {
      void api.openExternal(url);
    } else {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
  };

  const handlePrev = () => {
    if (isFaq) {
      setActiveTab(STEP_COUNT - 1);
      return;
    }
    setActiveTab((prev) => getAdjacentGuideStep(prev, -1, STEP_COUNT));
  };

  const handleNext = () => {
    if (isFaq) return;
    if (stepIndex >= STEP_COUNT - 1) {
      setActiveTab('faq');
      return;
    }
    setActiveTab((prev) => getAdjacentGuideStep(prev, 1, STEP_COUNT));
  };

  return createPortal(
    <>
      <div
        className="fixed inset-0 z-[210] flex items-center justify-center bg-black/60 backdrop-blur-xs p-3 sm:p-5"
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose?.();
        }}
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t('gdriveConnectGuideTitle')}
          className="w-full max-w-3xl max-h-[85vh] flex flex-col rounded-2xl border border-[var(--gd-border)] bg-[var(--gd-surface)] text-[var(--gd-text)] shadow-2xl overflow-hidden"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className="flex items-center gap-3 px-5 py-3.5 border-b border-[var(--gd-border)] bg-[var(--gd-surface-elevated)] shrink-0">
            <div className="h-9 w-9 rounded-xl bg-[var(--gd-primary-soft)] text-[var(--gd-primary)] flex items-center justify-center shrink-0">
              <GuideIcon name="menu_book" className="h-5 w-5" />
            </div>
            <div className="flex-1 min-w-0">
              <h2 className="text-sm font-bold text-[var(--gd-text)] truncate">
                {t('gdriveConnectGuideTitle')}
              </h2>
              <p className="text-[11px] text-[var(--gd-text-secondary)] truncate">
                {t('gdriveConnectGuideSubtitle')}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="h-8 w-8 rounded-lg inline-flex items-center justify-center text-[var(--gd-text-secondary)] hover:bg-[var(--gd-surface-hover)] hover:text-[var(--gd-text)] transition-colors cursor-pointer shrink-0"
              aria-label={t('gdriveConnectGuideClose')}
            >
              <GuideIcon name="close" className="h-4 w-4" />
            </button>
          </div>

          {/* Stepper Tabs */}
          <div className="px-5 py-2.5 border-b border-[var(--gd-border)] bg-[var(--gd-surface-elevated)]/60 shrink-0 flex flex-wrap items-center gap-1.5" role="tablist" aria-label={t('gdriveConnectGuideTitle')}>
            {GDRIVE_CONNECT_GUIDE_STEPS.map((step, idx) => {
              const selected = !isFaq && stepIndex === idx;
              return (
                <button
                  key={step.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setActiveTab(idx)}
                  className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-xs transition-colors cursor-pointer select-none whitespace-nowrap shrink-0 border ${
                    selected
                      ? 'bg-[var(--gd-primary-soft)] text-[var(--gd-primary)] border-[var(--gd-primary-soft-border)] font-semibold'
                      : 'border-transparent text-[var(--gd-text-secondary)] hover:text-[var(--gd-text)] hover:bg-[var(--gd-surface-hover)] font-medium'
                  }`}
                >
                  <span
                    className={`inline-flex items-center justify-center w-4 h-4 rounded-full text-[10px] font-bold shrink-0 ${
                      selected
                        ? 'bg-[var(--gd-primary)]/15 text-[var(--gd-primary)]'
                        : 'bg-[var(--gd-border)]/60 text-[var(--gd-text-secondary)]'
                    }`}
                  >
                    {step.stepNumber}
                  </span>
                  <span>{t('gdriveConnectGuideStepTabLabel', { n: step.stepNumber })}</span>
                </button>
              );
            })}
            <button
              type="button"
              role="tab"
              aria-selected={isFaq}
              onClick={() => setActiveTab('faq')}
              className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs transition-colors cursor-pointer select-none whitespace-nowrap shrink-0 border ${
                isFaq
                  ? 'bg-[var(--gd-primary-soft)] text-[var(--gd-primary)] border-[var(--gd-primary-soft-border)] font-semibold'
                  : 'border-transparent text-[var(--gd-text-secondary)] hover:text-[var(--gd-text)] hover:bg-[var(--gd-surface-hover)] font-medium'
              }`}
            >
              <GuideIcon name="help" className="h-3.5 w-3.5 shrink-0" />
              <span>{t('gdriveConnectGuideFaqTab')}</span>
            </button>
          </div>

          {/* Scrollable Body */}
          <div ref={bodyScrollRef} className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-4">
            {!isFaq && currentStep ? (
              <>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1 flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="inline-flex items-center justify-center h-6 px-2 rounded-full text-[11px] font-bold bg-[var(--gd-primary-soft)] text-[var(--gd-primary)] border border-[var(--gd-primary-soft-border)] shrink-0">
                        {t('gdriveConnectGuideStepProgress', {
                          current: currentStep.stepNumber,
                          total: STEP_COUNT,
                        })}
                      </span>
                      <span className="text-[var(--gd-primary)] shrink-0">
                        <GuideIcon name={currentStep.icon} className="h-4 w-4" />
                      </span>
                    </div>
                    <h3 className="text-sm font-bold text-[var(--gd-text)]">
                      {t(currentStep.titleKey)}
                    </h3>
                    <p className="text-xs text-[var(--gd-text-secondary)] leading-relaxed">
                      {t(currentStep.summaryKey)}
                    </p>
                  </div>

                  {currentStep.actionUrl ? (
                    <button
                      type="button"
                      onClick={() => handleOpenExternal(currentStep.actionUrl)}
                      className="h-9 px-3.5 rounded-xl text-xs font-semibold border border-[var(--gd-primary-soft-border)] bg-[var(--gd-primary-soft)] text-[var(--gd-primary)] hover:bg-[var(--gd-primary)]/20 inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
                    >
                      <GuideIcon name="open_in_new" className="h-4 w-4 shrink-0" />
                      <span>{t(currentStep.actionLabelKey)}</span>
                    </button>
                  ) : null}
                </div>

                {/* Annotated SVG Preview */}
                <figure className="rounded-xl overflow-hidden border border-[var(--gd-border)] bg-[var(--gd-surface-elevated)] shadow-xs">
                  <button
                    type="button"
                    onClick={() =>
                      setLightbox({
                        src: currentImageSrc,
                        caption: t(currentStep.captionKey),
                      })
                    }
                    title={t('gdriveConnectGuideImageZoomHint')}
                    className="group relative block w-full p-0 border-0 bg-transparent cursor-zoom-in text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--gd-primary)]"
                  >
                    <img
                      src={currentImageSrc}
                      alt={t(currentStep.titleKey)}
                      className="pointer-events-none block w-full max-h-[min(38vh,340px)] object-contain bg-[var(--gd-surface-elevated)]"
                      decoding="async"
                    />
                    <span className="pointer-events-none absolute right-2.5 bottom-2.5 inline-flex items-center gap-1 rounded-lg bg-black/70 px-2 py-1 text-[11px] font-medium text-white opacity-85 group-hover:opacity-100 transition-opacity">
                      <GuideIcon name="zoom_in" className="h-3.5 w-3.5 shrink-0" />
                      {t('gdriveConnectGuideImageZoomHint')}
                    </span>
                  </button>
                  <figcaption className="px-3.5 py-2 text-[11px] text-[var(--gd-text-secondary)] border-t border-[var(--gd-border)] bg-[var(--gd-surface-elevated)]">
                    {t(currentStep.captionKey)}
                  </figcaption>
                </figure>

                {/* Detailed sub-steps */}
                <ol className="space-y-2 rounded-xl border border-[var(--gd-border)] bg-[var(--gd-surface-elevated)]/70 p-3.5">
                  {currentStep.bulletKeys.map((bulletKey, i) => (
                    <li key={bulletKey} className="flex items-start gap-2.5 text-xs text-[var(--gd-text)] leading-relaxed">
                      <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-[var(--gd-primary-soft)] text-[var(--gd-primary)] text-[11px] font-bold shrink-0 mt-0.5">
                        {i + 1}
                      </span>
                      <span className="flex-1 min-w-0">{t(bulletKey)}</span>
                    </li>
                  ))}
                </ol>

                {/* Highlighted tip / warning */}
                <div
                  className={`flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs leading-relaxed ${
                    currentStep.tipVariant === 'warning'
                      ? 'border-amber-500/35 bg-amber-500/10 text-[var(--gd-text)]'
                      : 'border-[var(--gd-primary-soft-border)] bg-[var(--gd-primary-soft)] text-[var(--gd-text)]'
                  }`}
                >
                  <span
                    className={`shrink-0 mt-0.5 ${
                      currentStep.tipVariant === 'warning' ? 'text-amber-500' : 'text-[var(--gd-primary)]'
                    }`}
                  >
                    <GuideIcon name={currentStep.tipVariant === 'warning' ? 'warning' : 'lightbulb'} className="h-4 w-4" />
                  </span>
                  <span className="flex-1 min-w-0">{t(currentStep.tipKey)}</span>
                </div>
              </>
            ) : (
              <div className="space-y-3">
                <p className="text-xs text-[var(--gd-text-secondary)] leading-relaxed">
                  {t('gdriveConnectGuideFaqSummary')}
                </p>
                {GDRIVE_CONNECT_FAQ_ITEMS.map((item) => (
                  <div
                    key={item.id}
                    className="rounded-xl border border-[var(--gd-border)] bg-[var(--gd-surface-elevated)]/70 p-3.5 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-[var(--gd-danger)] shrink-0">
                          <GuideIcon name={item.icon} className="h-4 w-4" />
                        </span>
                        <h4 className="text-xs font-bold text-[var(--gd-text)]">
                          {t(item.questionKey)}
                        </h4>
                      </div>
                      {item.actionUrl ? (
                        <button
                          type="button"
                          onClick={() => handleOpenExternal(item.actionUrl)}
                          className="h-7 px-2.5 rounded-lg text-[11px] font-semibold border border-[var(--gd-border)] bg-[var(--gd-surface)] text-[var(--gd-text)] hover:bg-[var(--gd-surface-hover)] inline-flex items-center gap-1 transition-colors cursor-pointer shrink-0"
                        >
                          <GuideIcon name="open_in_new" className="h-3.5 w-3.5 shrink-0" />
                          <span>{t(item.actionLabelKey)}</span>
                        </button>
                      ) : null}
                    </div>
                    <p className="text-xs text-[var(--gd-text-secondary)] leading-relaxed">
                      <strong className="text-[var(--gd-text)]">{t('gdriveConnectGuideFaqCauseLabel')}: </strong>
                      {t(item.causeKey)}
                    </p>
                    <p className="text-xs text-[var(--gd-text)] leading-relaxed">
                      <strong className="text-[var(--gd-primary)]">{t('gdriveConnectGuideFaqFixLabel')}: </strong>
                      {t(item.fixKey)}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Footer Navigation */}
          <div className="flex items-center justify-between gap-2 px-5 py-3 border-t border-[var(--gd-border)] bg-[var(--gd-surface-elevated)] shrink-0">
            <button
              type="button"
              onClick={handlePrev}
              disabled={!isFaq && stepIndex === 0}
              className="h-9 px-3.5 rounded-xl text-xs font-semibold border border-[var(--gd-border)] bg-[var(--gd-surface)] text-[var(--gd-text)] hover:bg-[var(--gd-surface-hover)] inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-40 disabled:pointer-events-none"
            >
              <GuideIcon name="chevron_left" className="h-4 w-4 shrink-0" />
              <span>{t('gdriveConnectGuidePrev')}</span>
            </button>

            <div className="flex items-center gap-2">
              {!isFaq ? (
                <button
                  type="button"
                  onClick={handleNext}
                  className="h-9 px-3.5 rounded-xl text-xs font-semibold border border-[var(--gd-primary-soft-border)] bg-[var(--gd-primary-soft)] text-[var(--gd-primary)] hover:bg-[var(--gd-primary)]/20 inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <span>
                    {stepIndex >= STEP_COUNT - 1
                      ? t('gdriveConnectGuideNextFaq')
                      : t('gdriveConnectGuideNext')}
                  </span>
                  <GuideIcon name="chevron_right" className="h-4 w-4 shrink-0" />
                </button>
              ) : null}
              <button
                type="button"
                onClick={onClose}
                className="h-9 px-4 rounded-xl text-xs font-semibold bg-[var(--gd-primary)] text-white hover:bg-[var(--gd-primary-hover)] transition-colors cursor-pointer inline-flex items-center gap-1.5"
              >
                <GuideIcon name="check" className="h-4 w-4 shrink-0" />
                <span>{t('gdriveConnectGuideDone')}</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Image Zoom Lightbox */}
      {lightbox ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t('gdriveConnectGuideImageZoomTitle')}
          className="fixed inset-0 z-[220] flex flex-col items-center justify-center cursor-zoom-out bg-black/80 backdrop-blur-sm p-4 sm:p-8"
          onClick={() => setLightbox(null)}
        >
          <button
            type="button"
            onClick={() => setLightbox(null)}
            className="fixed top-4 right-4 h-10 w-10 rounded-full bg-[var(--gd-surface)] text-[var(--gd-text)] hover:bg-[var(--gd-surface-hover)] flex items-center justify-center shadow-lg cursor-pointer"
            aria-label={t('gdriveConnectGuideClose')}
          >
            <GuideIcon name="close" className="h-5 w-5" />
          </button>
          <img
            src={lightbox.src}
            alt={lightbox.caption || t('gdriveConnectGuideTitle')}
            className="max-h-[82vh] max-w-[92vw] rounded-xl object-contain shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          />
          {lightbox.caption ? (
            <p className="mt-3 max-w-2xl text-center text-xs text-white/90 bg-black/50 px-3.5 py-1.5 rounded-lg">
              {lightbox.caption}
            </p>
          ) : null}
        </div>
      ) : null}
    </>,
    document.body,
  );
}
