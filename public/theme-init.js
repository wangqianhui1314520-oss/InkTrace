(function () {
  try {
    var k = 'inktrace-theme';
    var v = localStorage.getItem(k);
    if (v !== 'light' && v !== 'dark') {
      v = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }
    document.documentElement.dataset.theme = v;
    var m = document.querySelector('meta[name="theme-color"]');
    if (m) m.setAttribute('content', v === 'dark' ? '#0b1220' : '#f6f8fc');
  } catch (e) {
    document.documentElement.dataset.theme = 'light';
  }
})();