// The popup: note cards, the new and edit form, search, messages and theme.
import { ImageError, describeImage, isImageData, readImage, toPng } from './images.js';
import {
    hasImageData, loadAll, newImageKey, onNotesChangedElsewhere, readImageData, releaseImages, saveTheme,
    sweepImages, updateNotes, writeDraft,
} from './storage.js';

const byId = id => document.getElementById(id);
const searchBox = byId('searchBox');
const addNoteBtn = byId('addNoteBtn');
const themeToggle = byId('themeToggle');
const content = byId('content');
const imageInput = byId('imageInput');
const onMac = navigator.platform.startsWith('Mac');

// --- State ---
let recentNotes = [];
let favourites = [];
let loaded = false;      // nothing may be written to the notes until a load has succeeded
let loading;             // settles when the current load has finished, whether or not it worked
let form = null;         // the open form, new or edit; see openForm
let undo = null;         // the last deleted note and where it was, while it can still be restored
const cards = new Map(); // note id -> card; see createCard

const findNote = id => favourites.find(note => note.id === id) ?? recentNotes.find(note => note.id === id);
const imageKeysInUse = () => [form?.image?.key, undo?.note.image?.key];

/** Change the saved notes, keeping `recentNotes` and `favourites` equal to what is stored. Throws if that fails. */
async function changeNotes(change) {
    if (!loaded) throw new Error('The notes have not been loaded');
    ({ recentNotes, favourites } = await updateNotes(change));
}

// --- Double clicks ---

// Deleting, favouriting, saving and cancelling move the cards, so the second click of a double click can land on
// another note's button. Only let it through if it hits the same button as the first.
let lastClicked = null;
document.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (event.detail > 1 && button !== lastClicked) {
        event.preventDefault();
        event.stopPropagation();
    } else {
        lastClicked = button;
    }
}, { capture: true });

// --- Building elements ---

/** Create an element. Text always goes in as text, never as HTML. */
function el(tag, properties = {}, ...children) {
    const element = document.createElement(tag);
    for (const [name, value] of Object.entries(properties)) {
        if (name in element) element[name] = value;
        else element.setAttribute(name, value);
    }
    element.append(...children);
    return element;
}

function icon(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', name === 'spinner' ? 'icon icon-spinner' : 'icon');
    svg.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', `#i-${name}`);
    svg.append(use);
    return svg;
}

function thumbnail(image, alt) {
    return isImageData(image.thumb) ? el('img', { src: image.thumb, alt }) : icon('image');
}

/** Shorten text without leaving half an emoji at the end. */
function clip(text, length) {
    return text.slice(0, length).replace(/[\uD800-\uDBFF]$/, '');
}

const asText = value => (value == null ? '' : String(value));
const imageOf = note => (typeof note.image === 'object' ? note.image : null);

// --- Messages ---

/** Tell screen readers. Emptying the region first makes a repeated message count as new. */
function announce(region, text) {
    region.textContent = '';
    setTimeout(() => { region.textContent = text; }, 50);
}
const announceStatus = text => announce(byId('statusMessage'), text);
const announceAlert = text => announce(byId('alertMessage'), text);

/** A message at the bottom that closes itself after 8 seconds, but never while it is hovered or focused. */
function createToast(element, onClose = () => {}) {
    let timer = null;
    let endsAt = 0;
    let remaining = 0;

    const run = duration => {
        clearTimeout(timer);
        endsAt = Date.now() + duration;
        timer = setTimeout(close, duration);
    };
    const pause = () => {
        if (timer === null) return;
        clearTimeout(timer);
        timer = null;
        remaining = endsAt - Date.now();
    };
    const resume = () => {
        const held = element.matches(':hover') || element.contains(document.activeElement);
        if (!held && !element.hidden && timer === null) run(Math.max(remaining, 3000));
    };
    const hide = () => {
        clearTimeout(timer);
        timer = null;
        element.hidden = true;
    };
    const close = () => {
        hide();
        onClose();
    };
    const show = () => {
        element.hidden = false;
        run(8000);
        if (element.matches(':hover') || element.contains(document.activeElement)) pause();
    };

    element.addEventListener('pointerenter', pause);
    element.addEventListener('focusin', pause);
    element.addEventListener('pointerleave', resume);
    element.addEventListener('focusout', () => setTimeout(resume)); // once focus has reached its new place
    return { show, hide, close };
}

