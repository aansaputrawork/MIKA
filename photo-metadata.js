// Normalize metadata from original files and Drive listings into the photo record.
const PhotoMetadata = (() => {
 const MAX_METADATA_BYTES = 16 * 1024 * 1024;
 const clean = value => typeof value === "string" ? value.replace(/[\x00-\x1f\x7f]/g, " ").trim().slice(0, 120) : "";

 function coordinates(lat, lng) {
  return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180
   ? {lat, lng} : {};
 }

 function camera(make, model) {
  const cameraMake = clean(make), cameraModel = clean(model);
  return {...(cameraMake && {cameraMake}), ...(cameraModel && {cameraModel})};
 }

 function cameraLabel(photo) {
  const {cameraMake: make = "", cameraModel: model = ""} = camera(photo.cameraMake, photo.cameraModel);
  const normalizedModel = model.toLowerCase(), normalizedMake = make.toLowerCase();
  return normalizedModel === normalizedMake || normalizedModel.startsWith(normalizedMake + " ")
   ? model : [make, model].filter(Boolean).join(" ");
 }

 function captureDate(value, offset) {
  const raw = clean(value);
  if (!/^\d{4}[:-]\d{2}[:-]\d{2}[ T]/.test(raw)) return undefined;
  const exif = raw.match(/^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})(Z|[+-]\d{2}:\d{2})?$/);
  const zone = /^[+-]\d{2}:\d{2}$/.test(offset || "") ? offset : "";
  const date = exif
   ? Date.parse(`${exif[1]}-${exif[2]}-${exif[3]}T${exif[4]}:${exif[5]}:${exif[6]}${exif[7] || zone}`)
   : Date.parse(raw);
  return Number.isFinite(date) ? date : undefined;
 }

 const LOCATION_KEY = "com.apple.quicktime.location.ISO6709";
 const atomType = (view, at) => String.fromCharCode(...new Uint8Array(view.buffer, view.byteOffset + at, 4));
 const string = bytes => new TextDecoder().decode(bytes).replace(/\0+$/, "").trim();
 const isVideo = file => /^(?:video\/(?:quicktime|mp4|x-m4v|3gpp))$/i.test(file.type || "") || /\.(?:mov|mp4|m4v|3gp)$/i.test(file.name || "");

 function iso6709(value) {
  const match = value.match(/^([+-]\d{1,2}(?:\.\d+)?)([+-]\d{1,3}(?:\.\d+)?)(?:[+-]\d+(?:\.\d+)?)?\/?$/);
  return match ? coordinates(Number(match[1]),Number(match[2])) : {};
 }

 async function readVideoLocation(size, readRange, signal) {
  if (!Number.isSafeInteger(size) || size < 8) return {};
  let block, start = -1, requests = 0;
  async function read(offset, count) {
   if (signal?.aborted || offset + count > size || count > 262144) throw new Error("Invalid video metadata range");
   if (!block || offset < start || offset + count > start + block.byteLength) {
    if (++requests > 24) throw new Error("Video metadata scan limit reached");
    block = new DataView(await readRange(offset, Math.min(size, offset + Math.max(count, 65536))));
    start = offset;
   }
   if (offset + count > start + block.byteLength) throw new Error("Incomplete video atom");
   return new DataView(block.buffer, block.byteOffset + offset - start, count);
  }
  async function* atoms(start, end) {
   let count = 0;
   for (let offset = start; offset + 8 <= end && count++ < 256;) {
    const header = await read(offset, 8);
    let length = header.getUint32(0), body = offset + 8;
    if (length === 1) {
     const extended = await read(body, 8);
     length = Number(extended.getBigUint64(0));
     body += 8;
    } else if (!length) length = end - offset;
    if (!Number.isSafeInteger(length) || length < body - offset || length > end - offset) break;
    yield {kind:atomType(header,4),id:header.getUint32(4),body,end:offset + length};
    offset += length;
   }
  }
  async function value(atom, skip) {
   const length = atom.end - atom.body - skip;
   if (length <= 0 || length > 1024) return {};
   const view = await read(atom.body + skip, length);
   return iso6709(string(new Uint8Array(view.buffer,view.byteOffset,view.byteLength)));
  }
  async function inMeta(meta) {
   if (meta.end - meta.body < 8) return {};
   const first = await read(meta.body, 4);
   // QuickTime metadata may omit the FullBox version and flags.
   const body = first.getUint32(0) <= 1 ? meta.body + 4 : meta.body;
   let keys, items;
   for await (const atom of atoms(body,meta.end)) {
    if (atom.kind === "keys") keys = atom;
    if (atom.kind === "ilst") items = atom;
   }
   if (!items) return {};
   let locationId;
   if (keys && keys.end - keys.body >= 8) {
    let offset = keys.body + 8;
    const count = (await read(keys.body + 4,4)).getUint32(0);
    for (let id = 1; id <= count && id <= 256 && offset + 8 <= keys.end; id++) {
     const header = await read(offset,8), length = header.getUint32(0);
     if (length < 8 || length > keys.end - offset) break;
     if (length === LOCATION_KEY.length + 8 && atomType(header,4) === "mdta") {
      const name = await read(offset + 8,length - 8);
      if (string(new Uint8Array(name.buffer,name.byteOffset,name.byteLength)) === LOCATION_KEY) locationId = id;
     }
     offset += length;
    }
   }
   for await (const entry of atoms(items.body,items.end)) {
    if (entry.id !== locationId && entry.kind !== "©xyz") continue;
    for await (const data of atoms(entry.body,entry.end)) if (data.kind === "data") return value(data,8);
   }
   return {};
  }
  async function inLocationBox(atom) {
   const length = Math.min(1024, atom.end - atom.body);
   if (length < 20) return {};
   const view = await read(atom.body,length);
   // 3GPP location box stores longitude and latitude in signed 16.16 fixed point.
   let endOfName = 6;
   while (endOfName + 14 < length && view.getUint8(endOfName) !== 0) endOfName++;
   if (endOfName + 14 > length || view.getUint8(endOfName) !== 0) return {};
   return coordinates(view.getInt32(endOfName + 6)/65536,view.getInt32(endOfName + 2)/65536);
  }
  async function inMovie(start, end, nested = false) {
   for await (const atom of atoms(start,end)) {
    let result;
    if (atom.kind === "meta") result = await inMeta(atom);
    if (atom.kind === "©xyz") result = await value(atom,4);
    if (atom.kind === "loci") result = await inLocationBox(atom);
    if (atom.kind === "udta" && !nested) result = await inMovie(atom.body,atom.end,true);
    if (result?.lat !== undefined) return result;
   }
   return {};
  }
  try {
   // Walk the box headers so a large media payload can be skipped with a seek.
   for await (const atom of atoms(0,size)) if (atom.kind === "moov") return await inMovie(atom.body,atom.end);
  } catch (_) {}
  return {};
 }

 async function read(file,signal) {
  if (isVideo(file)) return readVideoLocation(file.size,(start,end)=>file.slice(start,end).arrayBuffer(),signal);
  if (!/^image\/(?:jpe?g|heic|heif)(?:-sequence)?$/i.test(file.type) && !/\.(?:jpe?g|heic|heif)$/i.test(file.name)) return {};
  try {
   // Read in slices and bound memory even if a file puts its metadata after the image payload.
   const input = file.size > MAX_METADATA_BYTES ? new File([file.slice(0, MAX_METADATA_BYTES)], file.name) : file;
   const reader = typeof module === "object" && module.exports ? require("./vendor/exif-reader.js") : globalThis.ExifReader;
   const tags = await reader.load(input, {
    length: "auto", expanded: true, includeOffsets: true,
    includeTags: {exif: ["Make", "Model", "DateTimeOriginal", "DateTimeDigitized", "DateTime",
     "OffsetTimeOriginal", "OffsetTimeDigitized", "OffsetTime"], gps: true},
   });
   const tag = name => tags.exif?.[name]?.description;
   const date = captureDate(tag("DateTimeOriginal"), tag("OffsetTimeOriginal"))
    ?? captureDate(tag("DateTimeDigitized"), tag("OffsetTimeDigitized"))
    ?? captureDate(tag("DateTime"), tag("OffsetTime"));
   return {
    ...(date !== undefined && {date}),
    ...coordinates(tags.gps?.Latitude, tags.gps?.Longitude),
    ...camera(tag("Make"), tag("Model")),
   };
  } catch (_) {
   return {};
  }
 }

 function fromDrive(image) {
  if (!image) return {};
  const date = captureDate(image.time);
  return {
   ...(date !== undefined && {date}),
   ...coordinates(image.location?.latitude, image.location?.longitude),
   ...camera(image.cameraMake, image.cameraModel),
  };
 }

 return {read, fromDrive, cameraLabel, readVideoLocation, isVideo};
})();

if (typeof module === "object" && module.exports) module.exports = PhotoMetadata;
