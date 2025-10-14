// Popup Script - main UI logic
let allNotes = [];
let allFavourites = [];
let editingId = null;

// --- Element References ---
const searchBox = document.getElementById('searchBox');
const themeToggle = document.getElementById('themeToggle');
const addNoteBtn = document.getElementById('addNoteBtn');
const manualAddSection = document.getElementById('manualAddSection');
const newNoteTitleInput = document.getElementById('newNoteTitle');
const newNoteContentInput = document.getElementById('newNoteContent');
const saveNewNoteBtn = document.getElementById('saveNewNoteBtn');
const cancelNewNoteBtn = document.getElementById('cancelNewNoteBtn');
const favouritesSection = document.getElementById('favouritesSection');
const favouritesContainer = document.getElementById('favouritesContainer');
const recentSection = document.getElementById('recentSection');
const recentContainer = document.getElementById('recentContainer');

// --- Initialization ---
document.addEventListener('DOMContentLoaded', () => {
    loadTheme();
    loadAllNotes();

    addNoteBtn.addEventListener('click', () => {
        manualAddSection.style.display = 'block';
        addNoteBtn.style.display = 'none';
        themeToggle.style.display = 'none';
    });

    cancelNewNoteBtn.addEventListener('click', () => {
        manualAddSection.style.display = 'none';
        addNoteBtn.style.display = 'block';
        themeToggle.style.display = 'block';
        newNoteTitleInput.value = '';
        newNoteContentInput.value = '';
    });

    saveNewNoteBtn.addEventListener('click', saveManualNote);
});

// --- Theme Management ---
function loadTheme() {
    chrome.storage.local.get('theme', ({ theme }) => {
        const isDarkMode = theme === 'dark';
        document.body.classList.toggle('dark-mode', isDarkMode);
        themeToggle.textContent = isDarkMode ? '☀️' : '🌙';
    });
}

themeToggle.addEventListener('click', () => {
    document.body.classList.toggle('dark-mode');
    const isDarkMode = document.body.classList.contains('dark-mode');
    const newTheme = isDarkMode ? 'dark' : 'light';
    themeToggle.textContent = isDarkMode ? '☀️' : '🌙';
    chrome.storage.local.set({ theme: newTheme });
});

// --- Data Loading and Rendering ---
function loadAllNotes() {
    chrome.storage.local.get(['recentNotes', 'favourites'], (result) => {
        allNotes = result.recentNotes || [];
        allFavourites = result.favourites || [];
        renderUI();
    });
}

searchBox.addEventListener('input', () => renderUI());

function renderUI() {
    const searchTerm = searchBox.value.toLowerCase();
    const filterFn = note => note.title.toLowerCase().includes(searchTerm) || note.content.toLowerCase().includes(searchTerm);

    const filteredFavourites = allFavourites.filter(filterFn);
    const filteredRecent = allNotes.filter(filterFn);

    favouritesSection.style.display = filteredFavourites.length > 0 ? 'block' : 'none';
    favouritesContainer.innerHTML = filteredFavourites.map(note => renderNoteCard(note, true)).join('');

    recentSection.style.display = filteredRecent.length > 0 || (filteredFavourites.length === 0 && searchTerm === '');
    recentContainer.innerHTML = filteredRecent.length > 0 ? filteredRecent.map(note => renderNoteCard(note, false)).join('') : '';

    if (filteredFavourites.length === 0 && filteredRecent.length === 0) {
        recentContainer.innerHTML = `<div class="empty-state"><div class="empty-state-icon">📝</div>No notes found. Create one!</div>`;
    }
    attachEventListeners();
}

function renderNoteCard(note, isFavourite) {
    if (editingId === note.id && isFavourite) return renderEditForm(note);

    return `
      <div class="note-wrapper ${isFavourite ? 'favourite' : ''}" data-note-id="${note.id}">
        <div class="note-card">
            <div class="note-header">
                <div class="note-title">${escapeHtml(note.title)}</div>
                <div class="note-actions">
                    <button class="note-btn favourite-btn ${isFavourite ? 'active' : ''}" title="${isFavourite ? 'Remove from Favourites' : 'Add to Favourites'}">⭐</button>
                    ${isFavourite
                        ? `<button class="note-btn edit-btn" title="Edit">✏️</button>`
                        : `<button class="note-btn delete-btn" title="Delete">🗑️</button>`
                    }
                </div>
            </div>
            <div class="note-content">${escapeHtml(note.content)}</div>
        </div>
      </div>
    `;
}