const undoToast = createToast(byId('undoToast'), forgetDeletedNote);
const errorToast = createToast(byId('errorToast'));
let focusBeforeError = null;

function showError(text) {
    byId('errorText').textContent = text;
    errorToast.show();
    announceAlert(text);
}

byId('errorToast').addEventListener('focusin', event => {
    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) focusBeforeError = event.relatedTarget;
});
byId('dismissErrorBtn').addEventListener('click', () => {
    errorToast.close();
    if (focusBeforeError?.isConnected) focusBeforeError.focus();
    else searchBox.focus();
});

// --- Note cards ---

/** What a card shows. An untitled note uses its first line that isn't blank as the heading. */
function describeNote(note) {
    const title = asText(note.title).trim();
    const text = asText(note.content);
    if (imageOf(note)) return { titled: Boolean(title), heading: title || 'Image', preview: '' };
    if (title) return { titled: true, heading: title, preview: text.trim() };
    const firstLine = /\S.*/.exec(text);
    if (!firstLine) return { titled: false, heading: 'Untitled note', preview: '' };
    const rest = text.slice(firstLine.index + firstLine[0].length);
    return { titled: false, heading: firstLine[0].trimEnd(), preview: rest.trim() };
}

/** A long, thin image would shrink to a sliver, so it fills the thumbnail frame instead. */
function needsCropping({ width, height }) {
    return (width / height < 0.75 && width >= 88) || (width / height > 3 && height >= 60);
}

let detailsCount = 0;

/** Build the card for a note: its list item, its four buttons, and `note`, the version of the note it shows. */
function createCard(note) {
    const { id } = note;
    const image = imageOf(note);
    const { titled, heading, preview } = describeNote(note);
    const name = clip(heading, 60);

    const button = (type, iconName, label, onclick) => el('button', {
        type: 'button', className: `icon-btn ${type}-btn`, title: label, 'aria-label': `${label}: ${name}`, onclick,
    }, icon(iconName));
    const copy = button('copy', 'copy', 'Copy', () => copyNote(id));
    const favourite = button('favourite', 'star', 'Favourite', event => toggleFavourite(id, wasKeyboard(event)));
    const edit = button('edit', 'edit', 'Edit', () => requestForm(id));
    const remove = button('delete', 'delete', 'Delete', event => deleteNote(id, wasKeyboard(event)));

    const head = el('div', { className: 'note-head' },
        el('h3', { className: 'note-title' }, clip(heading, 200)),
        el('div', { className: 'note-actions' }, copy, favourite, edit, remove));
    const item = el('li', { className: 'note' });
    item.classList.toggle('note-untitled', !titled);

    if (image) {
        const details = el('p', { className: 'note-meta', id: `details${++detailsCount}` }, describeImage(image));
        copy.setAttribute('aria-describedby', details.id);
        const frame = el('div', { className: 'thumb' }, thumbnail(image, clip(heading, 200)));
        frame.classList.toggle('is-cropped', needsCropping(image));
        item.classList.add('note-image');
        item.append(frame, el('div', { className: 'note-body' }, head, details));
    } else {
        item.append(head);
        if (preview) item.append(el('p', { className: 'note-preview' }, clip(preview, 300)));
    }
    return { note, item, copy, favourite, edit, remove, status: null, statusTimer: null };
}

/** Enter and Space also cause click events, but without a click count. */
const wasKeyboard = event => event.detail === 0;

/** The card for a note, built again only if the note looks different. */
function cardFor(note) {
    const card = cards.get(note.id);
    if (card && card.note.title === note.title && card.note.content === note.content
        && card.note.image?.key === note.image?.key) return card;
    clearTimeout(card?.statusTimer);
    const newCard = createCard(note);
    cards.set(note.id, newCard);
    return newCard;
}

/** Focus one of a note's buttons. If the note isn't showing, focus the search box so that focus isn't lost. */
function focusCard(id, button, options) {
    const card = cards.get(id);
    if (card?.item.isConnected) card[button].focus(options);
    else searchBox.focus();
}

// --- Drawing the lists ---

