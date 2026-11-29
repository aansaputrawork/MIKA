const assert = require("node:assert/strict");
const { createServer } = require("node:http");
const { readFile } = require("node:fs/promises");
const { once } = require("node:events");
const { extname, resolve, sep } = require("node:path");
const { chromium } = require("playwright-core");

// Two seconds of solid blue, generated as a synthetic VP9 playback fixture.
const video = Buffer.from("GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAAOGEU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHWTbuMU6uEElTDZ1OsggEjTbuMU6uEHFO7a1OsggNw7AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmsCrXsYMPQkBNgIxMYXZmNjEuNy4xMDNXQYxMYXZmNjEuNy4xMDNEiYhAn0AAAAAAABZUrmvIrgEAAAAAAAA/14EBc8WInVFf8qeIpPCcgQAitZyDdW5kiIEAhoVWX1ZQOYOBASPjg4QF9eEA4JCwgTC6gTCagQJVsIRVuYEBElTDZ0B/c3OfY8CAZ8iZRaOHRU5DT0RFUkSHjExhdmY2MS43LjEwM3Nz2mPAi2PFiJ1RX/KniKTwZ8ilRaOHRU5DT0RFUkSHmExhdmM2MS4xOS4xMDEgbGlidnB4LXZwOWfIoUWjiERVUkFUSU9ORIeTMDA6MDA6MDIuMDAwMDAwMDAwAB9DtnVBwueBAKOugQAAgIJJg0IAAvAC9gA4JBwYQgAAMGAAAF5H//+amYH/////sUwL////46SAAKOTgQBkAIYAQJKcAElAAAMgAABUcKOTgQDIAIYAQJKcAErAAAMgAABUcKOTgQEsAIYAQJKcAEnAAAMgAABUcKOTgQGQAIYAQJKcAEigAAMgAABUcKOTgQH0AIYAQJKcAEeAAAMgAABUcKOTgQJYAIYAQJKcAEbgAAMgAABUcKOTgQK8AIYAQJKcAEZAAAMgAABUcKOTgQMgAIYAQJKcAEXAAAMgAABUcKOTgQOEAIYAQJKcAEVAAAMgAABUcKOTgQPoAIYAwJKcAEEgAAMgAABUcKOTgQRMAIYAQJKcAETgAAMgAABUcKOTgQSwAIYAQJKcAERgAAMgAABUcKOTgQUUAIYAQJKcAEQAAAMgAABUcKOTgQV4AIYAQJKcAEOgAAMgAABUcKOTgQXcAIYAQJKcAENAAAMgAABUcKOTgQZAAIYAQJKcAEMAAAMgAABUcKOTgQakAIYAQJKcAELAAAMgAABUcKOTgQcIAIYAQJKcAEKAAAMgAABUcKOTgQdsAIYAQJKcAEJAAAMgAABUcBxTu2uRu4+zgQC3iveBAfGCAajwgQM=", "base64");

