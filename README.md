# Wisk Automation - Pure JavaScript Version

> **No npm, no build tools required!** Just load directly in Chrome/Edge.

## 🚀 Quick Install (3 steps!)

1. **Download/Copy** this `js-only` folder to your computer
2. Open Chrome and go to `chrome://extensions`
3. Enable **Developer mode** (top right toggle)
4. Click **"Load unpacked"** and select this `js-only` folder

That's it! 🎉

## 📖 How to Use

1. Go to [Google Whisk](https://labs.google/fx/tools/whisk)
2. Click the extension icon in Chrome toolbar
3. Upload a `.txt` file with prompts (one per line) or type them manually
4. Click **Start** and watch the magic happen!

## ✨ Features

- **Batch Processing**: Process multiple prompts automatically
- **Resume Support**: If browser closes, you can resume where you left off
- **Auto-Download**: Images saved to `Downloads/wisk-images/[folder-name]/`
- **Colorful Logs**: Easy to see what's happening:
  - 🟢 Green = Success
  - 🔴 Red = Error
  - 🟡 Yellow = Warning
  - 🔵 Blue = Remaining/Status
  - 🟣 Purple = Downloads

## 📁 File Structure

```
js-only/
├── manifest.json      # Extension config
├── background.js      # Handles downloads
├── content.js         # Automates Whisk page
├── sidebar/
│   ├── index.html     # UI layout
│   ├── sidebar.js     # UI logic
│   └── sidebar.css    # Styling
└── README.md          # This file
```

## 🔄 Resume Feature

If your browser closes or crashes during processing:

1. Reload the extension (go to `chrome://extensions` and click refresh icon)
2. Open Whisk and the sidebar
3. Upload the **same .txt file**
4. Click **"Resume"** to continue from where you left off

## 🆚 TypeScript Version vs This Version

| Feature | TypeScript Version | This JS-Only Version |
|---------|-------------------|---------------------|
| Requires npm | ✅ Yes | ❌ No |
| Requires build | ✅ Yes | ❌ No |
| Type safety | ✅ Yes | ❌ No |
| Same features | ✅ | ✅ |

Use **this version** if you just want to use the extension.  
Use the **TypeScript version** if you want to develop/modify it professionally.

## ⚠️ Troubleshooting

**Extension not working?**
- Make sure you're on `labs.google/fx/tools/whisk`
- Reload the page after installing the extension
- Check if the sidebar shows "✓ Connected to Whisk page"

**Images not downloading?**
- Check Chrome's download settings
- Make sure Chrome can access the downloads folder

**Submit button not clicking?**
- Make sure you have a prompt entered
- Try refreshing the Whisk page

---

Made with ❤️ for batch image generation
