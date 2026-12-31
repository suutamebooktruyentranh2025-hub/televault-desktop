import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { vi, en } from '../../i18n/locales.js';
import {
  GDRIVE_CONSOLE_URLS,
  GDRIVE_CONNECT_FAQ_ITEMS,
  GDRIVE_CONNECT_GUIDE_STEPS,
  clampGuideStepIndex,
  getAdjacentGuideStep,
} from '../gdriveConnectGuideSteps.js';
import { publicAsset } from '../publicAsset.js';

const dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(dirname, '../../..');

describe('gdriveConnectGuideSteps', () => {
  it('defines 5 sequential steps with unique ids, bullet points, and valid console URLs', () => {
    assert.equal(Array.isArray(GDRIVE_CONNECT_GUIDE_STEPS), true);
    assert.equal(GDRIVE_CONNECT_GUIDE_STEPS.length, 5);

    const seenIds = new Set();
    GDRIVE_CONNECT_GUIDE_STEPS.forEach((step, idx) => {
      assert.equal(step.stepNumber, idx + 1);
      assert.equal(typeof step.id, 'string');
      assert.equal(seenIds.has(step.id), false);
      seenIds.add(step.id);

      assert.equal(typeof step.icon, 'string');
      assert.equal(Array.isArray(step.bulletKeys), true);
      assert.ok(step.bulletKeys.length >= 2);
      assert.ok(['tip', 'warning'].includes(step.tipVariant));
      assert.equal(typeof step.assetPath, 'string');
      assert.match(step.assetPath, /^help\/gdrive-connect-step\d-[a-z-]+\.svg$/);
    });

    assert.equal(GDRIVE_CONNECT_GUIDE_STEPS[0].actionUrl, GDRIVE_CONSOLE_URLS.driveApi);
    assert.equal(GDRIVE_CONNECT_GUIDE_STEPS[1].actionUrl, GDRIVE_CONSOLE_URLS.consentScreen);
    assert.equal(GDRIVE_CONNECT_GUIDE_STEPS[2].actionUrl, GDRIVE_CONSOLE_URLS.credentials);

    for (const url of Object.values(GDRIVE_CONSOLE_URLS)) {
      assert.match(url, /^https:\/\/console\.cloud\.google\.com\//);
    }
  });

  it('defines 4 FAQ troubleshooting items with distinct ids', () => {
    assert.equal(Array.isArray(GDRIVE_CONNECT_FAQ_ITEMS), true);
    assert.equal(GDRIVE_CONNECT_FAQ_ITEMS.length, 4);
    assert.deepEqual(
      GDRIVE_CONNECT_FAQ_ITEMS.map((item) => item.id),
      ['accessDenied403', 'unverifiedApp', 'insufficientScope', 'redirectMismatch'],
    );
  });

  it('every referenced SVG illustration exists in public/help/ and is valid XML SVG', () => {
    const rawAmpRe = /&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/;
    for (const step of GDRIVE_CONNECT_GUIDE_STEPS) {
      const fullPath = path.join(repoRoot, 'public', step.assetPath);
      assert.equal(fs.existsSync(fullPath), true, `Missing ${fullPath}`);
      const xml = fs.readFileSync(fullPath, 'utf8');
      assert.ok(xml.includes('<svg'));
      assert.ok(xml.includes('viewBox="0 0 840 460"'));
      assert.ok(xml.includes('</svg>'));
      assert.equal(rawAmpRe.test(xml), false, `Unescaped & in ${step.assetPath}`);
    }
  });

  it('every guide chrome, step, and FAQ i18n key exists and is non-empty in both vi and en', () => {
    const keys = [
      'gdriveConnectOpenGuide',
      'gdriveConnectOpenGuideHint',
      'gdriveConnectGuideTitle',
      'gdriveConnectGuideSubtitle',
      'gdriveConnectGuideStepTabLabel',
      'gdriveConnectGuideFaqTab',
      'gdriveConnectGuideStepProgress',
      'gdriveConnectGuidePrev',
      'gdriveConnectGuideNext',
      'gdriveConnectGuideNextFaq',
      'gdriveConnectGuideDone',
      'gdriveConnectGuideFaqSummary',
      'gdriveConnectGuideFaqCauseLabel',
      'gdriveConnectGuideFaqFixLabel',
      'gdriveConnectGuideImageZoomHint',
      'gdriveConnectGuideImageZoomTitle',
      'gdriveConnectGuideClose',
    ];
    for (const step of GDRIVE_CONNECT_GUIDE_STEPS) {
      keys.push(step.titleKey, step.summaryKey, step.tipKey, step.captionKey, ...step.bulletKeys);
      if (step.actionLabelKey) keys.push(step.actionLabelKey);
    }
    for (const item of GDRIVE_CONNECT_FAQ_ITEMS) {
      keys.push(item.questionKey, item.causeKey, item.fixKey);
      if (item.actionLabelKey) keys.push(item.actionLabelKey);
    }

    for (const key of keys) {
      assert.equal(typeof vi[key], 'string', `vi.${key} missing`);
      assert.ok(vi[key].trim().length > 0, `vi.${key} empty`);
      assert.equal(typeof en[key], 'string', `en.${key} missing`);
      assert.ok(en[key].trim().length > 0, `en.${key} empty`);
    }
  });

  it('clampGuideStepIndex handles bounds and non-finite inputs safely', () => {
    assert.equal(clampGuideStepIndex(-3, 5), 0);
    assert.equal(clampGuideStepIndex(0, 5), 0);
    assert.equal(clampGuideStepIndex(2, 5), 2);
    assert.equal(clampGuideStepIndex(99, 5), 4);
    assert.equal(clampGuideStepIndex(Number.NaN, 5), 0);
    assert.equal(clampGuideStepIndex(2, 0), 0);
  });

  it('getAdjacentGuideStep clamps transitions without wrapping past ends', () => {
    assert.equal(getAdjacentGuideStep(0, -1, 5), 0);
    assert.equal(getAdjacentGuideStep(0, 1, 5), 1);
    assert.equal(getAdjacentGuideStep(4, 1, 5), 4);
    assert.equal(getAdjacentGuideStep(4, -1, 5), 3);
    assert.equal(getAdjacentGuideStep(0, 1, 1), 0);
  });

  it('publicAsset resolves paths cleanly for relative and root base URLs', () => {
    assert.equal(
      publicAsset('help/gdrive-connect-step1-api.svg', './'),
      './help/gdrive-connect-step1-api.svg',
    );
    assert.equal(
      publicAsset('/help/gdrive-connect-step1-api.svg', './'),
      './help/gdrive-connect-step1-api.svg',
    );
    assert.equal(
      publicAsset('/help/gdrive-connect-step1-api.svg', '/'),
      '/help/gdrive-connect-step1-api.svg',
    );
    assert.equal(
      publicAsset('help/gdrive-connect-step1-api.svg', '/app'),
      '/app/help/gdrive-connect-step1-api.svg',
    );
  });

  it('unauthenticated GDrive auth container allows vertical scrolling without flex-shrinking the card', () => {
    const src = fs.readFileSync(path.join(repoRoot, 'src/screens/gdrive/index.jsx'), 'utf8');
    const blockMatch = src.match(/\{!gdriveConnected\s*\?\s*\(([\s\S]*?)<GDriveAuthForm/);
    assert.ok(blockMatch, 'Could not locate !gdriveConnected block in src/screens/gdrive/index.jsx');
    const block = blockMatch[1];
    assert.match(block, /min-h-0/, 'Scroll container must include min-h-0');
    assert.match(block, /overflow-y-auto/, 'Scroll container must include overflow-y-auto');
    assert.match(block, /shrink-0/, 'gd-settings-card wrapper must include shrink-0 to prevent overflow clipping');
  });
});
