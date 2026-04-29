/**
 * Wisk Automation - Background Service Worker
 * Handles downloads and extension lifecycle
 * 
 * PURE JAVASCRIPT VERSION - No build tools required!
 */

// Open side panel when extension icon is clicked
chrome.action.onClicked.addListener((tab) => {
  if (tab.id) {
    chrome.sidePanel.open({ tabId: tab.id });
  }
});

// Handle messages from content script and sidebar
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'DOWNLOAD_IMAGE') {
    handleDownload(message.url, message.filename, message.folderName)
      .then(downloadId => sendResponse({ success: true, downloadId }))
      .catch(error => sendResponse({ success: false, error: error.message }));
    return true; // Keep channel open for async response
  }

  if (message.type === 'OPEN_SIDE_PANEL') {
    if (sender.tab?.id) {
      chrome.sidePanel.open({ tabId: sender.tab.id });
      sendResponse({ success: true });
    } else {
      sendResponse({ success: false, error: 'No tab ID' });
    }
    return true;
  }
});

async function handleDownload(blobUrl, filename, folderName) {
  // Sanitize folder and file names
  const sanitizedFolder = sanitizeFilename(folderName);
  const sanitizedFilename = sanitizeFilename(filename);
  const fullPath = `${sanitizedFolder}/${sanitizedFilename}.png`;

  console.log(`[Background] Downloading: ${fullPath}`);

  return new Promise((resolve, reject) => {
    chrome.downloads.download(
      {
        url: blobUrl,
        filename: fullPath,
        saveAs: false,
        conflictAction: 'uniquify',
      },
      (downloadId) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
        } else if (downloadId === undefined) {
          reject(new Error('Download failed - no download ID returned'));
        } else {
          console.log(`[Background] Download started: ID ${downloadId}`);
          resolve(downloadId);
        }
      }
    );
  });
}

function sanitizeFilename(name) {
  return name
    .replace(/[<>:"/\\|?*]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
}

// Log when service worker starts
console.log('[Background] Wisk Automation service worker started');
