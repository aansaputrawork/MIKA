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

 async function read(file) {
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

 return {read, fromDrive, cameraLabel};
})();

if (typeof module === "object" && module.exports) module.exports = PhotoMetadata;