function matchesSearch(note, words) {
    return asText(note.title).toLowerCase().includes(words)
        || (!imageOf(note) && asText(note.content).toLowerCase().includes(words));
}

/** Make `list` hold exactly `items` in order, moving as little as possible so an open form keeps its focus. */
function arrange(list, items) {
    const wanted = new Set(items);
    for (const child of [...list.children]) if (!wanted.has(child)) child.remove();
    items.forEach((item, index) => {
        if (list.children[index] !== item) list.insertBefore(item, list.children[index] ?? null);
    });
    list.parentElement.hidden = items.length === 0;
}

function itemsFor(notes, words, areFavourites) {
    return notes.filter(note => note.id === form?.noteId || matchesSearch(note, words)).map(note => {
        if (note.id === form?.noteId) return form.item;
        const card = cardFor(note);
        card.favourite.setAttribute('aria-pressed', String(areFavourites));
        card.favourite.title = areFavourites ? 'Remove from favourites' : 'Add to favourites';
        return card.item;
    });
}

function render() {
    if (!loaded) return;
    const words = searchBox.value.trim().toLowerCase();
    const allNotes = [...favourites, ...recentNotes];
    const found = countFound(words);

    arrange(byId('favouritesList'), itemsFor(favourites, words, true));
    arrange(byId('notesList'), itemsFor(recentNotes, words, false));

    const ids = new Set(allNotes.map(note => note.id));
    for (const id of cards.keys()) if (!ids.has(id)) cards.delete(id);

    byId('noNotes').hidden = allNotes.length > 0 || form !== null;
    byId('noResults').hidden = allNotes.length === 0 || found > 0;
    byId('noResultsText').textContent = `No notes match “${searchBox.value.trim()}”`;
    byId('clearSearchBtn').hidden = searchBox.value === '';
    keepHeight();
}

const countFound = words => [...favourites, ...recentNotes].filter(note => matchesSearch(note, words)).length;

// --- Height of the popup ---

let tallest = 0;

/** Never get shorter while open, so that searching doesn't make the popup jump. */
function keepHeight() {
    tallest = Math.max(tallest, document.body.offsetHeight);
    document.body.style.minHeight = `${tallest}px`;
}

// Where there is little room below the toolbar, Chrome gives the popup less than its full height. Once the size has
// settled, fit into it, so that the header stays put and only the list scrolls.
let settled;
window.addEventListener('resize', () => {
    clearTimeout(settled);
    settled = setTimeout(() => {
        if (document.body.offsetHeight <= window.innerHeight) return;
        tallest = window.innerHeight;
        document.body.style.minHeight = document.body.style.maxHeight = `${tallest}px`;
    }, 200);
});

// --- Copying ---

let latestCopy = null;
let lastCopied = null;

async function copyNote(id) {
    const note = findNote(id);
    const card = cards.get(id);
    const request = latestCopy = {};
    const slow = setTimeout(() => showCopyStatus(card, 'spinner', 'Copying…'), 150);
    if (lastCopied) clearCopyStatus(lastCopied);
    clearCopyStatus(card);
    try {
        if (imageOf(note)) {
            const data = await readImageData(note.image.key);
            if (!isImageData(data)) throw new Error('The image is missing');
            const png = await toPng(data);
            // Converting takes a moment. If another note was copied meanwhile, leave that one on the clipboard.
            if (request !== latestCopy) return clearCopyStatus(card);
            await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
        } else {
            if (!asText(note.content)) throw new Error('The note has no text');
            await navigator.clipboard.writeText(asText(note.content));
        }
        lastCopied = card;
        showCopyStatus(card, 'check', 'Copied', 'is-copied', 1600);
        announceStatus('Copied');
    } catch (error) {
        console.warn('Copy failed', error);
        showCopyStatus(card, 'alert', "Couldn't copy", 'is-copy-failed', 4000);
        announceAlert("Couldn't copy");
    } finally {
        clearTimeout(slow);
    }
}

function clearCopyStatus(card) {
    clearTimeout(card.statusTimer);
    card.status?.remove();
    card.status = null;
    card.item.classList.remove('is-copied', 'is-copy-failed');
}

