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
    page.setDefaultTimeout(7000);
    page.on("pageerror", error => { errors.push(error.message); console.error(error.message); });
    const root = `http://127.0.0.1:${server.address().port}`;
    await page.route("**/*", route => route.request().url().startsWith(root) ? route.continue() : route.abort());
    await page.route("**/supabase-adapter.js", route => route.fulfill({ contentType: "application/javascript", body: `
      const libraryTest=new URLSearchParams(location.search).get("library-test");
      window.librarySnapshots={};
      if(libraryTest==="slow"){
        const timeout=window.setTimeout;
        window.setTimeout=(fn,delay,...args)=>timeout(fn,delay===15000?100:delay,...args);
      }
      window.claude={use:async name=>name==="user"?{id:async()=>"test",me:async()=>({})}:{
        doc:()=>({collection:table=>({doc:()=>({onSnapshot:()=>{}}),onSnapshot:(callback,error)=>{
          if(libraryTest&&!sessionStorage.getItem("library-retry-ready")&&(table==="photos"||table==="albums")){
            librarySnapshots[table]={callback,error};
          }else callback({docs:[]});
        }})})
      }};
      window.LDrive={init(){},albumDrives:()=>[]};
      window.lBadge=()=>"";
      window.vidSrc=async photo=>photo.url;
      if(localStorage.getItem("test-drive-reload")){
        window.sb={auth:{getSession:async()=>({data:{session:{access_token:"test",user:{id:"test"}}}})}};
        window.LSB={docs:()=>[],orphans:()=>0,loaded:()=>true,reload:async()=>[]};
        window.MIKA_CONFIG={SUPABASE_URL:location.origin,SUPABASE_ANON_KEY:"test"};
      }
    ` }));
    await page.route("**/features.js", route => route.fulfill({ contentType: "application/javascript", body: "" }));
    const releaseLibrary = (table, docs) => page.evaluate(([name,records]) => {
      librarySnapshots[name].callback({docs:records.map(({id,...data})=>({id,data:()=>data}))});
    },[table,docs]);
    const sampleAlbum={id:"test-startup-album",name:"Album loaded after login",ids:[]};
    for(const first of ["albums","photos"]){
      await page.goto(root+`?library-test=${first}#alb`);
      await page.waitForFunction(()=>librarySnapshots.albums&&librarySnapshots.photos);
      await releaseLibrary(first,first==="albums"?[sampleAlbum]:[]);
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      assert.equal(await page.locator("#app [data-library-state]").getAttribute("data-library-state"),"loading");
      assert.equal(await page.locator("#scr, .nav").count(),0);
      await releaseLibrary(first==="albums"?"photos":"albums",first==="albums"?[]:[sampleAlbum]);
      await page.locator(".album-title",{hasText:sampleAlbum.name}).waitFor();
    }
    assert.match(await page.locator("[data-drive-root]").textContent(),/Loading Google Drive/);
    await page.evaluate(()=>{LDrive.st={drives:[]};render()});
    assert.match(await page.locator("[data-drive-root]").textContent(),/Connect Google Drive/);

    await page.goto(root+"?library-test=slow#alb");
    await page.waitForFunction(()=>librarySnapshots.albums&&librarySnapshots.photos);
    await page.locator('[data-library-state="slow"]').waitFor();
    assert.equal(await page.locator("#scr").count(),0);
    await releaseLibrary("photos",[]);
    await releaseLibrary("albums",[sampleAlbum]);
    await page.locator(".album-title",{hasText:sampleAlbum.name}).waitFor();

    await page.goto(root+"?library-test=error#alb");
    await page.waitForFunction(()=>librarySnapshots.albums&&librarySnapshots.photos);
    await releaseLibrary("photos",[]);
    await page.evaluate(()=>librarySnapshots.albums.error(new Error("fixture failure")));
    await page.locator('[data-library-state="error"]').waitFor();
    assert.equal(await page.locator("#scr").count(),0);
    await page.evaluate(()=>sessionStorage.setItem("library-retry-ready","1"));
    await Promise.all([page.waitForEvent("load"),page.getByRole("button",{name:"Retry",exact:true}).click()]);
    await page.locator("#scr").waitFor();
    assert.ok(await page.evaluate(()=>S.ready));
    assert.equal(await page.locator(".album-title",{hasText:sampleAlbum.name}).count(),0);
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

    const videoPreview=await page.evaluate(async()=>{
      const source=await (await fetch("/fixture.webm")).blob();
      const file=new File([source],"upload.webm",{type:"video/webm"});
      // Some media engines deliver frame data without a seeked event.
      const ignoreSeek=event=>{
        if(event.target.getAttribute("aria-hidden")==="true")event.stopImmediatePropagation();
      };
      document.addEventListener("seeked",ignoreSeek,true);
      let uploaded;
      try{
        const details=await prepareUploadDetails(file,{upload:async(candidate,_,signal,options)=>{
          const bytes=new Uint8Array(await candidate.arrayBuffer());
          uploaded={type:candidate.type,thumbnail:candidate._th,signature:Array.from(bytes.slice(0,2)),sign:options.sign,aborted:signal.aborted};
          return {id:"user/thumbs/video.jpg",url:""};
        }},"Auto");
        return {tid:details.tid,category:details.cat,w:details.w,h:details.h,uploaded,
          decoderCount:document.querySelectorAll('video[aria-hidden="true"]').length};
      }finally{document.removeEventListener("seeked",ignoreSeek,true)}
    });
    assert.deepEqual(videoPreview,{
      tid:"user/thumbs/video.jpg",category:"Motion",w:48,h:48,decoderCount:0,
      uploaded:{type:"image/jpeg",thumbnail:1,signature:[255,216],sign:false,aborted:false},
    });
    await page.evaluate(()=>{
      S.demo=true;
      const video=S.photos.find(photo=>photo.id==="video");
      video.th="";
      render();
    });
    await page.waitForFunction(()=>document.querySelector('img[data-vt="video"]')?.src.startsWith("data:image/jpeg"));

    await page.evaluate(() => {
      S.demo=false;
      S.photos = S.photos.filter(photo => photo.id !== "video");
      const media = S.photos[0].th;
      const nets = { isLoaded: true };
      let scans=0;
      window.faceapi = {
        nets: { tinyFaceDetector: nets, faceLandmark68TinyNet: nets, faceRecognitionNet: nets },
        TinyFaceDetectorOptions: class {},
        euclideanDistance: (left,right) => Math.abs(left[0]-right[0]),
        detectAllFaces: () => ({
          withFaceLandmarks: () => ({
            withFaceDescriptors: async () => (scans++===0?[0.1,0.9]:[0.1]).map(value=>({
              descriptor:[value], detection:{box:{x:25,y:25,width:100,height:100}},
            })),
          }),
        }),
      };
      window.getBlob = async photo => (await fetch(photo.th || media)).blob();
      S.view = "alb";
      render();
    });
    await page.locator('[data-sm="c_People"]').click();
    await page.locator("[data-scan-faces]").click();
    const person=page.locator("[data-person]");
    await page.waitForFunction(()=>document.querySelector("[data-person]")?.textContent.includes("2 photos")&&!document.querySelector("[data-stop-faces]"));
    assert.equal(await person.count(),2);
    await person.first().click();
    assert.equal(await page.locator(".mas .mi").count(),2);
    await page.locator("[data-manage-person]").click();
    await page.getByRole("button",{name:"Rename person"}).click();
    await page.locator(".sheet #ai").fill("Family");
    await page.locator(".sheet #ao").click();
    await page.locator(".detail-info h3",{hasText:"Family"}).waitFor();
    await page.locator("[data-manage-person]").click();
    await page.locator(".sheet:not(.cl)").getByRole("button",{name:"Merge with another group…"}).click();
    await page.getByRole("button",{name:"Person 2"}).click();
    await page.locator("[data-people-back]").click();
    assert.equal(await person.count(),1);
    await page.evaluate(()=>MikaPeople.start("other-account"));
    await person.waitFor({state:"detached"});
    await page.evaluate(()=>MikaPeople.start("test"));
    await person.filter({hasText:"Family"}).waitFor();
    assert.equal(await person.count(),1);
    assert.equal(await page.locator("[data-scan-faces]").count(),0);

    await page.evaluate(()=>{
      window.smallGallery=S.photos;
      S.photos=Array.from({length:1200},(_,index)=>({...smallGallery[index%2],id:"scale"+index}));
      S.sm={t:"Large library",key:"large-test",f:()=>true};
      S.view="albsm";render();
    });
    const virtualTiles=page.locator("[data-virtual-grid] .mi");
    await virtualTiles.first().waitFor();
    assert.ok(await virtualTiles.count()<96);
    await page.locator("[data-grid-more]").click();
    assert.equal(await page.evaluate(()=>S.grid.limit),192);
    await page.locator("#scr").evaluate(screen=>{screen.scrollTop=screen.scrollHeight});
    await page.waitForFunction(()=>document.querySelector('[data-virtual-grid] [data-id="scale191"]'));
    assert.equal(await page.locator('[data-virtual-grid] [data-id="scale0"]').count(),0);
    assert.ok(await virtualTiles.count()<96);
    await page.locator("#scr").evaluate(screen=>{screen.scrollTop=0});
    await page.waitForFunction(()=>document.querySelector('[data-virtual-grid] [data-id="scale0"]'));
    await page.locator("[data-selb]").click();
    await page.locator("[data-sall]").click();
    assert.equal(await page.locator("#sc").textContent(),"1200");
    await page.locator(".nav [data-sx]").click();
    await page.evaluate(()=>{S.photos=smallGallery;delete window.smallGallery;S.view="alb";render()});

    await page.evaluate(() => {
      const media = S.photos[0].th;
      window.LDrive.albumDrives = () => [{id:"drive",email:"test@example.invalid"}];
      window.LDrive.listAlbum = async (_, folder, pageToken, flatFolders) => ({ files: folder === "root" && flatFolders ?
        [{id:"folder",name:"Drive test",mimeType:"application/vnd.google-apps.folder",parents:["another-folder"]}] :
        [{id:"x",width:360,height:950,cameraModel:"Test Drive Camera",location:{latitude:-6.2,longitude:106.8},time:"2025:08:17 12:34:56+07:00"},{id:"y",width:950,height:360},{id:"z"}]
          .map(({id,...metadata}) => ({id,name:id,mimeType:"image/png",imageMediaMetadata:metadata})) });
      window.LDrive.albumThumb = async () => (await fetch(media)).blob();
      S.view = "alb";
      render();
    });
    const folder = page.locator('[data-dalb="open"][data-gid="folder"]').first();
    await folder.waitFor();
    await folder.evaluate(node => {
      node.scrollIntoView({block:"center"});
      document.addEventListener("click", function rememberAlbumScroll(event) {
        if (!event.target.closest('[data-dalb="open"]')) return;
        window.albumListScroll = document.querySelector("#scr").scrollTop;
        document.removeEventListener("click", rememberAlbumScroll, true);
      }, true);
    });
    await folder.click();
    const albumListScroll = await page.evaluate(() => window.albumListScroll);
    assert.ok(albumListScroll > 0);
    const driveGrid = page.locator(".dalb-grid");
    await driveGrid.locator("button").first().waitFor();
    const detailLayout = async (layoutGrid, viewportWidth) => {
      await page.setViewportSize({width:viewportWidth,height:844});
      const screen = page.locator(".album-detail-screen");
      const [frame,header,hero,grid] = await Promise.all([
        screen.boundingBox(), screen.locator(".top.detail-edge").boundingBox(),
        screen.locator(".hero.detail-edge").boundingBox(), layoutGrid.boundingBox(),
      ]);
      for (const element of [header,hero,grid]) {
        assert.equal(element.x - frame.x, 26);
        assert.equal(frame.x + frame.width - element.x - element.width, 26);
      }
      assert.equal(await screen.evaluate(node => node.scrollWidth), frame.width);
      assert.match(await screen.evaluate(node => getComputedStyle(node).backgroundImage), /linear-gradient/);
    };
    await detailLayout(driveGrid, 320);
    await detailLayout(driveGrid, 390);
    await detailLayout(driveGrid, 1100);
    assert.equal(await driveGrid.evaluate(node => getComputedStyle(node).columnCount), "3");
    await detailLayout(driveGrid, 390);
    const [portraitTile, landscapeTile, fallbackTile] = await driveGrid.locator("button").evaluateAll(nodes => nodes.map(node => {
      const {width,height} = node.getBoundingClientRect();
      return width / height;
    }));
    assert.ok(Math.abs(portraitTile - 360 / 950) < 0.01);
    assert.ok(Math.abs(landscapeTile - 950 / 360) < 0.01);
    assert.equal(fallbackTile, 1);
    await driveGrid.locator("button").first().click();
    await viewer.waitFor();
    assert.equal(await viewer.locator(".pv-acts button").count(), 2);
    await page.waitForFunction(() => Array.from(document.querySelectorAll(".pv-fs img")).every(image => image.naturalWidth > 0));
    const photoDetails = page.locator(".pvi");
    await viewer.locator("[data-i]").click();
    assert.match(await photoDetails.textContent(), /CameraTest Drive Camera/);
    assert.match(await photoDetails.textContent(), /Location-6\.20, 106\.80/);
    await page.evaluate(() => closeS(document.querySelector(".pvi")));
    await photoDetails.waitFor({state:"detached"});
    await viewer.locator("[data-c]").click();
    await viewer.waitFor({ state: "detached" });
    await page.locator('[data-dalb="back"]').click();
    await folder.waitFor();
    assert.equal(await page.locator("#scr").evaluate(screen => screen.scrollTop), albumListScroll);
    await folder.click();
    await page.waitForFunction(() => {
      const image = document.querySelector(".dalb-grid img");
      return image?.naturalWidth > 0 && getComputedStyle(image).opacity === "1";
    });
    await page.locator('[data-dalb="back"]').click();
    await page.locator('[data-sm="photos"]').click();
    await detailLayout(page.locator(".album-detail-screen > .mas"), 390);
    await page.evaluate(() => {
      S.albums = [{id:"layout-album",name:"LongAlbumTitle".repeat(16),ids:[S.photos[0].id]}];
      S.album = "layout-album";
      S.view = "album";
      render();
    });
    await detailLayout(page.locator(".album-detail-screen > .mas"), 320);
    await page.setViewportSize({width:390,height:844});
    await page.setViewportSize({width:320,height:700});
    await page.evaluate(()=>{
      const photo=S.photos[0];
      window.albumPickerWrites=[];
      db.doc=()=>({collection:()=>({doc:id=>({set:async row=>albumPickerWrites.push({id,row})})})});
      S.albums=[{id:"compact",name:"Weekend",ids:[]},
        {id:"long",name:"AlbumName".repeat(50),ids:[photo.id]},
        ...Array.from({length:25},(_,i)=>({id:"remaining"+i,name:"Album "+i,ids:[]}))];
      LViewer(photo.id,S.photos);
    });
    await viewer.locator("[data-i]").click();
    const addAction=photoDetails.getByRole("button",{name:"Add to album"});
    const detailHierarchy=await photoDetails.evaluate(panel=>{
      const button=panel.querySelector("[data-alb]");
      return [
        getComputedStyle(panel.querySelector("h3")).fontSize,
        getComputedStyle(button).fontSize,
        getComputedStyle(panel.querySelector(".row .v")).fontSize,
        Math.round(button.getBoundingClientRect().height),
      ];
    });
    assert.deepEqual(detailHierarchy,["18px","14px","14px",44]);
    const actionGlass=await addAction.evaluate(button=>{
      const css=getComputedStyle(button);
      return [css.backgroundColor,css.borderColor,css.borderTopWidth,css.borderTopLeftRadius];
    });
    await addAction.click();
    const albumPicker = page.getByRole("dialog",{name:"Add to album"});
    await photoDetails.waitFor({state:"detached"});
    const pickerGeometry=await albumPicker.locator(":scope > div").evaluate(panel=>{
      const {width,height}=panel.getBoundingClientRect(),list=panel.querySelector(".album-choices");
      const short=list.querySelector('[data-x="compact"]'),long=list.querySelector('[data-x="long"]');
      const styles=getComputedStyle(short),glass=document.createElement("span");
      glass.style.backgroundColor="var(--pg-fill)";
      glass.style.borderColor="var(--pg-line)";
      glass.style.position="absolute";
      panel.append(glass);
      const expected=getComputedStyle(glass);
      return {width,height,short:short.getBoundingClientRect().height,long:long.getBoundingClientRect().height,
        scrolls:list.scrollHeight>list.clientHeight,overflow:list.scrollWidth>list.clientWidth,
        glass:styles.backgroundColor===expected.backgroundColor&&styles.borderColor===expected.borderColor,
        border:styles.borderTopWidth,radius:styles.borderTopLeftRadius};
    });
    assert.deepEqual(await albumPicker.getByRole("button",{name:"Weekend"}).evaluate(button=>{
      const css=getComputedStyle(button);
      return [css.backgroundColor,css.borderColor,css.borderTopWidth,css.borderTopLeftRadius];
    }),actionGlass);
    assert.equal(pickerGeometry.glass,true);
    assert.equal(pickerGeometry.border,"1px");
    assert.equal(pickerGeometry.radius,"12px");
    assert.equal(pickerGeometry.width,288);
    assert.ok(pickerGeometry.height<=460);
    assert.equal(pickerGeometry.short,44);
    assert.ok(pickerGeometry.long<=58);
    assert.equal(pickerGeometry.scrolls,true);
    assert.equal(pickerGeometry.overflow,false);
    await page.setViewportSize({width:1100,height:850});
    assert.equal(Math.round((await albumPicker.locator(":scope > div").boundingBox()).width),420);
    await page.setViewportSize({width:320,height:700});
    assert.equal(await albumPicker.locator('[data-x="long"]').getAttribute("aria-pressed"),"true");
    await albumPicker.getByRole("button",{name:"Weekend"}).click();
    await albumPicker.waitFor({state:"detached"});
    await page.waitForFunction(()=>albumPickerWrites.some(write=>write.id==="compact"&&write.row.ids.length===1));
    await viewer.locator("[data-i]").click();
    await addAction.click();
    assert.equal(await albumPicker.getByRole("button",{name:"Weekend"}).getAttribute("aria-pressed"),"true");
    await albumPicker.getByRole("button",{name:"Weekend"}).click();
    await albumPicker.waitFor({state:"detached"});
    await page.waitForFunction(()=>albumPickerWrites.some(write=>write.id==="compact"&&!write.row.ids.length));
    await viewer.locator("[data-c]").click();
    await viewer.waitFor({state:"detached"});

    await page.evaluate(()=>{
      S.view="albsm";S.sm={t:"Photos",f:()=>true};
      S.selOn=true;S.sel=new Set(S.photos.map(photo=>photo.id));render();
    });
    await page.locator("[data-sa]").click();
    await albumPicker.getByRole("button",{name:"New album…"}).click();
    const albumName=page.getByRole("textbox",{name:"Album name"});
    await albumName.fill("New compact album");
    const namePanel=page.locator(".album-name-sheet > div");
    assert.equal(Math.round((await namePanel.boundingBox()).width),288);
    await namePanel.getByRole("button",{name:"Save"}).click();
    await page.waitForFunction(()=>albumPickerWrites.some(write=>write.row.name==="New compact album"&&write.row.ids.length===2));
    await page.setViewportSize({width:390,height:844});
    await page.evaluate(() => {
      const deleted = {...S.photos[0],id:"trash-photo",del:Date.now()};
      S.trash=[deleted];
      window.trashWrites=[];
      db.doc=()=>({collection:()=>({doc:id=>({set:async row=>window.trashWrites.push({id,row})})})});
      S.view="albtrash";
      render();
    });
    await page.locator('.mi[data-id="trash-photo"]').click();
    await page.locator("[data-srec]").click();
    await page.waitForFunction(() => S.photos.some(photo => photo.id==="trash-photo"));
    const writes=await page.evaluate(()=>trashWrites);
    assert.equal(writes.length,1);
    assert.ok(!("del" in writes[0].row));

    const heic = await readFile("tests/fixtures/photo-exif.heic");
    await page.evaluate((bytes) => {
      window.netOK=()=>true;
      window.fpOf=async()=>"";
      window.lSuffix=()=>"";
      window.lAct=()=>null;
      window.storagePicker=()=>'<select id=sm><option value=both>Both</option><option value=supabase>MIKA Cloud</option></select><select id=dc><option value=drive>Drive</option></select>';
      LDrive.ff=[];
      window.uploadAttempts=[];
      window.finishUpload=null;
      assets.upload=(file,_,signal)=>{
        if(file._th)return Promise.resolve({id:"thumb",url:""});
        uploadAttempts.push({mode:file._mode,conn:file._conn});
        return new Promise((resolve,reject)=>{
          signal.addEventListener("abort",()=>reject(signal.reason),{once:true});
          window.finishUpload=()=>resolve({id:"original",url:"",sizeBytes:file.size});
        });
      };

      window.testFile=new File([Uint8Array.from(bytes)],"upload.heic",{type:"image/heic"});
      upload([testFile],{mode:"both",conn:"drive",category:"Nature"});
    },[...heic]);
    await page.locator(".sheet #go").click();
    await page.waitForFunction(() => uploadAttempts.length===1);
    await page.locator("[data-upload-pause]").click();
    assert.equal(await page.locator("[data-upload-pause]").textContent(),"Resume");
    await page.locator("[data-upload-pause]").click();
    await page.waitForFunction(() => uploadAttempts.length===2);
    assert.deepEqual(await page.evaluate(()=>uploadAttempts),[{mode:"both",conn:"drive"},{mode:"both",conn:"drive"}]);
    await page.evaluate(()=>finishUpload());
    await page.locator("[data-upload-pause]").waitFor({state:"detached"});
    assert.equal(await page.evaluate(()=>trashWrites.filter(write=>write.row.aid==="original").length),1);
    const savedMetadata = await page.evaluate(() => {
      const {date,lat,lng,cameraMake,cameraModel,type,size} = trashWrites.find(write => write.row.aid==="original").row;
      return {date,lat,lng,cameraMake,cameraModel,type,size};
    });
    assert.deepEqual(savedMetadata, {
      date:Date.parse("2025-08-17T12:34:56+07:00"),lat:-6.2,lng:106.8,
      cameraMake:"MIKA Test",cameraModel:"Camera 1",type:"image/heic",size:heic.length,
    });
    await page.evaluate(() => {
      const row = trashWrites.find(write => write.row.aid==="original").row;
      const sample = {...S.photos[0],...row,id:"metadata-preview",url:S.photos[0].url,th:S.photos[0].th};
      GEO[gk(sample.lat,sample.lng)] = "Jakarta, Indonesia";
      LViewer(sample.id,[sample]);
    });
    await viewer.locator("[data-i]").click();
    assert.match(await photoDetails.textContent(), /CameraMIKA Test Camera 1/);
    assert.match(await photoDetails.textContent(), /LocationJakarta, Indonesia/);
    await page.evaluate(() => closeS(document.querySelector(".pvi")));
    await photoDetails.waitFor({state:"detached"});
    await viewer.locator("[data-c]").click();
    await viewer.waitFor({state:"detached"});
    await page.evaluate(()=>upload([testFile],{mode:"both",conn:"drive",category:"Nature"}));
    await page.locator(".sheet #go").click();
    await page.waitForFunction(() => uploadAttempts.length===3);
    await page.locator("[data-upload-cancel]").click();
    await page.locator("[data-upload-cancel]").waitFor({state:"detached"});
    assert.equal(await page.evaluate(()=>trashWrites.filter(write=>write.row.aid==="original").length),1);

    const jpeg = await readFile("tests/fixtures/photo-exif.jpg");
    await page.evaluate(bytes => {
      window.limitedUpload = {originals:0,thumbnailAborted:false,categorizationStarted:false};
      window.autoCat=()=>{
        limitedUpload.categorizationStarted=true;
        return new Promise(()=>{});
      };
      assets.upload=async (file,progress,signal)=>{
        if(file._th)return new Promise((_,reject)=>{
          signal.addEventListener("abort",()=>{
            limitedUpload.thumbnailAborted=true;
            reject(signal.reason);
          },{once:true});
        });
        limitedUpload.originals++;
        progress(100,file.size,file.size);
        return {id:"limited-original",url:"",sizeBytes:file.size};
      };
      const file = new File([Uint8Array.from(bytes)],"slow-preview.jpg",{type:"image/jpeg"});
      upload([file],{mode:"supabase",category:"Auto"});
    },[...jpeg]);
    await page.locator(".sheet #go").click();
    await page.waitForFunction(()=>document.querySelector("#fs0")?.textContent==="Preparing preview and metadata…");
    await page.locator("[data-upload-pause]").waitFor({state:"detached",timeout:10000});
    const fallback = await page.evaluate(()=>{
      const rows = trashWrites.filter(write=>write.row.aid==="limited-original");
      return {...limitedUpload,rows:rows.length,category:rows[0]?.row.cat,camera:rows[0]?.row.cameraModel};
    });
    assert.deepEqual(fallback,{originals:1,thumbnailAborted:true,categorizationStarted:true,rows:1,category:"Other",camera:"Camera 1"});
    await page.evaluate(()=>delete window.autoCat);

    await page.evaluate(()=>{
      window.downloadAttempts=0;
      window.downloadSaves=0;
      window.getBlob=(_, {signal})=>new Promise((resolve,reject)=>{
        downloadAttempts++;
        signal.addEventListener("abort",()=>reject(signal.reason),{once:true});
        window.finishDownload=()=>resolve(new Blob(["data"],{type:"image/jpeg"}));
      });
      window.LDL.save=async()=>{
        downloadSaves++;
        return {kind:"saved",msg:"Saved to Downloads"};
      };
      LViewer(S.photos[0].id,[S.photos[0]]);
    });
    await page.locator(".pv [data-d]").click();
    await page.waitForFunction(()=>downloadAttempts===1);
    const downloadCard=page.locator(".download-progress");
    await downloadCard.getByRole("button",{name:"Pause"}).click();
    await downloadCard.getByRole("button",{name:"Resume"}).click();
    await page.waitForFunction(()=>downloadAttempts===2);
    await page.evaluate(()=>finishDownload());
    await page.waitForFunction(()=>downloadSaves===1);
    await page.locator(".pv [data-d]").click();
    await page.waitForFunction(()=>downloadAttempts===3);
    await downloadCard.getByRole("button",{name:"Cancel"}).click();
    await page.waitForFunction(()=>document.querySelector(".download-progress .lp-t")?.textContent==="Download cancelled");
    assert.equal(await page.evaluate(()=>downloadSaves),1);
    await page.locator(".pv [data-c]").click();
    await viewer.waitFor({state:"detached"});

    await page.evaluate(()=>{
      S.photos[0].name="Cover portrait";
      const button=document.createElement("button");
      button.dataset.cov="1";button.textContent="Edit test cover";document.body.append(button);
    });
    await page.getByRole("button",{name:"Edit test cover"}).click();
    await page.getByRole("button",{name:"Choose from library"}).click();
    const cover=page.locator(".cover-picker img").first();
    const tile=await cover.boundingBox();
    assert.equal(Math.round(tile.width),Math.round(tile.height));
    assert.equal(await cover.evaluate(image=>getComputedStyle(image).objectFit),"contain");
    await page.getByRole("button",{name:"Cover portrait"}).click();
    await page.locator(".cover-picker").waitFor({state:"detached"});
    await page.evaluate(()=>AlbumCovers.edit(AlbumCovers.key("category","test"),()=>S.photos));
    await page.getByRole("button",{name:"Choose from library"}).click();
    assert.equal(await page.locator(".cover-picker img").first().evaluate(image=>getComputedStyle(image).objectFit),"contain");
    await page.evaluate(()=>closeS(document.querySelector(".cover-picker").closest(".sheet")));
    await page.locator(".cover-picker").waitFor({state:"detached"});
    await page.evaluate(()=>{
      window.previousCapacitor=window.Capacitor;
      window.previousMikaPlugins=window.MikaPlugins;
      window.nativeDownloads={starts:0,stops:[],saves:[],discards:0};
      let finish,rejectDownload;
      window.Capacitor={isNativePlatform:()=>true,isPluginAvailable:key=>key==="MikaVideoTransfer",Plugins:{
        Media:{getAlbums:async()=>({albums:[{name:"MIKA",identifier:"native-album"}]}),
          saveVideo:async args=>nativeDownloads.saves.push(args)},
        MikaVideoTransfer:{addListener:async()=>({remove:async()=>{}}),
          download:({id,url})=>new Promise((resolve,reject)=>{
            nativeDownloads.starts++;nativeDownloads.url=url;nativeDownloads.id=id;
            rejectDownload=reject;finish=()=>resolve({uri:"file:///tmp/mika-test.mov"});
          }),
          stop:async({retain})=>{nativeDownloads.stops.push(retain);rejectDownload(new Error("Stopped"))},
          discard:async()=>{nativeDownloads.discards++}},
      }};
      window.MikaPlugins=window.Capacitor.Plugins;
      window.finishNative=()=>finish();
      window.nativeJob=LDL.download([{name:"native.mov",nativeVideo:async()=>"https://storage.test.invalid/signed",
        read:()=>{throw Error("Native transfer tried to read the Blob")}}]);
    });
    await page.waitForFunction(()=>nativeDownloads.starts===1);
    await downloadCard.getByRole("button",{name:"Pause"}).click();
    await downloadCard.getByRole("button",{name:"Resume"}).click();
    await page.waitForFunction(()=>nativeDownloads.starts===2);
    await page.evaluate(()=>finishNative());
    assert.equal(await page.evaluate(()=>nativeJob),true);
    assert.deepEqual(await page.evaluate(()=>nativeDownloads.saves),[{
      path:"file:///tmp/mika-test.mov",albumIdentifier:"native-album",fileName:"native",
    }]);
    assert.deepEqual(await page.evaluate(()=>nativeDownloads.stops),[true]);
    assert.equal(await page.evaluate(()=>nativeDownloads.discards),1);
    await page.evaluate(()=>{window.Capacitor=window.previousCapacitor;window.MikaPlugins=window.previousMikaPlugins;delete window.previousCapacitor;delete window.previousMikaPlugins});

    await page.evaluate(()=>{
      window.batchReads=[];
      window.JSZip=class {
        file(){}
        async generateAsync(){return new Blob(["archive"],{type:"application/zip"})}
      };
      window.getBlob=(photo,{signal})=>{
        batchReads.push(photo.id);
        if(photo.id==="batch-first")return Promise.resolve(new Blob(["first"]));
        return new Promise((resolve,reject)=>{
          signal.addEventListener("abort",()=>reject(signal.reason),{once:true});
          window.finishBatch=()=>resolve(new Blob(["second"]));
        });
      };
      dlPhotos([{id:"batch-first",name:"first.jpg"},{id:"batch-second",name:"second.jpg"}]);
    });
    await page.waitForFunction(()=>batchReads.length===2);
    await downloadCard.getByRole("button",{name:"Pause"}).click();
    await downloadCard.getByRole("button",{name:"Resume"}).click();
    await page.waitForFunction(()=>batchReads.length===3);
    assert.deepEqual(await page.evaluate(()=>batchReads),["batch-first","batch-second","batch-second"]);
    await page.evaluate(()=>finishBatch());
    await page.waitForFunction(()=>downloadSaves===2);
    await page.evaluate(() => {
      window.sb={auth:{getSession:async()=>({data:{session:{access_token:"test",user:{id:"test"}}}})}};
      window.LSB={docs:()=>[],orphans:()=>0,loaded:()=>true,reload:async()=>[]};
      window.MIKA_CONFIG={SUPABASE_URL:location.origin, SUPABASE_ANON_KEY:"test"};
    });
    const driveCalls=[];
    let releaseFolder,skipVideoOnce=true;
    const changesCursor="fixture-cursor";
    let sawChanges;
    const changesRequested=new Promise(resolve=>{sawChanges=resolve});
    const expectDriveChange=()=>Promise.race([changesRequested,new Promise((_,reject)=>setTimeout(()=>reject(new Error("Drive cursor was not reused")),5000))]);
    await page.route("**/functions/v1/drive", async route=>{
      const request=route.request().postDataJSON();
      driveCalls.push(request);
      if(request.action==="changes_start")return route.fulfill({json:{cursor:changesCursor}});
      if(request.action==="changes_list"){
       assert.equal(request.cursor,changesCursor);sawChanges();
       await new Promise(resolve=>{releaseFolder=resolve});
       return route.fulfill({json:{files:[],cursor:"next-cursor"}}).catch(()=>{});
      }
      const media=[{
        id:"imported-heic",name:"from-drive.heic",mime:"image/heic",size:heic.length,
        imageMediaMetadata:{cameraModel:"Drive fallback",time:"2026:08:17 12:34:56"},
      },{id:"linked-photo",name:"linked.heic",mime:"image/heic",size:heic.length},
      {id:"linked-video",name:"linked.webm",mime:"video/webm",size:video.length}];
      if(request.action==="list_media")return route.fulfill({json:{files:media.map(file=>({...file,mimeType:file.mime}))}});
      if(request.action==="import_info"){
        const skipVideo=skipVideoOnce&&request.ids.includes("linked-video");
        if(skipVideo)skipVideoOnce=false;
        return route.fulfill({json:{
          files:media.filter(file=>request.ids.includes(file.id)&&!(skipVideo&&file.id==="linked-video")),
          skipped:skipVideo?[{id:"linked-video",code:"drive_error"}]:[],
        }});
      }
      if(request.action==="import_download")return request.file_id==="linked-video"
        ?route.fulfill({body:video,contentType:"video/webm"})
        :route.fulfill({body:heic,contentType:"image/heic"});
      if(request.action==="import_thumb")return route.fulfill({status:404});
      if(request.action!=="list_gallery")return route.fulfill({json:{drives:[{id:"drive",email:"test@example.invalid",status:"connected"}]}});
      if(request.flat_folders)return route.fulfill({json:{files:[
        {id:"selected",name:"Selected folder",mimeType:"application/vnd.google-apps.folder"},
        {id:"other",name:"Other folder",mimeType:"application/vnd.google-apps.folder"},
      ]}});
      await new Promise(resolve=>{releaseFolder=resolve});
      await route.fulfill({json:{files:[{id:"backup",mimeType:"image/png",mikaBackup:true}]}}).catch(()=>{});
    });
    await page.addScriptTag({url:root+"/drive.js"});
    await page.evaluate(()=>{
      LDrive.uid="test";
      LDrive.st={drives:[{id:"drive",email:"test@example.invalid",status:"connected"}]};
      S.view="me";S.profileSection="drive";render();
    });
    await page.locator('[data-dr="syncFolders"]').click();
    await page.getByLabel("Selected folder").check();
    await page.locator("[data-sync-save]").click();
    assert.ok(!driveCalls.some(call=>call.parent_id==="selected"));
    await page.locator('[data-dr="syncNow"]').click();
    await page.locator(".lp-controls button", {hasText:"Pause"}).click();
    await page.locator(".lp-controls button", {hasText:"Resume"}).click();
    assert.ok(driveCalls.some(call=>call.parent_id==="selected"));
    releaseFolder?.();
    await page.waitForFunction(()=>document.querySelector(".lp-t")?.textContent==="0 Drive items synced");
    assert.ok(!driveCalls.some(call=>call.parent_id==="other"||call.action==="import_thumb"));
    await page.locator('[data-dr="syncNow"]').click();
    await page.waitForFunction(()=>document.querySelector(".lp-t")?.textContent==="Syncing selected Drive folders");
    await expectDriveChange();
    await page.locator(".lp-controls button", {hasText:"Cancel"}).click();
    releaseFolder?.();
    await page.waitForFunction(()=>document.querySelector(".lp-t")?.textContent==="Drive sync cancelled");
    await page.evaluate(async () => {
      const use = window.claude.use;
      window.claude.use = name => name==="assets" ? Promise.resolve({
        upload:async file=>({id:file._th?"imported-thumb":"imported-original",url:"",sizeBytes:file.size}),
      }) : use(name);
      S.prefs.cat="Nature";
      await LDrive.doImport("drive",["imported-heic"]);
    });
    const imported = await page.evaluate(() => trashWrites.find(write => write.row.source_drive_id==="imported-heic")?.row);
    assert.ok(imported);
    assert.equal(imported.cameraModel,"Camera 1");
    assert.equal(imported.date,savedMetadata.date);
    assert.equal(imported.lat,savedMetadata.lat);
    assert.equal(imported.lng,savedMetadata.lng);
    await page.evaluate(()=>{
      const rows=[
        {id:"album-photo",aid:"linked-photo",name:"Photo in album",fav:true,sp:"drive",source_drive_id:"linked-photo"},
        {id:"album-video",aid:"linked-video",name:"Video in album",fav:true,sp:"drive",source_drive_id:"linked-video"},
      ];
      window.promotedDriveRows=[];
      LSB.docs=()=>rows;
      LSB.promoteDrivePhoto=async(id,row,source)=>{
        promotedDriveRows.push({id,row,source});
        Object.assign(rows.find(item=>item.id===id),row,{sp:"supabase"});
      };
      S.albums=[{id:"drive-import-album",name:"Imported memories",ids:[]}];
      S.view="album";S.album=S.albums[0].id;render();
    });
    await page.locator("[data-up]").click();
    await page.getByRole("button",{name:"From Google Drive"}).click();
    await page.locator('[data-gd-id="linked-photo"]').click();
    await page.locator('[data-gd-id="linked-video"]').click();
    await page.getByRole("button",{name:"Import 2 selected files"}).click();
    await page.waitForFunction(()=>document.querySelector(".lp-t")?.textContent==="Imported 1, 1 not imported");
    assert.deepEqual(await page.evaluate(()=>S.albums[0].ids),["album-photo"]);
    await page.locator(".lp-controls").getByRole("button",{name:"Retry"}).click();
    await page.waitForFunction(()=>promotedDriveRows.length===2);
    assert.deepEqual(await page.evaluate(()=>promotedDriveRows.map(({id,row,source})=>[id,source,row.type,row.fav,row.name])),[
      ["album-photo","linked-photo","image/heic",true,"Photo in album"],
      ["album-video","linked-video","video/webm",true,"Video in album"],
    ]);
    await page.waitForFunction(()=>!LDrive.importing);
    assert.deepEqual(await page.evaluate(()=>S.albums[0].ids),["album-photo","album-video"]);
    await page.evaluate(()=>LDrive.doImport("drive",["linked-photo","linked-video"]));
    assert.equal(driveCalls.filter(call=>call.action==="import_download"&&call.file_id.startsWith("linked-")).length,2);
    await page.locator(".lp-controls").getByRole("button",{name:"View Videos"}).click();
    assert.equal(await page.evaluate(()=>S.sm.key),"videos");
    const scans=driveCalls.filter(call=>call.parent_id==="selected").length;
    assert.equal(scans,1);
    await page.evaluate(()=>localStorage.setItem("test-drive-reload","1"));
    await page.reload();
    await page.waitForFunction(()=>LDrive.uid==="test"&&LDrive.st?.drives?.length);
    await page.evaluate(()=>LDrive.tick());
    assert.equal(driveCalls.filter(call=>call.parent_id==="selected").length,scans);
    await page.evaluate(()=>{S.view="me";S.profileSection="drive";render()});
    assert.equal(await page.locator('[data-dr="syncFolders"]').textContent(),"1 selected");
    assert.equal(await page.locator('[data-dr="syncNow"]').count(),1);
    await page.evaluate(()=>{
      window.netOK=()=>true;
      window.lSuffix=()=>"";
      window.lAct=()=>null;
      assets.upload=async(file,_,signal)=>{
        const attempt={scope:JSON.stringify(["test","both","drive"]),key:"test/queued-original",tusUrl:"https://test.invalid/session",started:true,drive:{}};
        await file._mikaQueue.checkpoint(attempt);
        window.interruptedId=file._mikaPhotoId;
        return new Promise((_,reject)=>signal.addEventListener("abort",()=>reject(signal.reason),{once:true}));
      };
      upload([new File(["original"],"queued.jpg",{type:"image/jpeg",lastModified:42})],{mode:"both",conn:"drive",category:"Nature"});
    });
    await page.locator(".sheet #go").click();
    await page.waitForFunction(()=>window.interruptedId);
    const queuedId=await page.evaluate(()=>interruptedId);
    await page.reload();
    await page.waitForFunction(()=>S.ready&&UploadQueue.count()===1);
    assert.deepEqual(await page.evaluate(async()=>{
      await UploadQueue.init("other-account",rr);
      const other=UploadQueue.count();
      const project=MIKA_CONFIG.SUPABASE_URL;
      MIKA_CONFIG.SUPABASE_URL="https://other-project.invalid";
      await UploadQueue.init("test",rr);
      const otherProject=UploadQueue.count();
      MIKA_CONFIG.SUPABASE_URL=project;
      await UploadQueue.init("test",rr);
      return [other,otherProject,UploadQueue.count()];
    }),[0,0,1]);
    await page.evaluate(()=>{
      window.netOK=()=>true;
      window.lSuffix=()=>"";
      window.lAct=()=>null;
      window.fpOf=async()=>"";
      LSB.hasPhoto=async()=>false;
      window.completedWrites=[];
      db.doc=()=>({collection:()=>({doc:id=>({set:async row=>completedWrites.push({id,row})})})});
      assets.upload=async file=>{
        if(file._th)return {id:"thumb",url:""};
        window.resumed={id:file._mikaPhotoId,mode:file._mode,conn:file._conn,key:file._mikaQueue.job.attempt.key,url:file._mikaQueue.job.attempt.tusUrl,text:await file.text()};
        return {id:file._mikaQueue.job.attempt.key,url:"",sizeBytes:file.size};
      };
      UploadQueue.show();
    });
    await page.getByRole("button",{name:"queued.jpg · Resume"}).click();
    await page.locator(".sheet #go").click();
    await page.waitForFunction(()=>UploadQueue.count()===0&&window.completedWrites.length===1);
    assert.deepEqual(await page.evaluate(()=>resumed),{
      id:queuedId,mode:"both",conn:"drive",key:"test/queued-original",url:"https://test.invalid/session",text:"original"
    });
    assert.equal(await page.evaluate(()=>completedWrites[0].id),queuedId);
    await page.reload();
    await page.waitForFunction(()=>S.ready&&LDrive.uid==="test");
    assert.equal(await page.evaluate(()=>UploadQueue.count()),0);
    const gpsVideo = await readFile("tests/fixtures/video-gps.mov");
    const tileBytes = await readFile("www/icons/icon-192.png");
    const gpsRanges = [];
    await page.route("https://tile.openstreetmap.org/**", route=>route.fulfill({body:tileBytes,contentType:"image/png"}));
    await page.route("**/fixture-gps.mov", route=>{
      const range=route.request().headers().range;
      const match=/^bytes=(\d+)-(\d+)$/.exec(range||"");
      if(!match)return route.fulfill({status:200,body:gpsVideo,contentType:"video/quicktime"});
      const start=Number(match[1]),end=Number(match[2]);
      gpsRanges.push([start,end]);
      return route.fulfill({
        status:206,body:gpsVideo.subarray(start,end+1),contentType:"video/quicktime",
        headers:{"content-range":`bytes ${start}-${end}/${gpsVideo.length}`, "content-length":String(end-start+1)},
      });
    });
    await page.evaluate(({url,size})=>{
      window.videoWrite=null;
      db.doc=()=>({collection:()=>({doc:id=>({set:async data=>{window.videoWrite={id,data}}})})});
      const clip={id:"gps-video",name:"GPS clip",type:"video/quicktime",size,url,sp:"supabase",date:Date.now()};
      S.photos=[clip];
      LViewer(clip.id,[clip]);
    },{url:root+"/fixture-gps.mov",size:gpsVideo.length});
    await viewer.locator("[data-i]").click();
    await photoDetails.getByRole("button",{name:"Read video GPS"}).click();
    await photoDetails.getByRole("button",{name:"-6.20, 106.80 ›"}).waitFor();
    await page.waitForFunction(()=>window.videoWrite?.data.lat===-6.2);
    assert.deepEqual(gpsRanges,[[0,gpsVideo.length-1]]);
    await photoDetails.locator("[data-map]").click();
    await page.locator("#map .pin").waitFor();
    const gestures = await page.evaluate(async()=>{
      const map=document.querySelector("#map"),rect=map.getBoundingClientRect(),pin=map.querySelector(".pin");
      const cx=rect.left+rect.width/2,cy=rect.top+rect.height/2;
      const fire=(type,id,x)=>map.dispatchEvent(new PointerEvent(type,{
        bubbles:true,pointerType:"touch",pointerId:id,button:0,clientX:cx+x,clientY:cy,
      }));
      const nextFrame=()=>new Promise(requestAnimationFrame);
      fire("pointerdown",1,-50);fire("pointerdown",2,50);
      fire("pointermove",1,-56);fire("pointermove",2,56);
      await nextFrame();
      const first=S.mv.z,center=S.mv.lng,transform=map.querySelector(".map-tile-layer").style.transform;
      GEO[gk(-6.2,106.8)]="GPS Test Location";render();
      const retained=document.querySelector("#map")===map&&map.querySelector(".pin")===pin;
      fire("pointermove",1,-48);fire("pointermove",2,76);
      await nextFrame();
      const second=S.mv.z,translated=S.mv.lng;
      fire("pointerup",2,76);fire("pointermove",1,-30);
      const continuedPan=S.mv.lng,panZoom=S.mv.z;
      fire("pointerup",1,-30);
      await nextFrame();
      return {first,second,center,translated,retained,transform,continuedPan,panZoom};
    });
    assert.ok(gestures.first>15&&gestures.first<16);
    assert.ok(gestures.second>gestures.first&&gestures.second<16);
    assert.ok(Math.abs(gestures.center-106.8)<0.000001);
    assert.ok(gestures.translated<gestures.center);
    assert.ok(gestures.continuedPan<gestures.translated);
    assert.equal(gestures.panZoom,gestures.second);
    assert.ok(gestures.retained);
    assert.match(gestures.transform,/scale\(1\./);
    assert.equal(await page.locator("#map .pin").count(),1);
    assert.deepEqual(errors, []);
    console.log("Browser smoke passed for library startup, calendar, viewer, People, EXIF and video GPS, smooth map pinch, viewer metadata, proportional album picker, album layout and Back, Drive thumbnails, Trash recovery, upload and download controls, selected-folder sync, and upload resume after reload.");
  } finally {
    await browser?.close();
    server.close();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
