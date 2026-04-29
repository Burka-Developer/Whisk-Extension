/**
 * Wisk Automation - Sidebar Script
 * Handles UI logic and communication with content script
 * 
 * PURE JAVASCRIPT VERSION - No build tools required!
 */

// ============================================================================
// DOM ELEMENTS
// ============================================================================

const elements = {
  // Status
  statusIndicator: document.getElementById('statusIndicator'),
  statusText: document.getElementById('statusText'),
  projectId: document.getElementById('projectId'),
  projectIdText: document.getElementById('projectIdText'),

  // Stats Bar
  statsBar: document.getElementById('statsBar'),
  statPrompts: document.getElementById('statPrompts'),
  statImages: document.getElementById('statImages'),
  statFailed: document.getElementById('statFailed'),

  // Tabs
  mainTab: document.getElementById('mainTab'),
  logsTab: document.getElementById('logsTab'),
  logBadge: document.getElementById('logBadge'),

  // Input
  fileInput: document.getElementById('fileInput'),
  fileName: document.getElementById('fileName'),
  manualPrompts: document.getElementById('manualPrompts'),
  folderName: document.getElementById('folderName'),

  // Preview
  promptsPreview: document.getElementById('promptsPreview'),
  promptsHeader: document.getElementById('promptsHeader'),
  promptsContent: document.getElementById('promptsContent'),
  promptCount: document.getElementById('promptCount'),
  promptsList: document.getElementById('promptsList'),

  // Resume section
  resumeSection: document.getElementById('resumeSection'),
  resumeInfo: document.getElementById('resumeInfo'),
  resumeBtn: document.getElementById('resumeBtn'),
  clearProgressBtn: document.getElementById('clearProgressBtn'),

  // Controls
  startBtn: document.getElementById('startBtn'),
  pauseBtn: document.getElementById('pauseBtn'),
  stopBtn: document.getElementById('stopBtn'),

  // Progress
  progressSection: document.getElementById('progressSection'),
  progressFill: document.getElementById('progressFill'),
  progressText: document.getElementById('progressText'),
  progressEta: document.getElementById('progressEta'),
  currentPromptPreview: document.getElementById('currentPromptPreview'),

  // Logs
  clearLogsBtn: document.getElementById('clearLogsBtn'),
  logsContainer: document.getElementById('logsContainer'),
};

// ============================================================================
// STATE
// ============================================================================

let prompts = [];
let state = null;
let currentFileId = '';
let currentFilePath = '';
let savedProgress = null;
let currentProjectId = '';
let processingStartTime = null;
let currentLogFilter = 'all';
let unreadLogCount = 0;
let downloadedImagesCount = 0;
let failedPromptsCount = 0;
const IMAGES_PER_PROMPT = 1;

// ============================================================================
// PROJECT ID HELPERS
// ============================================================================

function extractProjectId(url) {
  if (!url) return null;
  const match = url.match(/\/project\/([a-f0-9-]+)/i);
  return match ? match[1] : null;
}

async function getCurrentProjectId() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.url) {
      return extractProjectId(tab.url);
    }
  } catch (e) {
    console.error('Failed to get project ID:', e);
  }
  return null;
}

function updateProjectIdDisplay(projectId) {
  currentProjectId = projectId || '';
  if (projectId) {
    const shortId = projectId.substring(0, 8) + '...';
    elements.projectIdText.textContent = shortId;
    elements.projectId.classList.add('active');
    elements.projectId.title = `Project: ${projectId}`;
  } else {
    elements.projectIdText.textContent = 'No project';
    elements.projectId.classList.remove('active');
    elements.projectId.title = 'No project loaded';
  }
}

// ============================================================================
// STORAGE HELPERS
// ============================================================================

function generateFileId(filePath, fileName) {
  // Create a unique ID from path and name
  return btoa(unescape(encodeURIComponent(`${filePath}|${fileName}`))).replace(/[/+=]/g, '_');
}

function generateProgressKey(fileId, projectId) {
  // Include projectId in key for project-specific progress
  if (projectId) {
    return `progress_${projectId}_${fileId}`;
  }
  return `progress_${fileId}`;
}

async function loadSavedProgress(fileId, projectId) {
  const key = generateProgressKey(fileId, projectId);
  return new Promise((resolve) => {
    chrome.storage.local.get([key], (result) => {
      resolve(result[key] || null);
    });
  });
}