function showCopyStatus(card, iconName, text, className, duration) {
    clearCopyStatus(card);
    card.status = el('span', { className: 'note-status', 'aria-hidden': 'true' }, icon(iconName), text);
    card.item.append(card.status);
    if (className) card.item.classList.add(className);
    if (duration) card.statusTimer = setTimeout(() => clearCopyStatus(card), duration);
}

// --- Favourite, delete and undo ---

async function toggleFavourite(id, byKeyboard) {
    try {
        await changeNotes(lists => {
            const from = lists.favourites.some(note => note.id === id) ? lists.favourites : lists.recentNotes;
            const to = from === lists.favourites ? lists.recentNotes : lists.favourites;
            const index = from.findIndex(note => note.id === id);
            if (index === -1) return null;
            to.unshift(...from.splice(index, 1));
            return {};
        });
    } catch {
        return showError("Couldn't change favourites. Try again.");
    }
    render();
    // The card has moved, which drops focus. Don't make the list jump for somebody using a mouse.
    focusCard(id, 'favourite', { preventScroll: !byKeyboard });
}

async function deleteNote(id, byKeyboard) {
    let deleted = null;
    try {
        await changeNotes(lists => {
            const listName = lists.favourites.some(note => note.id === id) ? 'favourites' : 'recentNotes';
            const list = lists[listName];
            const index = list.findIndex(note => note.id === id);
            if (index === -1) return null;
            deleted = { listName, index, nextId: list[index + 1]?.id, previousId: list[index - 1]?.id };
            [deleted.note] = list.splice(index, 1);
            return {};
        });
    } catch {
        return showError("Couldn't delete the note. Try again.");
    }
    if (!deleted) return render(); // it was already gone

    const earlier = undo;
    undo = deleted;
    if (earlier) releaseImages([earlier.note.image?.key], imageKeysInUse);
    render();
    undoToast.show();
    announceStatus('Note deleted');
    if (byKeyboard) byId('undoBtn').focus();
    else focusPlaceOf(deleted, { preventScroll: true });
}

/** Focus the note that is now where a deleted one was. */
function focusPlaceOf({ nextId, previousId }, options) {
    const neighbour = [nextId, previousId].find(id => cards.get(id)?.item.isConnected);
    const card = cards.get(neighbour) ?? [...cards.values()].find(({ item }) => item.isConnected);
    (card?.copy ?? addNoteBtn).focus(options);
}

async function undoDelete() {
    if (!undo || undo.restoring) return;
    const { note, listName, index, nextId, previousId } = undo;
    undo.restoring = true;
    try {
        await changeNotes(lists => {
            if ([...lists.favourites, ...lists.recentNotes].some(other => other.id === note.id)) return null;
            // Go by its old neighbours, because notes may have been added or moved since.
            const list = lists[listName];
            const next = list.findIndex(other => other.id === nextId);
            const previous = list.findIndex(other => other.id === previousId);
            list.splice(next !== -1 ? next : previous !== -1 ? previous + 1 : index, 0, note);
            return {};
        });
    } catch {
        undo.restoring = false;
        undoToast.show();
        return showError("Couldn't restore the note. Try again.");
    }
    undo = null;
    undoToast.hide();
    render();
    focusCard(note.id, 'copy');
    announceStatus('Note restored');
}

/** The deleted note can no longer be restored, so its image can go. */
function forgetDeletedNote() {
    if (undo?.restoring) return;
    const key = undo?.note.image?.key;
    undo = null;
    releaseImages([key], imageKeysInUse);
}

byId('undoBtn').addEventListener('click', undoDelete);
byId('dismissUndoBtn').addEventListener('click', () => {
    if (undo?.restoring) return;
    const place = undo;
    undoToast.close();
    focusPlaceOf(place);
});

// --- The form, for a new note or an edit ---

/**
 * Open a form for the note with this id, or for a new note if it is null.
 * The caller makes sure that no other form is open, then calls render and focusForm.
 */
