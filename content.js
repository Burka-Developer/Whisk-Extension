/**
 * Wisk Automation - Content Script
 * Handles DOM interaction with Google Whisk webpage
 * 
 * PURE JAVASCRIPT VERSION - No build tools required!
 */

// ============================================================================
// CONFIGURATION
// ============================================================================

const CONFIG = {
  // Selectors (using stable attributes where possible)
  SELECTORS: {
    TEXTAREA: 'textarea[placeholder*="Describe your idea"]',
    SUBMIT_BUTTON: 'button[aria-label="Submit prompt"]',
    IMAGE_CONTAINER: '.sc-7165b472-0',
    IMAGE_CARD: '.sc-12e568c9-0',
    IMAGE_ELEMENT: '.sc-12e568c9-0 img[src^="blob:"]',
    DOWNLOAD_BUTTON: 'button',
  },
  // Timing (in ms)
  TIMING: {
    POLL_INTERVAL: 500, // Poll more frequently
    IMAGE_GENERATION_TIMEOUT: 180000, // 3 minutes max
    DOWNLOAD_DELAY: 1500,
    BETWEEN_PROMPTS_DELAY: 3000,
    SUBMIT_WAIT: 1000,
    POST_IMAGE_WAIT: 3000, // Wait longer for images to stabilize
  },
  // Expected images per prompt
  IMAGES_PER_PROMPT: 1,
};

// ============================================================================
// STATE
// ============================================================================

let state = {
  isRunning: false,
  isPaused: false,
  currentPromptIndex: 0,
  totalPrompts: 0,
  folderName: '',
  prompts: [],
};

let abortController = null;

// Track all blob URLs we've already processed
let processedImageUrls = new Set();

// Track already completed indices (for resume)
let completedIndices = new Set();

// Track failed prompts for retry
let failedPrompts = [];
const MAX_RETRIES = 2;

// ============================================================================
// LOGGING
// ============================================================================

function log(level, message, data) {
  const prefix = `[Wisk]`;
  const timestamp = new Date().toLocaleTimeString();
  const fullMessage = `${prefix} [${timestamp}] ${message}`;

  switch (level) {
    case 'debug':
      console.debug(fullMessage, data ?? '');
      break;
    case 'info':
      console.info(fullMessage, data ?? '');
      break;
    case 'warn':
      console.warn(fullMessage, data ?? '');
      break;
    case 'error':
      console.error(fullMessage, data ?? '');
      break;
  }

  // Send log to sidebar (only info and above to reduce noise)
  if (level !== 'debug') {
    sendToSidebar({ type: 'LOG', level, message, data });
  }
}

// ============================================================================
// MESSAGING
// ============================================================================

function sendToSidebar(message) {
  chrome.runtime.sendMessage(message).catch(() => {
    // Sidebar might not be open - ignore errors
  });
}

function sendToBackground(message) {
  return chrome.runtime.sendMessage(message);
}

// Listen for messages from sidebar
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  log('debug', 'Received message', message.type);

  switch (message.type) {
    case 'START_PROCESSING':
      startProcessing(
        message.prompts, 
        message.folderName, 
        message.startFromIndex || 0,
        message.completedIndices || []
      );
      sendResponse({ success: true });
      break;

    case 'PAUSE_PROCESSING':
      state.isPaused = true;
      log('info', '⏸️ Processing paused');
      sendStatusUpdate();
      sendResponse({ success: true });
      break;

    case 'RESUME_PROCESSING':
      state.isPaused = false;
      log('info', '▶️ Processing resumed');
      sendStatusUpdate();
      sendResponse({ success: true });
      break;

    case 'STOP_PROCESSING':
      stopProcessing();
      sendResponse({ success: true });
      break;

    case 'GET_STATUS':
      sendStatusUpdate();
      sendResponse({ success: true, state });
      break;
  }

  return true;
});

function sendStatusUpdate() {
  sendToSidebar({ type: 'STATUS_UPDATE', state });
}

// ============================================================================
// DOM HELPERS
// ============================================================================

function $(selector) {
  return document.querySelector(selector);
}