async function saveProgress(progress) {
  const key = generateProgressKey(progress.fileId, progress.projectId);
  await chrome.storage.local.set({ [key]: progress });
}

async function clearProgress(fileId, projectId) {
  const key = generateProgressKey(fileId, projectId);
  await chrome.storage.local.remove([key]);
}

async function saveCurrentState() {
  if (!currentFileId || prompts.length === 0 || !state) return;
  
  const completedIndices = savedProgress?.completedIndices || [];
  const updatedProgress = {
    fileId: currentFileId,
    projectId: currentProjectId,
    fileName: elements.fileName.textContent || 'unknown',
    filePath: currentFilePath,
    folderName: elements.folderName.value,
    totalPrompts: prompts.length,
    completedIndices,
    lastUpdated: Date.now(),
    prompts,
    isProcessing: state.isRunning,
    currentIndex: state.currentPromptIndex,
  };
  savedProgress = updatedProgress;
  await saveProgress(updatedProgress);
}

// ============================================================================
// TAB & FILTER MANAGEMENT
// ============================================================================

function initTabs() {
  const tabBtns = document.querySelectorAll('.tab-btn');
  tabBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      const tabName = btn.dataset.tab;
      switchTab(tabName);
    });
  });
}

function switchTab(tabName) {
  const tabBtns = document.querySelectorAll('.tab-btn');
  const mainTab = elements.mainTab;
  const logsTab = elements.logsTab;
  
  tabBtns.forEach(btn => {
    btn.classList.toggle('active', btn.dataset.tab === tabName);
  });
  
  if (tabName === 'main') {
    mainTab.classList.add('active');
    logsTab.classList.remove('active');
  } else {
    mainTab.classList.remove('active');
    logsTab.classList.add('active');
    // Clear unread count when viewing logs
    unreadLogCount = 0;
    updateLogBadge();
  }
}

function initLogFilters() {
  const filterBtns = document.querySelectorAll('.filter-btn');
  filterBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      const filter = btn.dataset.filter;
      setLogFilter(filter);
    });
  });
}

function setLogFilter(filter) {
  currentLogFilter = filter;
  
  const filterBtns = document.querySelectorAll('.filter-btn');
  filterBtns.forEach(btn => {
    btn.classList.toggle('active', btn.dataset.filter === filter);
  });
  
  // Apply filter to existing logs
  const logs = elements.logsContainer.querySelectorAll('.log-entry');
  logs.forEach(log => {
    const shouldShow = filter === 'all' || 
      (filter === 'success' && log.classList.contains('log-type-success')) ||
      (filter === 'error' && log.classList.contains('log-type-error')) ||
      (filter === 'download' && log.classList.contains('log-type-download'));
    log.style.display = shouldShow ? 'flex' : 'none';
  });
}

function updateLogBadge() {
  if (unreadLogCount > 0) {
    elements.logBadge.textContent = unreadLogCount > 99 ? '99+' : unreadLogCount.toString();
    elements.logBadge.style.display = 'block';
  } else {
    elements.logBadge.style.display = 'none';
  }
}

function initCollapsibleSections() {
  const promptsHeader = elements.promptsHeader;
  const promptsPreview = elements.promptsPreview;
  
  if (promptsHeader && promptsPreview) {
    promptsHeader.addEventListener('click', () => {
      promptsPreview.classList.toggle('collapsed');
    });
  }
}

// ============================================================================
// TIME FORMATTING
// ============================================================================

function formatTime(seconds) {
  if (seconds < 60) return `${Math.round(seconds)}s`;
  if (seconds < 3600) {
    const mins = Math.floor(seconds / 60);
    const secs = Math.round(seconds % 60);
    return `${mins}m ${secs}s`;
  }
  const hours = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  return `${hours}h ${mins}m`;
}

// ============================================================================
// LOGGING
// ============================================================================

