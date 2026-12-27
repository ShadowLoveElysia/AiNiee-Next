import { writePsdUint8Array, type Layer } from 'ag-psd';
import { strToU8, Zip, ZipPassThrough } from 'fflate';
import { m, type Box, type Candidate, type Page } from './api';
import type { Desk } from './useManga';
import { dialogue, photoshopScript, textLayers, type Dialogue } from './photoshop';

export type Format = 'package' | 'psd' | 'jsx' | 'png';
export interface Sheet { page: Page; candidate?: Candidate; number: number; protectedBoxes?: Box[] }
type AddFile = (name: string, data: Uint8Array) => void;
type Worker = Desk['worker'];

async function pixels(file: Blob, width: number, height: number) {
  const bitmap = await createImageBitmap(file);
  try {
    if (bitmap.width !== width || bitmap.height !== height) throw new Error(m('studio.invalid'));
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error(m('studio.limit'));
    ctx.drawImage(bitmap, 0, 0);
    const result = ctx.getImageData(0, 0, width, height);
    canvas.width = canvas.height = 0;
    return result;
  } finally { bitmap.close(); }
}

function checkProtected(sheet: Sheet, source: ImageData, layer: ImageData) {
  for (const [left, top, right, bottom] of sheet.protectedBoxes ?? []) {
    for (let y = top; y < bottom; y++) {
      const end = (y * source.width + right) * 4;
      for (let i = (y * source.width + left) * 4; i < end; i++) {
        if (source.data[i] !== layer.data[i]) throw new Error(m('studio.protected', { n: sheet.number }));
      }
    }
  }
}

async function sheetFiles(sheet: Sheet, format: Format, worker: Worker, signal: AbortSignal, add: AddFile) {
  const { page, candidate, number } = sheet;
  const { width, height } = page.size;
  const prefix = String(number).padStart(4, '0') + '/';
  const psd = format === 'package' || format === 'psd';
  const png = format === 'package' || format === 'png';
  if (psd && (width > 30000 || height > 30000 || width * height > 32000000)) throw new Error(m('studio.limit'));
  const get = (id: string) => worker.png(id, signal);
  const save = async (name: string, blob: Blob) => add(prefix + name, new Uint8Array(await blob.arrayBuffer()));
  const original = await get(page.source.id);
  const clean = candidate?.clean_plate ? await get(candidate.clean_plate) : original;
  const final = candidate ? await get(candidate.asset_id) : original;
  const verify = candidate && sheet.protectedBoxes?.length;
  const sourcePixels = psd || verify ? await pixels(original, width, height) : undefined;
  const cleanPixels = psd || verify ? await pixels(clean, width, height) : undefined;
  const finalPixels = psd || verify ? await pixels(final, width, height) : undefined;
  if (verify && sourcePixels && cleanPixels && finalPixels) {
    checkProtected(sheet, sourcePixels, cleanPixels);
    checkProtected(sheet, sourcePixels, finalPixels);
  }
  const raster: Layer[] = [], rows: Dialogue[] = [];
  const items = new Map(page.script?.items.map(item => [item.item_id, item]));
  if (png) {
    await save('original.png', original);
    await save('composite.png', final);
  }
  if (format !== 'psd') await save('clean.png', clean);
  for (const ink of candidate?.ink ?? []) {
    const item = items.get(ink.item_id);
    const [x, y, right, bottom] = ink.bounds;
    if (!item || x >= right || y >= bottom || right > width || bottom > height) throw new Error(m('studio.invalid'));
    const row = dialogue(item, ink, rows.length + 1);
    rows.push(row);
    if (!psd && !png) continue;
    const tile = await get(ink.asset_id);
    if (png) await save('ink/' + rows.length + '.png', tile);
    if (psd) raster.push({ name: row.name, left: x, top: y, imageData: await pixels(tile, row.width, row.height) });
  }
  if (png) add(prefix + 'layout.json', strToU8(JSON.stringify({ width, height, rows }, null, 2)));
  if (format === 'package' || format === 'jsx') add(prefix + 'Edit.jsx', strToU8(photoshopScript(rows)));
  if (psd && sourcePixels && cleanPixels && finalPixels) {
    const editable = rows.flatMap(textLayers);
    if (editable.length + raster.length > 7900) throw new Error(m('studio.limit'));
    const children: Layer[] = [
      { name: 'Original', hidden: true, imageData: sourcePixels },
      { name: 'Clean', imageData: cleanPixels },
    ];
    if (raster.length) children.push({ name: 'Ink', children: raster });
    if (editable.length) children.push({ name: 'Editable text', hidden: true, children: editable });
    add(prefix + 'Layers.psd', writePsdUint8Array({
      width, height, children, imageData: finalPixels,
    }, { invalidateTextLayers: true }));
  }
}

export async function downloadStudio(sheets: Sheet[], format: Format, worker: Worker, signal: AbortSignal,
  progress: (n: number) => void, validate: () => Promise<boolean>) {
  const chunks: Blob[] = [];
  let size = 0, count = 0;
  const zip = new Zip((error, bytes) => {
    if (error) throw error;
    size += bytes.length;
    if (size > 1_800_000_000) throw new Error(m('studio.limit'));
    chunks.push(new Blob([bytes as Uint8Array<ArrayBuffer>]));
  });
  function add(name: string, data: Uint8Array) {
    signal.throwIfAborted();
    if (++count >= 65535) throw new Error(m('studio.limit'));
    const file = new ZipPassThrough(name);
    zip.add(file);
    file.push(data, true);
  }
  try {
    for (const [index, sheet] of sheets.entries()) {
      signal.throwIfAborted();
      progress(index + 1);
      await sheetFiles(sheet, format, worker, signal, add);
    }
    if (!await validate()) throw new Error(m('error.EDIT_CONFLICT'));
    signal.throwIfAborted();
    zip.end();
  } finally { zip.terminate(); }
  const url = URL.createObjectURL(new Blob(chunks, { type: 'application/zip' }));
  const a = document.createElement('a');
  a.href = url; a.download = 'AiNiee-' + format + '-' + sheets[0].number + '-' + sheets.at(-1)!.number + '.zip';
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 60000);
}
