const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {test} = require("node:test");
const metadata = require("../photo-metadata.js");

const date = Date.parse("2025-08-17T12:34:56+07:00");
const coordinates = {lat:-6.2,lng:106.8};
const camera = {cameraMake:"MIKA Test",cameraModel:"Camera 1"};

for (const extension of ["jpg","heic","heif"]) {
 test(`reads capture time with offset, signed GPS and camera from .${extension}`, async () => {
  const name = `photo-exif.${extension}`;
  const bytes = fs.readFileSync(path.join(__dirname, "fixtures", name));
  const file = new File([bytes], name);
  assert.deepEqual(await metadata.read(file), {date,...coordinates,...camera});
  assert.deepEqual(Buffer.from(await file.arrayBuffer()), bytes);
 });
}

test("ignores corrupt metadata and unsupported media", async () => {
 assert.deepEqual(await metadata.read(new File(["invalid"], "broken.heic")), {});
 assert.deepEqual(await metadata.read(new File(["video"], "test.mov")), {});
});

test("normalizes Drive EXIF, including partial and invalid metadata", () => {
 assert.deepEqual(metadata.fromDrive({
  time:"2025:08:17 12:34:56+07:00",location:{latitude:-6.2,longitude:106.8},
  cameraMake:"MIKA Test",cameraModel:"Camera 1",
 }), {date,...coordinates,...camera});
 assert.deepEqual(metadata.fromDrive({time:"unknown",location:{latitude:91,longitude:5}}), {});
 assert.deepEqual(metadata.fromDrive({location:{latitude:0,longitude:0}}), {lat:0,lng:0});
 assert.deepEqual(metadata.fromDrive(null), {});
 assert.equal(metadata.cameraLabel({cameraMake:"Canon",cameraModel:"Canon EOS"}), "Canon EOS");
 assert.equal(metadata.cameraLabel(camera), "MIKA Test Camera 1");
});

for (const name of ["video-gps.mov", "video-gps-legacy.mov", "video-gps.mp4"]) {
 test(`reads GPS from a real ${name} fixture`, async () => {
  const bytes = fs.readFileSync(path.join(__dirname, "fixtures", name));
  const file = new File([bytes], name);
  const {lat,lng} = await metadata.read(file);
  assert.ok(Math.abs(lat-coordinates.lat)<0.00002);
  assert.ok(Math.abs(lng-coordinates.lng)<0.00002);
  assert.deepEqual(Buffer.from(await file.arrayBuffer()), bytes);
 });
}

test("finds MOV location after a large media payload using small byte ranges", async () => {
 const bytes = fs.readFileSync(path.join(__dirname,"fixtures","video-gps.mov"));
 const movie = bytes.subarray(bytes.indexOf("moov")-4);
 const largePayloadLength = 500000000;
 const header = Buffer.alloc(8);
 header.writeUInt32BE(largePayloadLength);
 header.write("mdat",4);
 const ranges = [];
 const location = await metadata.readVideoLocation(largePayloadLength+movie.length,(start,end)=>{
  ranges.push([start,end]);
  const range = new Uint8Array(end-start);
  range.set(start===0?header:movie);
  return range.buffer;
 });
 assert.deepEqual(location,coordinates);
 assert.deepEqual(ranges,[[0,65536],[largePayloadLength,largePayloadLength+movie.length]]);
});