function addLog(level, message, logType) {
  const entry = document.createElement('div');
  
  // Determine log type from message or explicit type
  let type = logType || 'info';
  if (!logType) {
    if (message.includes('✅') || message.includes('✓') || message.includes('Complete') || message.includes('success')) {
      type = 'success';
    } else if (level === 'error' || message.includes('❌') || message.includes('✗') || message.includes('fail')) {
      type = 'error';
    } else if (level === 'warn' || message.includes('⚠️') || message.includes('Warning')) {
      type = 'warning';
    } else if (message.includes('💾') || message.includes('Download') || message.includes('📥')) {
      type = 'download';
    } else if (message.includes('remaining') || message.includes('⏳') || message.includes('Waiting')) {
      type = 'remaining';
    }
  }

  entry.className = `log-entry log-${level} log-type-${type}`;

  const time = new Date().toLocaleTimeString();
  entry.innerHTML = `<span class="log-time">[${time}]</span> <span class="log-message">${escapeHtml(message)}</span>`;

  // Apply current filter
  const shouldShow = currentLogFilter === 'all' ||
    (currentLogFilter === 'success' && type === 'success') ||
    (currentLogFilter === 'error' && type === 'error') ||
    (currentLogFilter === 'download' && type === 'download');
  entry.style.display = shouldShow ? 'flex' : 'none';

  elements.logsContainer.appendChild(entry);
  elements.logsContainer.scrollTop = elements.logsContainer.scrollHeight;

  // Update unread count if logs tab not active
  if (!elements.logsTab.classList.contains('active')) {
    unreadLogCount++;
    updateLogBadge();
  }

  // Keep only last 100 logs
  while (elements.logsContainer.children.length > 100) {
    elements.logsContainer.removeChild(elements.logsContainer.firstChild);
  }
}

function clearLogs() {
  elements.logsContainer.innerHTML = '';
  addLog('info', 'Logs cleared');
}

// ============================================================================
// UI UPDATES
// ============================================================================

function setStatus(status, text) {
  elements.statusIndicator.className = `status-indicator ${status}`;
  elements.statusText.textContent = text;
}

function updatePromptsList() {
  if (prompts.length === 0) {
    elements.promptsPreview.style.display = 'none';
    return;
  }

  elements.promptsPreview.style.display = 'block';
  elements.promptCount.textContent = prompts.length.toString();

  // Get completed indices from saved progress
  const completedIndices = new Set(savedProgress?.completedIndices || []);

  elements.promptsList.innerHTML = prompts
    .map((prompt, index) => {
      const promptState = state?.prompts[index];
      let statusClass = promptState?.status || '';
      
      // Override with saved progress if available
      if (completedIndices.has(index) && !promptState) {
        statusClass = 'completed';
      }
      
      const truncated = prompt.length > 50 ? prompt.substring(0, 50) + '...' : prompt;

      return `
        <div class="prompt-item ${statusClass}" data-index="${index}">
          <span class="prompt-number">#${index + 1}</span>
          <span class="prompt-text" title="${escapeHtml(prompt)}">${escapeHtml(truncated)}</span>
          ${completedIndices.has(index) ? '<span class="prompt-done">✓</span>' : ''}
        </div>
      `;
    })
    .join('');
}

function updateResumeSection() {
  if (savedProgress && savedProgress.completedIndices.length > 0 && savedProgress.completedIndices.length < savedProgress.totalPrompts) {
    elements.resumeSection.style.display = 'block';
    const remaining = savedProgress.totalPrompts - savedProgress.completedIndices.length;
    const lastDate = new Date(savedProgress.lastUpdated).toLocaleString();
    elements.resumeInfo.innerHTML = `
      <strong>Previous session found!</strong><br>
      File: ${escapeHtml(savedProgress.fileName)}<br>
      Completed: ${savedProgress.completedIndices.length}/${savedProgress.totalPrompts} prompts<br>
      Remaining: ${remaining} prompts<br>
      Last updated: ${lastDate}
    `;
  } else {
    elements.resumeSection.style.display = 'none';
  }
}

function updateProgress(current, total) {
  const percent = total > 0 ? (current / total) * 100 : 0;
  elements.progressFill.style.width = `${percent}%`;
  elements.progressText.textContent = `${current} / ${total} prompts`;
  
  // Calculate ETA
  if (processingStartTime && current > 0 && current < total) {
    const elapsed = (Date.now() - processingStartTime) / 1000;
    const avgTimePerPrompt = elapsed / current;
    const remaining = (total - current) * avgTimePerPrompt;
    elements.progressEta.textContent = `ETA: ${formatTime(remaining)}`;
  } else {
    elements.progressEta.textContent = '';
  }
  
  // Update stats bar
  updateStatsBar(current, total);
}