function openForm(noteId, draft = null) {
    const note = findNote(noteId) ?? null;
    form = {
        noteId: note ? noteId : null,
        note,
        original: null,      // what the fields held at first, to tell whether anything has changed
        image: null,         // the attached image, as a note stores it
        imageData: null,     // the full image, if it was attached while this popup was open
        imageStored: false,  // whether imageData has been written to storage
        reading: null,       // identifies the image being read, if any
        saving: false,
        closed: false,       // set when the form is saved or cancelled; no draft may be written after that
        draftTimer: null,
        draftStored: Boolean(draft),
        draftFailed: false,
    };
    buildForm(form);

    form.text.value = asText(note?.content);
    form.title.value = asText(note?.title);
    form.image = note && imageOf(note);
    form.original = { text: form.text.value, title: form.title.value, imageKey: form.image?.key };
    if (draft) {
        form.text.value = asText(draft.content);
        form.title.value = asText(draft.title);
        form.image = imageOf(draft);
        form.hint.textContent = 'Draft restored';
    }
    updateImageField(form);
    if (!note) content.prepend(form.element);
}

/** Create the form's elements and keep the ones that are needed later on `target`. */
function buildForm(target) {
    const smallButton = (onclick, ...children) => el('button', { type: 'button', className: 'btn btn-small', onclick }, ...children);

    target.text = el('textarea', { id: 'noteText', rows: 4 });
    target.title = el('input', { id: 'noteTitle', type: 'text', autocomplete: 'off' });
    target.addImage = smallButton(() => { if (!target.reading) imageInput.click(); }, icon('image'), 'Add image');
    target.removeImage = smallButton(() => removeImage(target), 'Remove image');
    target.preview = el('div', { className: 'image-preview' });
    target.details = el('p', { className: 'hint' });
    target.fieldMessage = el('p', { className: 'message', id: 'fieldMessage', hidden: true });
    target.formMessage = el('p', { className: 'message', hidden: true });
    target.hint = el('p', { className: 'hint' }, onMac ? '⌘Enter to save' : 'Ctrl+Enter to save');
    target.save = el('button', { type: 'submit', className: 'btn btn-primary' }, 'Save');

    // Either the text parts or the image parts are shown; see updateImageField.
    target.textParts = [
        el('label', { className: 'field-label', htmlFor: 'noteText' }, 'Note'),
        target.text,
        el('div', { className: 'attach' }, target.addImage,
            el('p', { className: 'hint' }, onMac ? 'or paste one with ⌘V' : 'or paste one with Ctrl+V')),
    ];
    target.imageParts = [
        el('span', { className: 'field-label' }, 'Image'),
        target.preview,
        el('div', { className: 'attach' }, target.details, target.removeImage),
    ];

    target.element = el('form', { className: 'form', noValidate: true, 'aria-labelledby': 'formHeading' },
        el('h2', { id: 'formHeading' }, target.note ? 'Edit note' : 'New note'),
        el('div', { className: 'field' }, ...target.textParts, ...target.imageParts, target.fieldMessage),
        el('div', { className: 'field' },
            el('label', { className: 'field-label', htmlFor: 'noteTitle' }, 'Title (optional)'), target.title),
        target.formMessage,
        el('div', { className: 'form-actions' }, target.hint,
            el('button', { type: 'button', className: 'btn', onclick: cancelForm }, 'Cancel'), target.save));
    target.item = target.note ? el('li', {}, target.element) : null;

    target.element.addEventListener('submit', event => {
        event.preventDefault();
        saveForm();
    });
    target.element.addEventListener('keydown', event => {
        if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
            event.preventDefault();
            saveForm();
        }
    });
    target.element.addEventListener('input', () => {
        target.hint.textContent = onMac ? '⌘Enter to save' : 'Ctrl+Enter to save';
        target.formMessage.hidden = true;
        if (!target.reading) showImageNotice(target);
        nameImage(target);
        scheduleDraft(target);
    });
}

/** Show either the text field or the attached image. */
function updateImageField(target) {
    const { image } = target;
    for (const part of target.textParts) part.hidden = Boolean(image);
    for (const part of target.imageParts) part.hidden = !image;
    if (image) {
        target.preview.replaceChildren(thumbnail(image, ''));
        nameImage(target);
        target.details.textContent = describeImage(image);
    }
    showImageNotice(target);
    keepHeight();
}

function nameImage(target) {
    const picture = target.preview.querySelector('img');
    if (picture) picture.alt = target.title.value.trim() || 'Image';
}

