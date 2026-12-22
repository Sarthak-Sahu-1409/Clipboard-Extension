# 📋 Clipboard Notes

Your minimalist notepad, always just a click away. Clipboard Notes is a lightweight, private, and manual-first Chrome extension for capturing thoughts, snippets and images without ever leaving your browser.

---

### ✨ Key Features

* ✍️ **Effortless Manual Entry**: Click **Add note**, type and save. A title is optional. If the popup closes before you save, your draft is there when you open it again.
* 🖼️ **Images Too**: Paste an image with Ctrl+V (⌘V on a Mac), or use **Add image** in the form. A note holds either text or one image.
* ⚡ **Instant Click-to-Copy**: Click anywhere on a note to copy its full text or its image. A green "Copied" confirms it.
* ⭐ **Favourites**: Keep crucial notes at the top in their own "Favourites" section.
* ✏️ **Edit and Delete**: Every note can be edited or deleted. If you delete one by mistake, click **Undo** in the message, which stays for 8 seconds.
* 🔍 **Real-time Search**: Filter your notes as you type. Text notes are found by title or content, images by title.
* 🌙 **Dark by Default**: Prefer light? Use the sun button at the top. Your choice is remembered.
* ⌨️ **Keyboard Friendly**: Every action works with Tab, Enter and Space. Ctrl+Enter saves the form you are typing in.
* 🔒 **100% Local**: Your notes stay on this device. Nothing is ever sent to the cloud.

---

### 🖼️ About Images

* You can add PNG, JPEG, WebP and GIF images, up to 10 MB each.
* The original file is stored unchanged.
* Chrome only accepts PNG images on the clipboard, so other formats are copied as PNG, at full size. An animated GIF is copied as its first frame.

---

### 🔐 Your Data

* Notes and images are **not encrypted**, so don't keep passwords here.
* **Removing the extension deletes all your notes and images.** There is no backup or sync.
* The extension asks Chrome for three permissions: `storage` to keep your notes, `clipboardWrite` to copy them, and `unlimitedStorage` because Chrome otherwise limits all your notes and images together to 10 MB, which a few screenshots can fill.

---

### 🚀 Getting Started

To get this extension running locally, follow these simple steps:

1.  **Download the Project**
    * Download the `.zip` file of this project and unzip it, or clone the repository to your local machine.

2.  **Enable Developer Mode in Chrome**
    * Open Chrome and navigate to `chrome://extensions`.
    * In the top-right corner, enable the **Developer mode** toggle.

3.  **Load the Extension**
    * Click the **`Load unpacked`** button.
    * In the file selection dialog, select the entire project folder (the one containing `manifest.json`).

4.  **You're All Set!**
    * The Clipboard Notes icon will now appear in your Chrome toolbar. Click it to get started.
    * Keep the project folder where it is. Chrome treats a moved folder as a new extension, which starts without your notes.

---

### 🛠️ Technology Stack

This extension is built with web-native technologies, keeping it fast and lightweight.

* **HTML5** for the core structure.
* **CSS3** for all styling, including Flexbox for layouts and custom properties for theming.
* **Plain (Vanilla) JavaScript** for all logic, DOM manipulation, and interaction with Chrome's Storage API.
