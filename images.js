// Checking, reading and converting images. Nothing here touches storage or the page.

const TYPE_NAMES = { 'image/png': 'PNG', 'image/jpeg': 'JPEG', 'image/webp': 'WebP', 'image/gif': 'GIF' };
const MAX_BYTES = 10 * 1024 * 1024;
const THUMB_LONG_EDGE = 320;
const CANNOT_READ = "Couldn't read that image.";

/** An image that can't be used; the message is written for the user. */
export class ImageError extends Error {}

/** The real type from the first bytes of a file, because names and declared types can be wrong. */
async function detectType(file) {
    const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
    const text = String.fromCharCode(...bytes);
    if (text.startsWith('\x89PNG\r\n\x1a\n')) return 'image/png';
    if (text.startsWith('\xff\xd8\xff')) return 'image/jpeg';
    if (text.startsWith('GIF8')) return 'image/gif';
    if (text.startsWith('RIFF') && text.endsWith('WEBP')) return 'image/webp';
    return null;
}

function toDataUrl(blob) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
    });
}

async function dataUrlToBlob(dataUrl) {
    return (await fetch(dataUrl)).blob();
}

function drawToCanvas(bitmap, width, height) {
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d');
    context.imageSmoothingQuality = 'high';
    context.drawImage(bitmap, 0, 0, width, height);
    return canvas;
}

async function makeThumbnail(bitmap) {
    const scale = Math.min(1, THUMB_LONG_EDGE / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    // WebP is small and keeps transparency.
    return toDataUrl(await drawToCanvas(bitmap, width, height).convertToBlob({ type: 'image/webp', quality: 0.85 }));
}

/**
 * Read an image file. `data` is the unmodified file as a data URL; `info` is what a note stores about it.
 * Throws an ImageError if the file can't be used.
 */
export async function readImage(file) {
    try {
        const type = await detectType(file);
        if (!type) throw new ImageError(file.type in TYPE_NAMES ? CANNOT_READ : 'Use a PNG, JPEG, WebP or GIF image.');
        if (file.size > MAX_BYTES) throw new ImageError('That image is over 10 MB.');

        const blob = new Blob([file], { type });
        const bitmap = await createImageBitmap(blob);
        const { width, height } = bitmap;
        const thumb = await makeThumbnail(bitmap);
        bitmap.close();
        return { data: await toDataUrl(blob), info: { type, width, height, thumb } };
    } catch (error) {
        throw error instanceof ImageError ? error : new ImageError(CANNOT_READ);
    }
}

/** Chrome only puts PNG images on the clipboard. Others are converted at full size; a GIF gives its first frame. */
export async function toPng(dataUrl) {
    const blob = await dataUrlToBlob(dataUrl);
    if (blob.type === 'image/png') return blob;
    const bitmap = await createImageBitmap(blob);
    const canvas = drawToCanvas(bitmap, bitmap.width, bitmap.height);
    bitmap.close();
    return canvas.convertToBlob({ type: 'image/png' });
}

/** Whether a string from storage is a data URL of an accepted image type, and so safe to use as an image source. */
export function isImageData(value) {
    return typeof value === 'string' && Object.keys(TYPE_NAMES).some(type => value.startsWith(`data:${type};base64,`));
}

/** For example "PNG, 1920 × 1080". */
export function describeImage({ type, width, height }) {
    const size = width && height ? `${width} × ${height}` : '';
    return [TYPE_NAMES[type], size].filter(Boolean).join(', ');
}