function updateStatsBar(completedPrompts = 0, totalPrompts = 0) {
  if (prompts.length === 0) {
    elements.statsBar.style.display = 'none';
    return;
  }
  
  elements.statsBar.style.display = 'flex';
  
  // Prompts: completed/total
  const promptsTotal = totalPrompts || prompts.length;
  elements.statPrompts.textContent = `${completedPrompts}/${promptsTotal}`;
  
  // Images: downloaded/expected
  const expectedImages = promptsTotal * IMAGES_PER_PROMPT;
  elements.statImages.textContent = `${downloadedImagesCount}/${expectedImages}`;
  
  // Failed prompts
  elements.statFailed.textContent = failedPromptsCount.toString();
  
  // Add color classes
  const failedItem = elements.statFailed.parentElement;
  if (failedItem) {
    if (failedPromptsCount > 0) {
      failedItem.classList.add('error');
    } else {
      failedItem.classList.remove('error');
    }
  }
}

function updateCurrentPromptPreview(index) {
  if (index >= 0 && index < prompts.length) {
    const prompt = prompts[index];
    const truncated = prompt.length > 100 ? prompt.substring(0, 100) + '...' : prompt;
    elements.currentPromptPreview.textContent = `▶ ${truncated}`;
    elements.currentPromptPreview.style.display = 'block';
  } else {
    elements.currentPromptPreview.style.display = 'none';
  }
}

function updateControls(isRunning, isPaused) {
  const hasPrompts = prompts.length > 0;
  const hasFolderName = elements.folderName.value.trim().length > 0;

  elements.startBtn.disabled = isRunning || !hasPrompts || !hasFolderName;
  elements.pauseBtn.disabled = !isRunning;
  elements.pauseBtn.textContent = isPaused ? '▶️ Resume' : '⏸️ Pause';
  elements.stopBtn.disabled = !isRunning;

  // Show/hide progress section
  elements.progressSection.style.display = isRunning ? 'block' : 'none';
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

// ============================================================================
// PROMPT PARSING
// ============================================================================

/**
 * Parse prompts from text. Supports two formats:
 * 1. Simple: One prompt per line
 * 2. Multi-line: Prompts separated by "IMAGE PROMPT X" headers
 */
function parsePrompts(text) {
  // Check if this is a multi-line format with "IMAGE PROMPT" headers
  const hasImagePromptHeaders = /^IMAGE PROMPT \d+/im.test(text);
  
  if (hasImagePromptHeaders) {
    return parseMultiLinePrompts(text);
  }
  
  // Simple format: one prompt per line
  return text
    .split('\n')
    .map(line => line.trim())
    .filter(line => line.length > 0);
}

/**
 * Parse multi-line prompts separated by "IMAGE PROMPT X" headers.
 * Each prompt includes all text until the next header.
 */
function parseMultiLinePrompts(text) {
  const prompts = [];
  
  // Split by IMAGE PROMPT headers (keeping the header as delimiter info)
  // Match "IMAGE PROMPT" followed by a number, with optional text on the same line
  const parts = text.split(/^IMAGE PROMPT \d+\s*/im);
  
  // First element is usually empty or content before first header
  for (let i = 1; i < parts.length; i++) {
    const promptText = parts[i].trim();
    if (promptText.length > 0) {
      // Join all lines into a single prompt, preserving structure
      const cleanedPrompt = promptText
        .split('\n')
        .map(line => line.trim())
        .filter(line => line.length > 0)
        .join(' ');
      
      if (cleanedPrompt.length > 0) {
        prompts.push(cleanedPrompt);
      }
    }
  }
  
  return prompts;
}

function handleFileSelect(file) {
  elements.fileName.textContent = file.name;

  // Use webkitRelativePath if available, otherwise use name
  const filePath = file.webkitRelativePath || file.name;
  currentFilePath = filePath;
  currentFileId = generateFileId(filePath, file.name);

  // Auto-set folder name from file name (without extension)
  const folderName = file.name.replace(/\.[^/.]+$/, '');
  elements.folderName.value = folderName;

  const reader = new FileReader();
  reader.onload = async (e) => {
    const content = e.target?.result;
    prompts = parsePrompts(content);
    elements.manualPrompts.value = content;
    
    // Check for saved progress with current project
    savedProgress = await loadSavedProgress(currentFileId, currentProjectId);
    
    updatePromptsList();
    updateResumeSection();
    updateControls(false, false);
    
    if (savedProgress && savedProgress.completedIndices.length > 0) {
      const remaining = savedProgress.totalPrompts - savedProgress.completedIndices.length;
      addLog('info', `Loaded ${prompts.length} prompts from ${file.name}`, 'info');
      addLog('info', `📋 Found saved progress: ${savedProgress.completedIndices.length} completed, ${remaining} remaining`, 'remaining');
    } else {
      addLog('info', `Loaded ${prompts.length} prompts from ${file.name}`, 'info');
    }
  };
  reader.onerror = () => {
    addLog('error', `Failed to read file: ${file.name}`);
  };
  reader.readAsText(file);
}

function handleManualInput() {
  prompts = parsePrompts(elements.manualPrompts.value);
  // For manual input, create a simple file ID
  currentFileId = generateFileId('manual', `manual_${Date.now()}`);
  currentFilePath = 'manual';
  savedProgress = null;
  updatePromptsList();
  updateResumeSection();
  updateControls(false, false);
}

// ============================================================================
// COMMUNICATION
// ============================================================================

async function sendToContentScript(message) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

  if (!tab?.id) {
    addLog('error', 'No active tab found');
    throw new Error('No active tab');
  }

  if (!tab.url?.includes('labs.google/fx/tools/whisk')) {
    addLog('error', 'Please navigate to Google Whisk first');
    throw new Error('Not on Whisk page');
  }

  return chrome.tabs.sendMessage(tab.id, message);
}

