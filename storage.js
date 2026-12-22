// Everything that reads or writes chrome.storage.local.
//
//   recentNotes, favourites   [{ id, title, content, createdAt, image? }]
//   draft                     { noteId, title, content, image? } or null
//   theme                     'dark' or 'light'
//   img:<unique id>           one full image as a data URL
//
// `image` is { key, type, width, height, thumb }, where `key` names the img: entry.

const store = chrome.storage.local;
const LISTS = ['recentNotes', 'favourites'];
const IMAGE_PREFIX = 'img:';

// The popup can be open in more than one browser window at once.
const otherPopups = new BroadcastChannel('notes');

/** Run one storage job at a time, across all open popups, so that jobs never overwrite each other's work. */
function exclusive(job) {
    return navigator.locks.request('storage', job);
}

/**
 * The two note lists as stored. Notes without an id, or sharing one, get their own so that they can be
 * edited and deleted. Nothing else about a stored note is changed.
 */
function parseLists(stored) {
    const [recentNotes, favourites] = LISTS.map(key => stored[key] ?? []);
    // Refuse data that isn't understood: carrying on would overwrite it.
    if (!Array.isArray(recentNotes) || !Array.isArray(favourites)) throw new Error('Unexpected data in storage');

    const lists = { recentNotes: recentNotes.filter(isObject), favourites: favourites.filter(isObject) };
    const notes = [...lists.favourites, ...lists.recentNotes];
    const taken = new Set(notes.map(note => note.id));
    const seen = new Set();
    let count = 0;
    for (const note of notes) {
        if (note.id == null || seen.has(note.id)) {
            do count++; while (taken.has(`recovered-${count}`));
            note.id = `recovered-${count}`;
        }
        seen.add(note.id);
    }
    return lists;
}

function isObject(value) {
    return typeof value === 'object' && value !== null;
}

export function loadAll() {
    return exclusive(async () => {
        const stored = await store.get([...LISTS, 'draft', 'theme']);
        return { ...parseLists(stored), draft: isObject(stored.draft) ? stored.draft : null, theme: stored.theme };
    });
}

/**
 * Change the saved notes. The lists are read again first, so a change made in another popup is kept.
 * `change` edits the lists in place and returns any other keys to write in the same call, or null to write nothing.
 * Returns the lists as saved.
 */
export function updateNotes(change) {
    return exclusive(async () => {
        const lists = parseLists(await store.get(LISTS));
        const otherKeys = await change(lists);
        if (otherKeys) {
            await store.set({ ...lists, ...otherKeys });
            otherPopups.postMessage('notes changed');
        }
        return lists;
    });
}

export function onNotesChangedElsewhere(listener) {
    otherPopups.onmessage = listener;
}

/** Write the entries that `getEntries` returns when its turn comes, or nothing if it returns null. */
export function writeDraft(getEntries) {
    return exclusive(async () => {
        const entries = await getEntries();
        if (entries) await store.set(entries);
    });
}

export function saveTheme(theme) {
    return store.set({ theme });
}

export function newImageKey() {
    return IMAGE_PREFIX + crypto.randomUUID();
}

export async function readImageData(key) {
    return (await store.get(key))[key];
}

export async function hasImageData(key) {
    return await store.getBytesInUse(key) > 0;
}

/**
 * Delete those of `keys` that nothing refers to: no saved note, not the saved draft, and none of the keys
 * that `keysInUse` returns. If anything fails the images stay, and are swept another time.
 */
export async function releaseImages(keys, keysInUse) {
    const images = keys.filter(key => typeof key === 'string' && key.startsWith(IMAGE_PREFIX));
    if (!images.length) return;
    try {
        await exclusive(async () => {
            const stored = await store.get([...LISTS, 'draft']);
            const lists = parseLists(stored);
            const owners = [...lists.recentNotes, ...lists.favourites, stored.draft];
            const used = new Set([...owners.map(owner => owner?.image?.key), ...keysInUse()]);
            const unused = images.filter(key => !used.has(key));
            if (unused.length) await store.remove(unused);
        });
    } catch (error) {
        console.warn('Unused images were not deleted', error);
    }
}

/** Delete images left behind when the popup closed with an Undo or a form open. Call only after a successful load. */
export async function sweepImages(keysInUse) {
    if (!store.getKeys) return; // Chrome 130 and later; reading every image just to list them would be too slow
    try {
        // Another open popup may need an image for its Undo or its form, so only sweep when this is the only one.
        await navigator.locks.request('popup open', { ifAvailable: true }, async lock => {
            if (lock) await releaseImages(await store.getKeys(), keysInUse);
        });
    } catch (error) {
        console.warn('Unused images were not looked for', error);
    } finally {
        navigator.locks.request('popup open', { mode: 'shared' }, () => new Promise(() => {}));
    }
}