/** Saving keeps only the image, so say so if there is text as well. Otherwise clear the message under the field. */
function showImageNotice(target) {
    if (target.image && target.text.value.trim()) {
        showMessage(target.fieldMessage, 'alert', 'Only the image will be saved. Remove it to get your text back.');
    } else {
        target.fieldMessage.hidden = true;
    }
    target.text.removeAttribute('aria-invalid');
    target.text.removeAttribute('aria-describedby');
}

function showMessage(element, iconName, text, isError = false) {
    element.replaceChildren(icon(iconName), text);
    element.classList.toggle('message-error', isError);
    element.hidden = false;
}

function showFieldError(target, text) {
    showMessage(target.fieldMessage, 'alert', text, true);
    target.text.setAttribute('aria-describedby', 'fieldMessage');
    announceAlert(text);
}

function focusForm() {
    (form.image ? form.title : form.text).focus({ preventScroll: true });
    form.element.scrollIntoView({ block: 'nearest' }); // the whole form, not just the field
}

function hasChanged({ original, text, title, image }) {
    return text.value !== original.text || title.value !== original.title || image?.key !== original.imageKey;
}

/** Open a form for the user, unless another one holds unsaved changes. */
function requestForm(noteId = null) {
    if (form) {
        if (hasChanged(form) || form.reading || form.saving) {
            showMessage(form.formMessage, 'alert', 'Save or cancel this note first.');
            announceAlert('Save or cancel this note first.');
            return focusForm();
        }
        if (form.noteId === noteId) return focusForm();
        discardForm();
    }
    openForm(noteId);
    render();
    focusForm();
}

/** Take the form away. From here on it can't write a draft. */
function closeForm() {
    clearTimeout(form.draftTimer);
    form.closed = true;
    form.element.remove();
    form = null;
}

/** Close the form without saving, and delete its draft and any image that only the draft used. */
async function discardForm() {
    const target = form;
    const key = target.image?.key;
    closeForm();
    try {
        await writeDraft(() => (target.draftStored ? { draft: null } : null));
    } catch (error) {
        console.warn('The draft was not deleted', error);
    }
    releaseImages([key], imageKeysInUse);
}

function cancelForm() {
    if (form.saving) return;
    const { noteId } = form;
    discardForm();
    render();
    focusAfterForm(noteId);
}

function focusAfterForm(noteId) {
    if (noteId === null) addNoteBtn.focus();
    else focusCard(noteId, 'edit');
}

async function saveForm() {
    const target = form;
    if (!target || target.reading || target.saving) return;
    if (!target.image && !target.text.value.trim()) {
        showFieldError(target, 'Add some text or an image to save this note.');
        target.text.setAttribute('aria-invalid', 'true');
        return target.text.focus();
    }

    setSaving(target, true);
    const oldImageKey = target.original.imageKey;
    let savedId = null;
    let isNew = false;
    try {
        await changeNotes(async lists => {
            const list = [lists.favourites, lists.recentNotes].find(notes => notes.some(note => note.id === target.noteId));
            isNew = !list; // also when the note being edited has been deleted in another window
            if (isNew) {
                const note = applyForm(target, target.note ?? newNote(lists));
                savedId = note.id;
                lists.recentNotes.unshift(note);
            } else {
                const index = list.findIndex(note => note.id === target.noteId);
                savedId = target.noteId;
                list[index] = applyForm(target, list[index]);
            }
            // Clearing the draft in the same write means that closing the popup now can't leave a second copy.
            const entries = { draft: null };
            if (target.imageData && !await hasImageData(target.image.key)) entries[target.image.key] = target.imageData;
            return entries;
        });
    } catch {
        setSaving(target, false);
        const text = target.image ? "Couldn't save. Your image is still here." : "Couldn't save. Your text is still here.";
        showMessage(target.formMessage, 'alert', text, true);
        announceAlert(text);
        return saveDraft(target);
    }

    closeForm();
    if (isNew) searchBox.value = '';
    render();
    if (target.noteId === null) content.scrollTop = 0;
    focusAfterForm(target.noteId === null ? null : savedId);
    announceStatus('Note saved');
    if (oldImageKey !== target.image?.key) releaseImages([oldImageKey], imageKeysInUse);
}

function setSaving(target, saving) {
    target.saving = saving;
    target.text.readOnly = target.title.readOnly = saving;
}

