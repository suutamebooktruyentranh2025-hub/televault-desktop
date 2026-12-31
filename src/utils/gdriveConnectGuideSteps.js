export const GDRIVE_CONSOLE_URLS = {
  driveApi: 'https://console.cloud.google.com/apis/library/drive.googleapis.com',
  consentScreen: 'https://console.cloud.google.com/apis/credentials/consent',
  credentials: 'https://console.cloud.google.com/apis/credentials',
};

export const GDRIVE_CONNECT_GUIDE_STEPS = [
  {
    id: 'api',
    stepNumber: 1,
    icon: 'cloud_done',
    titleKey: 'gdriveConnectGuideStep1Title',
    summaryKey: 'gdriveConnectGuideStep1Summary',
    bulletKeys: [
      'gdriveConnectGuideStep1Bullet1',
      'gdriveConnectGuideStep1Bullet2',
      'gdriveConnectGuideStep1Bullet3',
    ],
    tipKey: 'gdriveConnectGuideStep1Tip',
    tipVariant: 'tip',
    actionUrl: GDRIVE_CONSOLE_URLS.driveApi,
    actionLabelKey: 'gdriveConnectGuideStep1Action',
    assetPath: 'help/gdrive-connect-step1-api.svg',
    captionKey: 'gdriveConnectGuideStep1Caption',
  },
  {
    id: 'consent',
    stepNumber: 2,
    icon: 'person_add',
    titleKey: 'gdriveConnectGuideStep2Title',
    summaryKey: 'gdriveConnectGuideStep2Summary',
    bulletKeys: [
      'gdriveConnectGuideStep2Bullet1',
      'gdriveConnectGuideStep2Bullet2',
      'gdriveConnectGuideStep2Bullet3',
      'gdriveConnectGuideStep2Bullet4',
    ],
    tipKey: 'gdriveConnectGuideStep2Tip',
    tipVariant: 'warning',
    actionUrl: GDRIVE_CONSOLE_URLS.consentScreen,
    actionLabelKey: 'gdriveConnectGuideStep2Action',
    assetPath: 'help/gdrive-connect-step2-consent.svg',
    captionKey: 'gdriveConnectGuideStep2Caption',
  },
  {
    id: 'credentials',
    stepNumber: 3,
    icon: 'key',
    titleKey: 'gdriveConnectGuideStep3Title',
    summaryKey: 'gdriveConnectGuideStep3Summary',
    bulletKeys: [
      'gdriveConnectGuideStep3Bullet1',
      'gdriveConnectGuideStep3Bullet2',
      'gdriveConnectGuideStep3Bullet3',
    ],
    tipKey: 'gdriveConnectGuideStep3Tip',
    tipVariant: 'warning',
    actionUrl: GDRIVE_CONSOLE_URLS.credentials,
    actionLabelKey: 'gdriveConnectGuideStep3Action',
    assetPath: 'help/gdrive-connect-step3-credentials.svg',
    captionKey: 'gdriveConnectGuideStep3Caption',
  },
  {
    id: 'paste',
    stepNumber: 4,
    icon: 'content_paste',
    titleKey: 'gdriveConnectGuideStep4Title',
    summaryKey: 'gdriveConnectGuideStep4Summary',
    bulletKeys: [
      'gdriveConnectGuideStep4Bullet1',
      'gdriveConnectGuideStep4Bullet2',
      'gdriveConnectGuideStep4Bullet3',
    ],
    tipKey: 'gdriveConnectGuideStep4Tip',
    tipVariant: 'tip',
    actionUrl: null,
    actionLabelKey: null,
    assetPath: 'help/gdrive-connect-step4-paste-app.svg',
    captionKey: 'gdriveConnectGuideStep4Caption',
  },
  {
    id: 'browserConsent',
    stepNumber: 5,
    icon: 'verified_user',
    titleKey: 'gdriveConnectGuideStep5Title',
    summaryKey: 'gdriveConnectGuideStep5Summary',
    bulletKeys: [
      'gdriveConnectGuideStep5Bullet1',
      'gdriveConnectGuideStep5Bullet2',
      'gdriveConnectGuideStep5Bullet3',
    ],
    tipKey: 'gdriveConnectGuideStep5Tip',
    tipVariant: 'tip',
    actionUrl: null,
    actionLabelKey: null,
    assetPath: 'help/gdrive-connect-step5-consent.svg',
    captionKey: 'gdriveConnectGuideStep5Caption',
  },
];

export const GDRIVE_CONNECT_FAQ_ITEMS = [
  {
    id: 'accessDenied403',
    icon: 'block',
    questionKey: 'gdriveConnectGuideFaqAccessDenied403Q',
    causeKey: 'gdriveConnectGuideFaqAccessDenied403Cause',
    fixKey: 'gdriveConnectGuideFaqAccessDenied403Fix',
    actionUrl: GDRIVE_CONSOLE_URLS.consentScreen,
    actionLabelKey: 'gdriveConnectGuideFaqAccessDenied403Action',
  },
  {
    id: 'unverifiedApp',
    icon: 'gpp_maybe',
    questionKey: 'gdriveConnectGuideFaqUnverifiedAppQ',
    causeKey: 'gdriveConnectGuideFaqUnverifiedAppCause',
    fixKey: 'gdriveConnectGuideFaqUnverifiedAppFix',
    actionUrl: null,
    actionLabelKey: null,
  },
  {
    id: 'insufficientScope',
    icon: 'key_off',
    questionKey: 'gdriveConnectGuideFaqInsufficientScopeQ',
    causeKey: 'gdriveConnectGuideFaqInsufficientScopeCause',
    fixKey: 'gdriveConnectGuideFaqInsufficientScopeFix',
    actionUrl: null,
    actionLabelKey: null,
  },
  {
    id: 'redirectMismatch',
    icon: 'link_off',
    questionKey: 'gdriveConnectGuideFaqRedirectMismatchQ',
    causeKey: 'gdriveConnectGuideFaqRedirectMismatchCause',
    fixKey: 'gdriveConnectGuideFaqRedirectMismatchFix',
    actionUrl: GDRIVE_CONSOLE_URLS.credentials,
    actionLabelKey: 'gdriveConnectGuideFaqRedirectMismatchAction',
  },
];

export function clampGuideStepIndex(index, total = GDRIVE_CONNECT_GUIDE_STEPS.length) {
  const count = Number.isFinite(total) && total > 0 ? Math.floor(total) : 0;
  if (count <= 0) return 0;
  const n = Number(index);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(count - 1, Math.trunc(n)));
}

export function getAdjacentGuideStep(currentIndex, delta, total = GDRIVE_CONNECT_GUIDE_STEPS.length) {
  const cur = clampGuideStepIndex(currentIndex, total);
  const d = Number(delta);
  if (!Number.isFinite(d)) return cur;
  return clampGuideStepIndex(cur + Math.trunc(d), total);
}
