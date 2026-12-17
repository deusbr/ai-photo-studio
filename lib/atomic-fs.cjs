'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const RETRYABLE_RENAME_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);
const COPY_FALLBACK_CODES = new Set(['EPERM', 'EBUSY', 'EACCES', 'EXDEV']);

function assertRegularOrMissing(filePath) {
  let st;
  try {
    st = fs.lstatSync(filePath);
  } catch (err) {
    if (err && err.code === 'ENOENT') return;
    throw err;
  }
  if (st.isSymbolicLink() || !st.isFile()) {
    throw new Error(`Refusing atomic write to symbolic link or non-file target: ${filePath}`);
  }
}

/**
 * Write UTF-8 text via a unique temp file + rename, retrying transient
 * Windows rename locks and falling back to copyFileSync after symlink checks.
 */
function atomicWriteFile(filePath, content, options = {}) {
  const mode = options.mode === undefined ? 0o600 : options.mode;
  assertRegularOrMissing(filePath);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const suffix = crypto.randomBytes(4).toString('hex');
  const tmp = path.join(path.dirname(filePath), `.${path.basename(filePath)}.${process.pid}.${Date.now()}.${suffix}.tmp`);
  try {
    fs.writeFileSync(tmp, content, { encoding: 'utf8', mode, flag: 'wx' });

    let renamed = false;
    let lastRenameErr = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        fs.renameSync(tmp, filePath);
        renamed = true;
        break;
      } catch (err) {
        lastRenameErr = err;
        if (err && RETRYABLE_RENAME_CODES.has(err.code)) {
          continue;
        }
        if (err && COPY_FALLBACK_CODES.has(err.code)) {
          break;
        }
        throw err;
      }
    }

    if (!renamed) {
      if (lastRenameErr && COPY_FALLBACK_CODES.has(lastRenameErr.code)) {
        assertRegularOrMissing(filePath);
        fs.copyFileSync(tmp, filePath);
        try {
          fs.chmodSync(filePath, mode);
        } catch {}
      } else if (lastRenameErr) {
        throw lastRenameErr;
      }
    }
  } finally {
    try {
      fs.rmSync(tmp, { force: true });
    } catch {}
  }
}

module.exports = {
  atomicWriteFile
};
