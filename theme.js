// Runs before the page is drawn, so a light popup never flashes dark first.
// chrome.storage holds the real setting but answers too late; popup.js keeps this copy up to date.
try {
    if (localStorage.getItem('theme') === 'light') document.documentElement.dataset.theme = 'light';
} catch {
    // No copy to read: stay dark until popup.js has loaded the setting.
}
