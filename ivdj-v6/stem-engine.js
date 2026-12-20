// SPDX-License-Identifier: MIT
(() => {
  'use strict';
  const anchor = new URL('./media/stem-ui.mjs', document.currentScript.src);
  import(anchor.href).catch(() => {
    const status = document.getElementById('real-stem-status');
    if (status) status.textContent = 'Die lokale STEM-Oberfläche konnte nicht geladen werden.';
  });
})();