async function run() {
  const www = resolve("www");
  const types = { ".html": "text/html", ".js": "application/javascript", ".css": "text/css", ".png": "image/png" };
  const server = createServer(async (request, response) => {
    const pathname = new URL(request.url, "http://localhost").pathname;
    if (pathname === "/fixture.webm") {
      response.writeHead(200, {"Content-Type": "video/webm"}).end(video);
      return;
    }
    const file = resolve(www, "." + (pathname === "/" ? "/index.html" : pathname));
    try {
      if (!file.startsWith(www + sep)) throw new Error("Invalid test path");
      const body = await readFile(file);
      response.writeHead(200, { "Content-Type": types[extname(file)] || "application/octet-stream" });
      response.end(body);
    } catch (_) { response.writeHead(404).end(); }
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  let browser;
  try {
    browser = await chromium.launch({
      executablePath: process.env.CHROMIUM_PATH,
    });
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce", serviceWorkers: "block" });
    const errors = [];
    page.on("pageerror", error => { errors.push(error.message); console.error(error.message); });
    const root = `http://127.0.0.1:${server.address().port}`;
    await page.route("**/*", route => route.request().url().startsWith(root) ? route.continue() : route.abort());
    await page.route("**/supabase-adapter.js", route => route.fulfill({ contentType: "application/javascript", body: `
      window.claude={use:async name=>name==="user"?{id:async()=>"test",me:async()=>({})}:{
        doc:()=>({collection:()=>({doc:()=>({onSnapshot:()=>{}}),onSnapshot:callback=>callback({docs:[]})})})
      }};
      window.LDrive={init(){},albumDrives:()=>[]};
      window.lBadge=()=>"";
      window.vidSrc=async photo=>photo.url;
    ` }));
    await page.route("**/features.js", route => route.fulfill({ contentType: "application/javascript", body: "" }));
    await page.goto(root);
    await page.waitForFunction(() => S.ready, undefined, {timeout:5000});
    await page.evaluate(() => {
      const portrait = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="360" height="950"><rect width="100%" height="100%" fill="orange"/></svg>');
      const date = new Date().setDate(1);
      S.photos = ["a", "b"].map(id => ({id, w:360, h:950, th:portrait, url:portrait, name:"Portrait", cat:"People", date}));
      S.mon = new Date().getMonth();
      S.view = "col";
      render();
    });
    assert.equal(await page.locator(".cal-content .cm-month-card").count(), 2);
    const cal = await page.locator(".cm").boundingBox();
    const title = await page.locator(".cm-month-head h2").boundingBox();
    const first = await page.locator(".cm-month-card").first().boundingBox();
    assert.equal(cal.x, 20);
    assert.equal(title.x, 26);
    assert.equal(first.x, title.x);
    await page.locator(".cm-month-card").first().click();
    const viewer = page.locator(".pv");
    await viewer.waitFor();
    await page.waitForFunction(() => document.querySelector(".pv .pw img").naturalWidth > 0);
    const top = await viewer.locator("[data-c]").boundingBox();
    const photo = await viewer.locator(".pw img").first().boundingBox();
    const filmstrip = await viewer.locator(".pv-fs").boundingBox();
    const toolbar = await viewer.locator(".pv-bar").boundingBox();
    assert.equal(top.x, 26);
    assert.equal(top.y, 20);
    assert.equal((await viewer.locator(".pv-t").boundingBox()).x, top.x);
    assert.equal((await viewer.locator(".pv-fs .ft").first().boundingBox()).x, top.x);
    assert.ok(photo.y >= top.y + top.height);
    assert.ok(photo.y + photo.height <= filmstrip.y);
    assert.equal(toolbar.y - filmstrip.y - filmstrip.height, 16);
    assert.equal(844 - toolbar.y - toolbar.height, 14);
    assert.equal(await viewer.locator("[data-tg], .pv-cat").count(), 0);
    assert.equal(await viewer.locator(".pv-acts button").count(), 5);
    await viewer.locator("[data-c]").click();
    await viewer.waitFor({ state: "detached" });
    await page.evaluate(() => {
      const photo = S.photos[0];
      S.photos.unshift({...photo, id:"video", type:"video/webm", url:"/fixture.webm", w:48, h:48, date:photo.date + 1});
      render();
    });
    await page.locator('[data-month-photo="video"]').click();
    await viewer.locator("[data-vp]").click();
    await page.waitForFunction(() => document.querySelector(".pv video")?.currentTime > 0);
    await viewer.locator("[data-c]").click();
    await viewer.waitFor({ state: "detached" });

    await page.evaluate(() => {
      S.photos = S.photos.filter(photo => photo.id !== "video");
      const media = S.photos[0].th;
      const nets = { isLoaded: true };
      window.faceapi = {
        nets: { tinyFaceDetector: nets, faceLandmark68TinyNet: nets, faceRecognitionNet: nets },
        TinyFaceDetectorOptions: class {},
        euclideanDistance: () => 0.1,
        detectAllFaces: () => ({
          withFaceLandmarks: () => ({
            withFaceDescriptors: async () => ([{ descriptor: [0.1], detection: { box: {x:25,y:25,width:100,height:100} } }]),
          }),
        }),
      };
      window.getBlob = async photo => (await fetch(photo.th || media)).blob();
      S.view = "alb";
      render();
    });
    await page.locator('[data-sm="c_People"]').click();
    await page.locator("[data-scan-faces]").click();
    const person = page.locator("[data-person]");
    await person.waitFor();
    await page.waitForFunction(() => document.querySelector("[data-person]")?.textContent.includes("2 photos"));
    await person.click();
    assert.equal(await page.locator(".mas .mi").count(), 2);
    await page.locator("[data-people-back]").click();
    assert.equal(await person.count(), 1);

    await page.evaluate(() => {
      const media = S.photos[0].th;
      window.LDrive.albumDrives = () => [{id:"drive",email:"test@example.invalid"}];
      window.LDrive.listAlbum = async (_, folder, pageToken, flatFolders) => ({ files: folder === "root" && flatFolders ?
        [{id:"folder",name:"Drive test",mimeType:"application/vnd.google-apps.folder",parents:["another-folder"]}] :
        ["x","y"].map(id => ({id,name:id,mimeType:"image/png"})) });
      window.LDrive.albumThumb = async () => (await fetch(media)).blob();
      S.view = "alb";
      render();
    });
    const folder = page.locator('[data-dalb="open"][data-gid="folder"]').first();
    await folder.click();
    const driveGrid = page.locator(".dalb-grid");
    await driveGrid.locator("button").first().waitFor();
    const grid = await driveGrid.boundingBox();
    assert.equal(grid.x, 26);
    assert.equal(390 - grid.x - grid.width, 26);
    await driveGrid.locator("button").first().click();
    await viewer.waitFor();
    assert.equal(await viewer.locator(".pv-acts button").count(), 2);
    await page.waitForFunction(() => Array.from(document.querySelectorAll(".pv-fs img")).every(image => image.naturalWidth > 0));
    await viewer.locator("[data-c]").click();
    await viewer.waitFor({ state: "detached" });
    assert.deepEqual(errors, []);
    console.log("Browser smoke passed for calendar, portrait and video playback, People grouping and Drive thumbnails.");
  } finally {
    await browser?.close();
    server.close();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
