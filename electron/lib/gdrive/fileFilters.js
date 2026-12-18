const { posix } = require('node:path');

function parseFormats(value = '') {
  return new Set(String(value).split(',').map((item) => item.trim().toLowerCase()).filter(Boolean));
}

function isMacOSMetadata(filePath) {
  const parts = String(filePath || '').toLowerCase().split('/');
  const name = parts.at(-1);
  return name === '.ds_store' || name.startsWith('._') || parts.includes('__macosx');
}

function createIgnoredFormatFilter(value) {
  const formats = parseFormats(value);
  const extensions = new Set([...formats].map((format) => format.replace(/^\./, '')));
  return (filePath) => {
    const normalized = String(filePath || '').toLowerCase();
    const name = posix.basename(normalized);
    const extension = posix.extname(name).slice(1);
    return (extension !== '' && extensions.has(extension))
      || (name.startsWith('.') && (formats.has(name) || formats.has(name.slice(1))))
      || (formats.has('._*') && name.startsWith('._'))
      || (formats.has('__macosx') && normalized.split('/').includes('__macosx'));
  };
}

function createDriveFileFilter({ ignored = '', allowed = '' } = {}) {
  const isIgnored = createIgnoredFormatFilter(ignored);
  const allowedExtensions = new Set([...parseFormats(allowed)].map((format) => format.replace(/^\./, '')));
  return (name, drivePath) => {
    const fileName = String(name || drivePath || '');
    if (isMacOSMetadata(fileName) || isMacOSMetadata(drivePath) || isIgnored(fileName)) return false;
    const extension = posix.extname(fileName).toLowerCase().slice(1);
    return !extension || allowedExtensions.size === 0 || allowedExtensions.has(extension);
  };
}

module.exports = { createDriveFileFilter, createIgnoredFormatFilter, isMacOSMetadata };
