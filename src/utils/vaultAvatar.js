export const VAULT_AVATAR_COLORS = [
  'bg-blue-500',
  'bg-emerald-500',
  'bg-violet-500',
  'bg-amber-500',
  'bg-rose-500',
  'bg-cyan-600',
  'bg-indigo-500',
];

export function vaultAvatarInitial(title) {
  const trimmed = typeof title === 'string' ? title.trim() : '';
  if (!trimmed) return 'V';
  const first = Array.from(trimmed)[0];
  return first ? first.toLocaleUpperCase() : 'V';
}

export function vaultAvatarColorClass(chatId, title = '') {
  const num = Number(chatId);
  if (chatId != null && chatId !== '' && Number.isFinite(num)) {
    const idx = Math.abs(Math.trunc(num)) % VAULT_AVATAR_COLORS.length;
    return VAULT_AVATAR_COLORS[idx];
  }
  const str = String(title || '');
  let sum = 0;
  for (let i = 0; i < str.length; i += 1) {
    sum += str.charCodeAt(i);
  }
  return VAULT_AVATAR_COLORS[sum % VAULT_AVATAR_COLORS.length];
}