function $$(selector) {
  return Array.from(document.querySelectorAll(selector));
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// ============================================================================
// WHISK DOM INTERACTION
// ============================================================================

function getTextarea() {
  return $(CONFIG.SELECTORS.TEXTAREA);
}

function getSubmitButton() {
  return $(CONFIG.SELECTORS.SUBMIT_BUTTON);
}

/**
 * Get number of image cards on page
 */
function getImageCardCount() {
  return $$('.sc-12e568c9-0').length;
}

/**
 * Get all images that are fully loaded
 */
function getAllLoadedImages() {
  const images = $$(CONFIG.SELECTORS.IMAGE_ELEMENT);
  return images.filter(img => 
    img.src && 
    img.src.startsWith('blob:') && 
    img.complete && 
    img.naturalWidth > 0
  );
}

/**
 * Get all current image blob URLs from the page
 */
function getAllImageUrls() {
  const images = $$(CONFIG.SELECTORS.IMAGE_ELEMENT);
  return images
    .filter(img => img.complete && img.naturalWidth > 0)
    .map(img => img.src)
    .filter(src => src && src.startsWith('blob:'));
}

/**
 * Get images that we haven't processed yet (must be fully loaded)
 */
function getUnprocessedImages() {
  const images = $$(CONFIG.SELECTORS.IMAGE_ELEMENT);
  return images.filter(img => 
    img.src && 
    img.src.startsWith('blob:') && 
    img.complete && 
    img.naturalWidth > 0 &&
    !processedImageUrls.has(img.src)
  );
}

async function setPromptText(text) {
  const textarea = getTextarea();
  if (!textarea) {
    throw new Error('Textarea not found on page');
  }

  // Focus and clear
  textarea.focus();
  textarea.value = '';
  textarea.dispatchEvent(new Event('input', { bubbles: true }));
  await sleep(100);

  // Set new text
  textarea.value = text;
  textarea.dispatchEvent(new Event('input', { bubbles: true }));
  
  // Also try setting via execCommand for React compatibility
  textarea.select();
  document.execCommand('insertText', false, text);

  log('info', `📝 Entered prompt: "${text.substring(0, 40)}..."`);
}

async function clickSubmit(signal) {
  const button = getSubmitButton();
  if (!button) {
    throw new Error('Submit button not found');
  }

  // Wait for button to be enabled (max 10 seconds)
  let attempts = 0;
  while (button.disabled && attempts < 20) {
    if (signal.aborted) throw new Error('Operation aborted');
    log('debug', `Waiting for submit button to enable... (attempt ${attempts + 1})`);
    await sleep(500);
    attempts++;
  }

  if (button.disabled) {
    throw new Error('Submit button remained disabled after 10 seconds');
  }

  button.click();
  log('info', '🚀 Clicked submit - generating images...');
}

/**
 * Wait for new images to appear that we haven't seen before
 */
async function waitForNewImages(expectedCount, signal) {
  const startTime = Date.now();
  let lastLogTime = 0;
  const initialCardCount = getImageCardCount();
  const initialLoadedCount = getAllLoadedImages().length;

  log('info', `⏳ Waiting for ${expectedCount} new images... (${initialCardCount} cards, ${initialLoadedCount} loaded initially)`);

  while (Date.now() - startTime < CONFIG.TIMING.IMAGE_GENERATION_TIMEOUT) {
    if (signal.aborted) {
      throw new Error('Operation aborted');
    }

    // Handle pause
    while (state.isPaused && !signal.aborted) {
      await sleep(CONFIG.TIMING.POLL_INTERVAL);
    }

    const unprocessedImages = getUnprocessedImages();
    const currentCards = getImageCardCount();
    const currentLoaded = getAllLoadedImages().length;
    
    // Log every 5 seconds
    const now = Date.now();
    if (now - lastLogTime > 5000) {
      const elapsed = Math.round((now - startTime) / 1000);
      log('info', `⏳ Found ${unprocessedImages.length}/${expectedCount} new images (${elapsed}s elapsed, ${currentCards} cards, ${currentLoaded} loaded)`);
      lastLogTime = now;
    }

    if (unprocessedImages.length >= expectedCount) {
      log('info', `✅ Found ${unprocessedImages.length} new images!`);
      // Wait for images to fully load and stabilize
      await sleep(CONFIG.TIMING.POST_IMAGE_WAIT);
      
      // Re-verify after wait
      const finalImages = getUnprocessedImages();
      if (finalImages.length >= expectedCount) {
        return finalImages.slice(0, expectedCount);
      }
      // If images changed during wait, continue loop
      log('info', `⏳ Images changed during stabilization, re-checking...`);
    }

    await sleep(CONFIG.TIMING.POLL_INTERVAL);
  }

  // Timeout - but return whatever we found
  const found = getUnprocessedImages();
  if (found.length > 0) {
    log('warn', `⚠️ Timeout, but found ${found.length} images. Proceeding...`);
    return found;
  }

  throw new Error(`Timeout: No new images after ${CONFIG.TIMING.IMAGE_GENERATION_TIMEOUT / 1000} seconds`);
}

/**
 * Generate a short filename from the first 3-5 words of the prompt
 */
function generateFilenameFromPrompt(promptText) {
  const words = promptText.trim().split(/\s+/);
  // Use first 3-5 words: use 5 if prompt has enough words, otherwise use what's available (min 3)
  const wordCount = Math.min(Math.max(3, Math.min(words.length, 5)), words.length);
  const nameWords = words.slice(0, wordCount).join(' ');
  // Sanitize for filesystem: remove special chars, limit length
  return nameWords
    .replace(/[<>:"/\\|?*]/g, '')
    .replace(/\s+/g, '_')
    .substring(0, 80);
}

async function downloadImage(blobUrl, promptIndex, imageIndex, folderName, promptText) {
  const filename = generateFilenameFromPrompt(promptText);

  log('info', `💾 Downloading: ${filename}`);

  sendToSidebar({
    type: 'IMAGE_DOWNLOADING',
    promptIndex,
    imageIndex,
  });

  try {
    const response = await sendToBackground({
      type: 'DOWNLOAD_IMAGE',
      url: blobUrl,
      filename,
      folderName,
    });

    if (!response.success) {
      throw new Error(response.error || 'Download failed');
    }

    sendToSidebar({
      type: 'IMAGE_DOWNLOADED',
      promptIndex,
      imageIndex,
      filename,
    });

    log('info', `✅ Downloaded: ${filename}`);
  } catch (error) {
    log('error', `❌ Download failed for ${filename}: ${error.message}`);
    throw error;
  }
}

// ============================================================================
// MAIN PROCESSING LOGIC
// ============================================================================

async function startProcessing(prompts, folderName, startFromIndex = 0, previouslyCompleted = []) {
  if (state.isRunning) {
    log('warn', 'Processing already running');
    return;
  }

  // Reset processed images tracker
  processedImageUrls = new Set();
  
  // Set up completed indices from resume data
  completedIndices = new Set(previouslyCompleted);
  
  // Mark all currently visible images as "already processed" so we don't download them
  const existingUrls = getAllImageUrls();
  existingUrls.forEach(url => processedImageUrls.add(url));
  log('info', `📸 Found ${existingUrls.length} existing images (will skip these)`);

  // Initialize state
  state = {
    isRunning: true,
    isPaused: false,
    currentPromptIndex: startFromIndex,
    totalPrompts: prompts.length,
    folderName,
    prompts: prompts.map((text, index) => ({
      index,
      text,
      status: completedIndices.has(index) ? 'completed' : 'pending',
    })),
  };

  abortController = new AbortController();

  const alreadyCompleted = completedIndices.size;
  const remaining = prompts.length - alreadyCompleted;
  
  if (alreadyCompleted > 0) {
    log('info', `🔄 Resuming: ${alreadyCompleted} completed, ${remaining} remaining → folder: "${folderName}"`);
  } else {
    log('info', `🎬 Starting: ${prompts.length} prompts → folder: "${folderName}"`);
  }
  
  sendStatusUpdate();

  try {
    await processAllPrompts(abortController.signal);

    log('info', '🎉 All prompts completed!');
    sendToSidebar({ type: 'PROCESSING_COMPLETE' });
  } catch (error) {
    if (error.message !== 'Operation aborted') {
      log('error', `Processing failed: ${error.message}`);
    }
  } finally {
    state.isRunning = false;
    sendStatusUpdate();
  }
}

async function processAllPrompts(signal) {
  // Reset failed prompts tracker
  failedPrompts = [];

  for (let i = 0; i < state.prompts.length; i++) {
    if (signal.aborted) break;

    // Skip already completed prompts (resume support)
    if (completedIndices.has(i)) {
      log('info', `⏭️ Skipping prompt ${i + 1} (already completed)`);
      continue;
    }

    // Handle pause
    while (state.isPaused && !signal.aborted) {
      await sleep(CONFIG.TIMING.POLL_INTERVAL);
    }

    if (signal.aborted) break;

    state.currentPromptIndex = i;
    sendStatusUpdate();
    
    const success = await processPrompt(i, signal);
    
    // Track failed prompts for retry
    if (!success) {
      failedPrompts.push(i);
    }

    // Delay between prompts
    if (i < state.prompts.length - 1 && !signal.aborted) {
      log('info', `⏱️ Waiting ${CONFIG.TIMING.BETWEEN_PROMPTS_DELAY / 1000}s before next prompt...`);
      await sleep(CONFIG.TIMING.BETWEEN_PROMPTS_DELAY);
    }
  }

  // Retry failed prompts
  if (failedPrompts.length > 0 && !signal.aborted) {
    await retryFailedPrompts(signal);
  }
}

async function processPrompt(index, signal, retryAttempt = 0) {
  const prompt = state.prompts[index];
  const retryLabel = retryAttempt > 0 ? ` (retry ${retryAttempt}/${MAX_RETRIES})` : '';

  log('info', `\n${'='.repeat(50)}`);
  log('info', `📌 PROMPT ${index + 1}/${state.totalPrompts}${retryLabel}`);
  log('info', `${'='.repeat(50)}`);

  prompt.status = 'processing';
  sendToSidebar({ type: 'PROMPT_STARTED', index });
  sendStatusUpdate();

  try {
    // Step 1: Enter the prompt
    await setPromptText(prompt.text);
    await sleep(CONFIG.TIMING.SUBMIT_WAIT);

    // Step 2: Click submit
    await clickSubmit(signal);

    // Step 3: Wait for new images
    const newImages = await waitForNewImages(CONFIG.IMAGES_PER_PROMPT, signal);

    if (newImages.length === 0) {
      throw new Error('No new images found after generation');
    }

    log('info', `📥 Downloading ${newImages.length} images...`);

    // Step 4: Download each image
    prompt.status = 'downloading';
    sendStatusUpdate();

    for (let imgIndex = 0; imgIndex < newImages.length; imgIndex++) {
      if (signal.aborted) break;

      const img = newImages[imgIndex];
      
      // Mark as processed BEFORE downloading so we don't reprocess
      processedImageUrls.add(img.src);
      
      await downloadImage(img.src, index, imgIndex, state.folderName, prompt.text);
      await sleep(CONFIG.TIMING.DOWNLOAD_DELAY);
    }

    prompt.status = 'completed';
    prompt.error = undefined;
    sendToSidebar({ type: 'PROMPT_COMPLETED', index });
    log('info', `✅ Prompt ${index + 1} completed successfully!`);
    sendStatusUpdate();
    return true;

  } catch (error) {
    prompt.status = 'error';
    prompt.error = error.message;
    sendToSidebar({
      type: 'PROMPT_ERROR',
      index,
      error: error.message,
    });
    log('error', `❌ Prompt ${index + 1} failed: ${error.message}`);
    sendStatusUpdate();
    return false;
  }
}

/**
 * Retry all failed prompts
 */
async function retryFailedPrompts(signal) {
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    if (signal.aborted || failedPrompts.length === 0) break;

    const toRetry = [...failedPrompts];
    failedPrompts = [];

    log('info', `\n${'🔄'.repeat(25)}`);
    log('info', `🔄 RETRY ATTEMPT ${attempt}/${MAX_RETRIES}: ${toRetry.length} failed prompts`);
    log('info', `${'🔄'.repeat(25)}`);

    // Wait a bit longer before retrying (page may need to stabilize)
    log('info', `⏳ Waiting 10s before retry...`);
    await sleep(10000);

    for (const promptIndex of toRetry) {
      if (signal.aborted) break;

      // Handle pause
      while (state.isPaused && !signal.aborted) {
        await sleep(CONFIG.TIMING.POLL_INTERVAL);
      }

      if (signal.aborted) break;

      state.currentPromptIndex = promptIndex;
      sendStatusUpdate();

      const success = await processPrompt(promptIndex, signal, attempt);

      if (!success) {
        failedPrompts.push(promptIndex);
      }

      // Delay between retries
      if (!signal.aborted) {
        log('info', `⏱️ Waiting ${CONFIG.TIMING.BETWEEN_PROMPTS_DELAY / 1000}s before next...`);
        await sleep(CONFIG.TIMING.BETWEEN_PROMPTS_DELAY);
      }
    }

    // If all retries succeeded, exit early
    if (failedPrompts.length === 0) {
      log('info', `✅ All retries succeeded!`);
      break;
    }
  }

  // Log final status
  if (failedPrompts.length > 0) {
    log('error', `⚠️ ${failedPrompts.length} prompts still failed after ${MAX_RETRIES} retries: ${failedPrompts.map(i => i + 1).join(', ')}`);
    sendToSidebar({
      type: 'LOG',
      level: 'error',
      message: `⚠️ Failed prompts after retries: ${failedPrompts.map(i => `#${i + 1}`).join(', ')}`,
    });
  }
}

function stopProcessing() {
  log('info', '⏹️ Stopping processing...');
  abortController?.abort();
  state.isRunning = false;
  state.isPaused = false;
  sendStatusUpdate();
}

// ============================================================================
// INITIALIZATION
// ============================================================================

function init() {
  // Check if we're on the right page
  if (!window.location.href.includes('labs.google/fx/tools/whisk')) {
    console.log('[Wisk] Not on Whisk page, extension inactive');
    return;
  }

  log('info', '🔌 Wisk Automation loaded and ready!');
  
  // Log current page state for debugging
  const textarea = getTextarea();
  const submitBtn = getSubmitButton();
  const existingImages = getAllImageUrls();
  
  log('info', `Page state: textarea=${!!textarea}, submit=${!!submitBtn}, images=${existingImages.length}`);
}

init();
