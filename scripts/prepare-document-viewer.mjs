import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DOCUMENT_PREVIEW_DIRECTORY } from '../src/modules/handbook/lib/documentPreviewFormats.js';

const workerOnly = '{mode:"worker"},n={pdf:';
const compatibleMode = '{mode:typeof OffscreenCanvas==="undefined"?"main":"worker"},n={pdf:';
const inlineFactory = /function ([\w$]+)\(([\w$]+)\)\{let [\w$]+;try\{[^{}]+?\{type:"module",name:\2\?\.name\}\);[^{}]+?\{\(self\.URL\|\|self\.webkitURL\)\.revokeObjectURL\([\w$]+\)\}\),[\w$]+\}catch\{return new Worker\("data:text\/javascript;charset=utf-8,"\+encodeURIComponent\(([\w$]+)\),\{type:"module",name:\2\?\.name\}\)\}\}/;
const escapes = { b: '\b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v', 0: '\0' };

function bundledParser(bundle, factory, filename) {
  const variable = factory[3];
  const declarations = [',', ';', ' '].map(prefix => bundle.lastIndexOf(`${prefix}${variable}='`, factory.index));
  const start = Math.max(...declarations) + variable.length + 2;
  if (bundle[start] !== "'") throw Error(`Missing Office parser in ${filename}`);
  let end = start + 1;
  while (end < factory.index && bundle[end] !== "'") end += bundle[end] === '\\' ? 2 : 1;
  if (end >= factory.index) throw Error(`Incomplete Office parser in ${filename}`);

  return bundle.slice(start + 1, end).replace(/\\(?:u\{([a-f0-9]+)\}|u([a-f0-9]{4})|x([a-f0-9]{2})|([\s\S]))/gi,
    (_, codePoint, unicode, byte, simple) => codePoint || unicode || byte
      ? String.fromCodePoint(Number.parseInt(codePoint || unicode || byte, 16))
      : escapes[simple] ?? simple);
}

export async function prepareDocumentViewer(outputDirectory) {
  const directory = join(outputDirectory, DOCUMENT_PREVIEW_DIRECTORY);
  const frame = join(directory, 'app.js');
  const frameSource = await readFile(frame, 'utf8');
  if (frameSource.split(workerOnly).length !== 2) throw Error('Unexpected document viewer Office configuration');

  // The sandbox only starts workers from files under its own directory. When
  // OffscreenCanvas is unavailable, render Office content inside the frame
  // and load the vendor's bundled parser from a file.
  let patched = 0;
  for (const filename of (await readdir(directory)).filter(name => name.endsWith('.js'))) {
    const path = join(directory, filename);
    const bundle = await readFile(path, 'utf8');
    const factory = inlineFactory.exec(bundle);
    if (!factory) continue;
    const [, name, options] = factory;
    const parser = bundledParser(bundle, factory, filename);
    const hash = createHash('sha256').update(parser).digest('hex').slice(0, 12);
    const parserFile = `office-parser-${hash}.js`;
    await writeFile(join(directory, parserFile), parser, 'utf8');
    const replacement = `function ${name}(${options}){return new Worker(new URL("./${parserFile}",import.meta.url),{type:"module",name:${options}?.name})}`;
    await writeFile(path, bundle.replace(factory[0], replacement), 'utf8');
    patched += 1;
  }
  if (patched !== 7) throw Error(`Unexpected number of bundled Office parsers: ${patched}`);
  await writeFile(frame, frameSource.replace(workerOnly, compatibleMode), 'utf8');
}