function newNote({ recentNotes: recent, favourites: starred }) {
    const taken = new Set([...recent, ...starred].map(note => note.id));
    let id = Date.now();
    while (taken.has(id)) id++;
    return { id, title: '', content: '', createdAt: new Date().toISOString() };
}

/** The note with the form's changes. Fields the user didn't change keep their exact stored value. */
function applyForm({ original, text, title, image }, note) {
    const saved = { ...note };
    if (title.value !== original.title) saved.title = title.value.trim();
    if (image) {
        saved.content = '';
        saved.image = image;
    } else {
        delete saved.image;
        if (text.value !== original.text) saved.content = text.value;
    }
    return saved;
}

// --- Drafts ---

/** Save the draft shortly after typing. Not restarting the timer keeps drafts coming during steady typing. */
function scheduleDraft(target) {
    target.draftTimer ??= setTimeout(() => saveDraft(target), 250);
}

function draftEntries(target) {
    if (!hasChanged(target)) return { draft: null };
    const draft = { noteId: target.noteId, title: target.title.value, content: target.text.value };
    if (!target.image) return { draft };
    draft.image = target.image;
    // The draft and the image it refers to are written together.
    if (target.imageData && !target.imageStored) return { draft, [target.image.key]: target.imageData };
    return { draft };
}

async function saveDraft(target) {
    clearTimeout(target.draftTimer);
    target.draftTimer = null;
    let written = {};
    try {
        await writeDraft(async () => {
            // Look rather than assume: cancelling the same draft in another popup deletes its image.
            const { image, imageData } = target;
            const imageStored = Boolean(imageData) && await hasImageData(image.key);
            if (target.closed) return null;
            if (image === target.image) target.imageStored = imageStored;
            written = draftEntries(target);
            if (!written.draft && !target.draftStored) return null; // nothing to clear
            target.draftStored = true;
            return written;
        });
        // Nothing was written if the form had closed by then. Its earlier draft still has to be deleted.
        if ('draft' in written) target.draftStored = Boolean(written.draft);
        if (target.image && target.image.key in written) target.imageStored = true;
        target.draftFailed = false;
    } catch {
        if (!target.closed && !target.draftFailed) showError("Couldn't save your draft. Save the note before closing.");
        target.draftFailed = true;
    }
}

// Closing the popup within a moment of typing: there is no time to wait in line, so write straight away.
// (pagehide comes too late for this when the popup closes.)
document.addEventListener('visibilitychange', () => {
    if (document.hidden && form?.draftTimer && !form.saving) chrome.storage.local.set(draftEntries(form));
});

// --- Images in the form ---

async function attachImage(file) {
    if (!loaded || form?.saving) return;
    if (!form) {
        openForm(null);
        render();
        focusForm();
    }
    const target = form;
    const reading = target.reading = {};
    const slow = setTimeout(() => showReading(target, true), 150);
    let result;
    let problem;
    try {
        result = await readImage(file);
    } catch (error) {
        problem = error instanceof ImageError ? error.message : "Couldn't read that image.";
    }
    clearTimeout(slow);
    if (target.closed || target.reading !== reading) return; // cancelled, or another image was pasted meanwhile
    target.reading = null;
    showReading(target, false);
    if (problem) return showFieldError(target, problem);

    const replacedKey = target.image?.key;
    target.image = { key: newImageKey(), ...result.info };
    target.imageData = result.data;
    target.imageStored = false;
    target.formMessage.hidden = true;
    updateImageField(target);
    target.title.focus();
    announceStatus('Image added');
    await saveDraft(target);
    releaseImages([replacedKey], imageKeysInUse);
}

function showReading(target, isReading) {
    target.element.setAttribute('aria-busy', String(isReading));
    target.addImage.setAttribute('aria-disabled', String(isReading));
    target.save.setAttribute('aria-disabled', String(isReading));
    if (isReading) {
        showMessage(target.fieldMessage, 'spinner', 'Reading image…');
        announceStatus('Reading image…');
    } else {
        showImageNotice(target);
    }
}