// Listen for messages from content script
chrome.runtime.onMessage.addListener((message) => {
  switch (message.type) {
    case 'STATUS_UPDATE':
      state = message.state;
      updatePromptsList();
      updateProgress(
        state.prompts.filter(p => p.status === 'completed').length,
        state.totalPrompts
      );
      updateControls(state.isRunning, state.isPaused);
      updateCurrentPromptPreview(state.currentPromptIndex);

      if (state.isRunning) {
        setStatus(
          state.isPaused ? 'paused' : 'processing',
          state.isPaused ? 'Paused' : `Processing prompt ${state.currentPromptIndex + 1}/${state.totalPrompts}`
        );
      }
      break;

    case 'PROMPT_STARTED':
      addLog('info', `Started prompt #${message.index + 1}`);
      updateCurrentPromptPreview(message.index);
      break;

    case 'PROMPT_COMPLETED':
      addLog('info', `✓ Completed prompt #${message.index + 1}`, 'success');
      // Save progress
      if (currentFileId && prompts.length > 0) {
        const completedIndices = savedProgress?.completedIndices || [];
        if (!completedIndices.includes(message.index)) {
          completedIndices.push(message.index);
        }
        savedProgress = {
          fileId: currentFileId,
          projectId: currentProjectId,
          fileName: elements.fileName.textContent || 'unknown',
          filePath: currentFilePath,
          folderName: elements.folderName.value,
          totalPrompts: prompts.length,
          completedIndices,
          lastUpdated: Date.now(),
          prompts,
          isProcessing: true,
          currentIndex: message.index,
        };
        saveProgress(savedProgress);
      }
      break;

    case 'PROMPT_ERROR':
      addLog('error', `✗ Prompt #${message.index + 1} failed: ${message.error}`);
      failedPromptsCount++;
      updateStatsBar();
      break;

    case 'IMAGE_DOWNLOADING':
      addLog('debug', `Downloading image ${message.imageIndex + 1} for prompt #${message.promptIndex + 1}`, 'download');
      break;

    case 'IMAGE_DOWNLOADED':
      addLog('info', `💾 Downloaded: ${message.filename}`, 'download');
      downloadedImagesCount++;
      updateStatsBar();
      break;

    case 'PROCESSING_COMPLETE':
      setStatus('ready', 'Complete!');
      addLog('info', '🎉 All prompts processed successfully!', 'success');
      processingStartTime = null;
      // Clear saved progress when complete
      if (currentFileId) {
        clearProgress(currentFileId, currentProjectId);
        savedProgress = null;
        updateResumeSection();
      }
      updateControls(false, false);
      break;

    case 'LOG':
      addLog(message.level, message.message);
      break;
  }
});

// ============================================================================
// EVENT HANDLERS
// ============================================================================

elements.fileInput.addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  if (file) {
    handleFileSelect(file);
  }
});

elements.manualPrompts.addEventListener('input', handleManualInput);

elements.folderName.addEventListener('input', () => {
  updateControls(state?.isRunning ?? false, state?.isPaused ?? false);
});

