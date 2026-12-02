(function () {
  'use strict';
  var dialog = document.querySelector('.image-dialog');
  var expanded = document.getElementById('expanded-image');
  var lastButton;
  var embedded = window.self !== window.top && /[?&]embed=1(?:&|$)/.test(location.search);
  function closeGuide() { window.parent.postMessage({ type: 'tapa-guide-close' }, location.origin); }
  if (embedded) {
    document.body.classList.add('guide-embedded');
    document.querySelectorAll('a[href="./"]').forEach(function (link) {
      link.addEventListener('click', function (event) { event.preventDefault(); closeGuide(); });
    });
    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && !dialog.open) { event.preventDefault(); closeGuide(); }
    });
  }
  document.querySelectorAll('.screen-button').forEach(function (button) {
    button.addEventListener('click', function () {
      lastButton = button;
      expanded.src = button.getAttribute('data-image');
      expanded.alt = button.querySelector('img').alt;
      dialog.showModal();
    });
  });
  document.getElementById('close-image').addEventListener('click', function () { dialog.close(); });
  dialog.addEventListener('click', function (event) { if (event.target === dialog) { var r = dialog.getBoundingClientRect(); if(event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) dialog.close(); } });
  dialog.addEventListener('close', function () { if(lastButton) lastButton.focus(); });
  if ('IntersectionObserver' in window) {
    var links = document.querySelectorAll('.guide-nav a');
    var observer = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        links.forEach(function (link) {
          if (link.hash === '#' + entry.target.id) link.setAttribute('aria-current', 'step');
          else link.removeAttribute('aria-current');
        });
      });
    }, { rootMargin: '-10% 0px -60% 0px', threshold: 0 });
    document.querySelectorAll('.guide-step').forEach(function (section) { observer.observe(section); });
  }
}());
