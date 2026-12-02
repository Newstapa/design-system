(function () {
  'use strict';
  var button = document.getElementById('guideInfo');
  var dialog = document.getElementById('guideDialog');
  var frame = document.getElementById('guideFrame');
  button.addEventListener('click', function () {
    if (!frame.getAttribute('src')) frame.src = 'guide.html?embed=1';
    document.documentElement.classList.add('guide-modal-open');
    dialog.showModal();
  });
  document.getElementById('closeGuide').addEventListener('click', function () { dialog.close(); });
  dialog.addEventListener('click', function (event) {
    if (event.target !== dialog) return;
    var rect = dialog.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
  });
  dialog.addEventListener('close', function () {
    document.documentElement.classList.remove('guide-modal-open');
    button.focus({ preventScroll: true });
  });
  window.addEventListener('message', function (event) {
    if (event.origin !== location.origin || event.source !== frame.contentWindow) return;
    if (event.data && event.data.type === 'tapa-guide-close' && dialog.open) dialog.close();
  });
}());