elements.startBtn.addEventListener('click', async () => {
  const folderName = elements.folderName.value.trim();

  if (prompts.length === 0) {
    addLog('error', 'No prompts to process');
    return;
  }

  if (!folderName) {
    addLog('error', 'Please enter a folder name');
    return;
  }

  try {
    addLog('info', `Starting processing: ${prompts.length} prompts`, 'info');
    setStatus('processing', 'Starting...');
    processingStartTime = Date.now();
    downloadedImagesCount = 0;
    failedPromptsCount = 0;
    updateStatsBar(0, prompts.length);

    await sendToContentScript({
      type: 'START_PROCESSING',
      prompts,
      folderName,
    });

    updateControls(true, false);
  } catch (error) {
    addLog('error', `Failed to start: ${error.message}`);
    setStatus('error', 'Failed to start');
    processingStartTime = null;
  }
});

// Resume button handler
elements.resumeBtn?.addEventListener('click', async () => {
  if (!savedProgress) return;
  
  const folderName = elements.folderName.value.trim() || savedProgress.folderName;
  
  try {
    const remaining = savedProgress.totalPrompts - savedProgress.completedIndices.length;
    addLog('info', `🔄 Resuming: ${remaining} prompts remaining`, 'remaining');
    setStatus('processing', 'Resuming...');
    processingStartTime = Date.now();
    // For resume, set downloaded count based on completed prompts
    downloadedImagesCount = savedProgress.completedIndices.length * IMAGES_PER_PROMPT;
    failedPromptsCount = 0;
    updateStatsBar(savedProgress.completedIndices.length, savedProgress.totalPrompts);

    // Find the first non-completed index
    const startFromIndex = findNextIncompleteIndex(savedProgress.completedIndices, savedProgress.totalPrompts);

    await sendToContentScript({
      type: 'START_PROCESSING',
      prompts,
      folderName,
      startFromIndex,
      completedIndices: savedProgress.completedIndices,
    });

    updateControls(true, false);
    elements.resumeSection.style.display = 'none';
  } catch (error) {
    addLog('error', `Failed to resume: ${error.message}`);
    setStatus('error', 'Failed to resume');
    processingStartTime = null;
  }
});

// Clear progress button handler  
elements.clearProgressBtn?.addEventListener('click', async () => {
  if (currentFileId) {
    await clearProgress(currentFileId, currentProjectId);
    savedProgress = null;
    updateResumeSection();
    updatePromptsList();
    addLog('info', '🗑️ Cleared saved progress', 'info');
  }
});

function findNextIncompleteIndex(completedIndices, total) {
  for (let i = 0; i < total; i++) {
    if (!completedIndices.includes(i)) {
      return i;
    }
  }
  return 0;
}

elements.pauseBtn.addEventListener('click', async () => {
  try {
    const isPaused = state?.isPaused ?? false;
    await sendToContentScript({
      type: isPaused ? 'RESUME_PROCESSING' : 'PAUSE_PROCESSING',
    });
  } catch (error) {
    addLog('error', `Failed: ${error.message}`);
  }
});

elements.stopBtn.addEventListener('click', async () => {
  try {
    await sendToContentScript({ type: 'STOP_PROCESSING' });
    setStatus('ready', 'Stopped');
    addLog('warn', 'Processing stopped by user');
    processingStartTime = null;
    // Save current state before stopping
    await saveCurrentState();
    updateControls(false, false);
  } catch (error) {
    addLog('error', `Failed to stop: ${error.message}`);
  }
});

elements.clearLogsBtn.addEventListener('click', clearLogs);

// ============================================================================
// INITIALIZATION
// ============================================================================

async function init() {
  setStatus('ready', 'Ready');
  
  // Initialize tabs and filters
  initTabs();
  initLogFilters();
  initCollapsibleSections();
  
  addLog('info', 'Wisk Automation loaded', 'info');
  addLog('info', 'Navigate to labs.google/fx/tools/whisk to start', 'info');

  // Get and display project ID
  const projectId = await getCurrentProjectId();
  updateProjectIdDisplay(projectId);

  // Check if we're connected to Whisk
  try {
    await sendToContentScript({ type: 'GET_STATUS' });
    addLog('info', '✓ Connected to Whisk page', 'success');
    
    if (projectId) {
      addLog('info', `📂 Project: ${projectId.substring(0, 8)}...`, 'info');
    }
  } catch {
    addLog('warn', 'Not connected to Whisk page yet');
  }
}

init();
