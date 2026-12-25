import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  VAULT_AVATAR_COLORS,
  vaultAvatarInitial,
  vaultAvatarColorClass,
} from '../vaultAvatar.js';

describe('vaultAvatar helpers', () => {
  it('extracts uppercase initial supporting Vietnamese and falls back to V', () => {
    assert.equal(vaultAvatarInitial('Ebook Sách'), 'E');
    assert.equal(vaultAvatarInitial('  Ảnh Gia Đình'), 'Ả');
    assert.equal(vaultAvatarInitial(''), 'V');
    assert.equal(vaultAvatarInitial('   '), 'V');
    assert.equal(vaultAvatarInitial(null), 'V');
  });

  it('picks a deterministic color class from VAULT_AVATAR_COLORS', () => {
    const c1 = vaultAvatarColorClass(-100123456, 'A');
    const c2 = vaultAvatarColorClass(-100123456, 'B');
    assert.equal(c1, c2);
    assert.ok(VAULT_AVATAR_COLORS.includes(c1));

    const fromTitle = vaultAvatarColorClass(null, 'TeleVault Storage');
    assert.ok(VAULT_AVATAR_COLORS.includes(fromTitle));
  });
});