function renderEditForm(note) {
    return `
      <div class="edit-form">
        <input type="text" class="edit-title-input" value="${escapeHtml(note.title)}" placeholder="Note title">
        <textarea class="edit-content-input" placeholder="Note content">${escapeHtml(note.content)}</textarea>
        <div class="edit-actions">
          <button class="save-btn">✓ Save</button>
          <button class="cancel-btn">✕ Cancel</button>
        </div>
      </div>
    `;
}

// --- Event Handling & Actions ---
function attachEventListeners() {
    document.querySelectorAll('.note-wrapper').forEach(card => {
        const noteId = parseInt(card.dataset.noteId);

        // MODIFIED: Main click action for the entire card
        card.addEventListener('click', () => copyNoteContent(noteId, card));

        // MODIFIED: Button clicks must stop propagation to prevent copying
        card.querySelector('.delete-btn')?.addEventListener('click', (e) => { e.stopPropagation(); deleteNote(noteId); });
        card.querySelector('.favourite-btn')?.addEventListener('click', (e) => { e.stopPropagation(); toggleFavourite(noteId); });
        card.querySelector('.edit-btn')?.addEventListener('click', (e) => { e.stopPropagation(); startEditing(noteId); });
    });

    document.querySelectorAll('.edit-form').forEach(form => {
        if (!form.parentElement.id.startsWith('manual')) {
            form.querySelector('.save-btn')?.addEventListener('click', () => saveEdit(editingId, form));
            form.querySelector('.cancel-btn')?.addEventListener('click', () => cancelEditing());
        }
    });
}

function saveManualNote() {
    const title = newNoteTitleInput.value.trim();
    const content = newNoteContentInput.value.trim();
    if (!title || !content) return alert('Title and content cannot be empty.');

    const newNote = { id: Date.now(), title, content, createdAt: new Date().toISOString() };
    allNotes.unshift(newNote);

    manualAddSection.style.display = 'none';
    addNoteBtn.style.display = 'block';
    themeToggle.style.display = 'block';
    newNoteTitleInput.value = '';
    newNoteContentInput.value = '';
    updateStorage();
}

// MODIFIED: New copy function with visual feedback
function copyNoteContent(id, cardElement) {
    const note = findNoteById(id);
    if (note) {
        navigator.clipboard.writeText(note.content).then(() => {
            cardElement.classList.add('copied');
            setTimeout(() => {
                cardElement.classList.remove('copied');
            }, 1000);
        });
    }
}

function deleteNote(id) {
    allNotes = allNotes.filter(n => n.id !== id);
    allFavourites = allFavourites.filter(n => n.id !== id);
    updateStorage();
}

function toggleFavourite(id) {
    const favIndex = allFavourites.findIndex(n => n.id === id);
    if (favIndex > -1) {
        const noteToUnfav = allFavourites[favIndex];
        allFavourites.splice(favIndex, 1);
        allNotes.unshift(noteToUnfav);
    } else {
        const noteToFav = findNoteById(id);
        if (noteToFav) {
            allFavourites.unshift({ ...noteToFav });
            allNotes = allNotes.filter(n => n.id !== id);
        }
    }
    updateStorage();
}

function startEditing(id) { editingId = id; renderUI(); }
function cancelEditing() { editingId = null; renderUI(); }

function saveEdit(id, formElement) {
    const newTitle = formElement.querySelector('.edit-title-input').value.trim();
    const newContent = formElement.querySelector('.edit-content-input').value.trim();
    if (!newTitle || !newContent) return alert('Title and content cannot be empty.');

    const favIndex = allFavourites.findIndex(n => n.id === id);
    if (favIndex > -1) allFavourites[favIndex] = { ...allFavourites[favIndex], title: newTitle, content: newContent };

    editingId = null;
    updateStorage();
}

// --- Utility Functions ---
function findNoteById(id) {
    return allFavourites.find(n => n.id === id) || allNotes.find(n => n.id === id);
}

function updateStorage() {
    chrome.storage.local.set({
        recentNotes: allNotes,
        favourites: allFavourites,
    }, loadAllNotes);
}

function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}