async function removeImage(target) {
    if (target.saving) return;
    const { key } = target.image;
    target.reading = null; // drop a replacement that is still being read
    showReading(target, false);
    target.image = target.imageData = null;
    updateImageField(target);
    target.text.focus();
    announceStatus('Image removed');
    await saveDraft(target);
    releaseImages([key], imageKeysInUse); // stays if the saved note uses it
}

imageInput.addEventListener('change', () => {
    const [file] = imageInput.files;
    if (file) attachImage(file);
    imageInput.value = ''; // so that the same file can be chosen again
});

document.addEventListener('paste', async event => {
    const { files, types } = event.clipboardData;
    // Excel and Word offer a picture along with the text. The text is what people mean to paste.
    if (!files.length || types.includes('text/plain')) return;
    const file = [...files].find(({ type }) => type.startsWith('image/')) ?? files[0];
    event.preventDefault();
    await loading;
    attachImage(file);
});

// --- Search ---

let countTimer;

searchBox.addEventListener('input', () => {
    render();
    clearTimeout(countTimer);
    countTimer = setTimeout(() => {
        const words = searchBox.value.trim().toLowerCase();
        const count = countFound(words);
        if (words) announceStatus(count === 1 ? '1 note found' : `${count} notes found`);
    }, 400);
});

function clearSearch() {
    clearTimeout(countTimer);
    searchBox.value = '';
    render();
    searchBox.focus();
}
byId('clearSearchBtn').addEventListener('click', clearSearch);
byId('showAllBtn').addEventListener('click', clearSearch);

// --- Theme ---

function showTheme(theme) {
    document.documentElement.dataset.theme = theme;
    const label = theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme';
    themeToggle.title = label;
    themeToggle.setAttribute('aria-label', label);
    themeToggle.replaceChildren(icon(theme === 'dark' ? 'sun' : 'moon'));
}

function applyTheme(theme) {
    showTheme(theme);
    try {
        localStorage.setItem('theme', theme); // for theme.js
    } catch {
        // Only the first moment after opening depends on this copy.
    }
}

showTheme(document.documentElement.dataset.theme); // what theme.js chose, until the setting has loaded

let themeChosen = false; // a choice made while loading beats the stored one

themeToggle.addEventListener('click', () => {
    themeChosen = true;
    const theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    applyTheme(theme);
    saveTheme(theme).catch(() => {}); // it still applies until the popup closes
});

// --- Loading ---

async function start() {
    let stored;
    try {
        stored = await loadAll();
    } catch (error) {
        console.warn('Loading failed', error);
        showLoadError(true);
        return;
    }
    if (!themeChosen) applyTheme(stored.theme === 'light' ? 'light' : 'dark');
    ({ recentNotes, favourites } = stored);
    loaded = true;
    showLoadError(false);
    restoreDraft(stored.draft);
    render();
    if (form) focusForm();
    else searchBox.focus();
    sweepImages(imageKeysInUse);
}

function showLoadError(failed) {
    byId('loadError').hidden = !failed;
    addNoteBtn.disabled = searchBox.disabled = failed;
    if (failed) {
        byId('retryBtn').focus();
        announceAlert("Couldn't load your notes");
    }
}

function restoreDraft(draft) {
    if (!draft) return;
    openForm(draft.noteId ?? null, draft);
    if (!hasChanged(form)) discardForm();
}

function load() {
    loading = start();
}

/** Another popup changed the notes. */
onNotesChangedElsewhere(async () => {
    if (!loaded) return;
    try {
        await changeNotes(() => null);
    } catch {
        return; // keep showing the notes as they were; every change reads them again first
    }
    if (form?.noteId != null && !findNote(form.noteId)) turnIntoNewNote(form);
    render();
});

/** The note being edited was deleted elsewhere. Keep what was typed, as a new note. */
function turnIntoNewNote(target) {
    target.noteId = null;
    target.original = {}; // so everything in the form counts as unsaved
    target.element.querySelector('h2').textContent = 'New note';
    content.prepend(target.element);
    focusForm();
}

const addNote = async () => {
    await loading;
    if (loaded) requestForm();
};
addNoteBtn.addEventListener('click', addNote);
byId('addFirstNoteBtn').addEventListener('click', addNote);
byId('retryBtn').addEventListener('click', load);
if (onMac) byId('noNotesText').textContent = byId('noNotesText').textContent.replace('Ctrl+V', '⌘V');
load();
