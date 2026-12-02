function mapPoints(){
 const points=S.photos.filter(hasLoc);
 if(S.mapFocus&&hasLoc(S.mapFocus)&&!points.some(p=>p.id===S.mapFocus.id))points.push(S.mapFocus);
 return points;
}
const mapPointKey=points=>JSON.stringify(points.map(p=>[p.id,p.lat,p.lng]));
function initMap(){
 const el=document.getElementById("map");
 if(!el)return;
 const points=mapPoints();
 const key=mapPointKey(points);
 if(el._pointKey===key){el._refreshMap?.();return}
 el._pointKey=key;
 if(!points.length){
  el.style.cursor="default";
  el.innerHTML='<div class=empty style="padding:44px 24px">No photos or videos with location yet.<br>Upload media that contains GPS data to see it here.</div>';
  return;
 }
 const tileSize=256,minZoom=2,maxZoom=18,maxLat=85.05112878;
 const clamp=(n,lo,hi)=>Math.max(lo,Math.min(hi,n));
 const wrap=(n,period)=>((n%period)+period)%period;
 const world=z=>tileSize*2**z;
 const project=(lat,lng,z)=>{
  const y=Math.sin(clamp(lat,-maxLat,maxLat)*Math.PI/180);
  return {x:(lng+180)/360*world(z),y:(.5-Math.log((1+y)/(1-y))/(4*Math.PI))*world(z)};
 };
 const identify=(x,y,z)=>({
  lng:wrap(x/world(z)*360,360)-180,
  lat:clamp(Math.atan(Math.sinh(Math.PI*(1-2*y/world(z))))*180/Math.PI,-maxLat,maxLat),
 });
 el.innerHTML='<div class=tiles></div><div class=pins></div><div class=mz><button data-mz=1 aria-label="Zoom in">+</button><button data-mz=-1 aria-label="Zoom out">−</button><button data-mfit aria-label="Show all">⌖</button></div><span class=attr>© OpenStreetMap</span>';
 const tiles=el.querySelector(".tiles"),pins=el.querySelector(".pins");
 const pointers=new Map(),pinNodes=new Map();
 let view=S.mv,visible,previous,clusters=[],clusterLevel,frame=0,animation=0,pinch,tap;
 el.classList.toggle("dk",isDark());

 function fit(){
  const positions=points.map(p=>project(p.lat,p.lng,0));
  let left=Infinity,right=-Infinity,top=Infinity,bottom=-Infinity;
  for(const {x,y} of positions){left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y)}
  const zoom=Math.floor(Math.log2(Math.min(
   Math.max(1,el.clientWidth-110)/(right-left),Math.max(1,el.clientHeight-110)/(bottom-top)
  )));
  view=S.mv={...identify((left+right)/2,(top+bottom)/2,0),z:clamp(zoom,minZoom,15)};
 }
 if(!view)fit();

 function tileLayer(z){
  const node=document.createElement("div");
  node.className="map-tile-layer";
  tiles.append(node);
  return {node,z,images:new Map(),x:NaN,y:NaN};
 }
 function drawTiles(layer,center,w,h,load){
  const scale=2**(view.z-layer.z);
  const left=center.x/scale-w/2/scale,top=center.y/scale-h/2/scale;
  const align=(origin,value)=>Number.isFinite(origin)&&Math.abs(origin-value)<8*tileSize?origin:Math.floor(value/tileSize)*tileSize;
  const x=load?align(layer.x,left):layer.x,y=load?align(layer.y,top):layer.y;
  layer.node.style.transform=`translate3d(${(x-left)*scale}px,${(y-top)*scale}px,0) scale(${scale})`;
  if(!load)return;
  const moved=x!==layer.x||y!==layer.y;
  layer.x=x;layer.y=y;
  const n=2**layer.z,required=new Set();
  let ready=true;
  for(let y=Math.max(0,Math.floor(top/tileSize));y<Math.min(n,Math.ceil((top+h/scale)/tileSize));y++){
   for(let x=Math.floor(left/tileSize);x<Math.ceil((left+w/scale)/tileSize);x++){
    const key=`${x}/${y}`;
    required.add(key);
    let image=layer.images.get(key);
    if(!image){
     image=new Image();
     image.alt="";image.draggable=false;
     image.style.left=x*tileSize-layer.x+"px";image.style.top=y*tileSize-layer.y+"px";
     image.onload=schedule;
     image.onerror=()=>{image.style.visibility="hidden"};
     image.src=`https://tile.openstreetmap.org/${layer.z}/${wrap(x,n)}/${y}.png`;
     layer.images.set(key,image);
     layer.node.append(image);
    }
    if(moved){image.style.left=x*tileSize-layer.x+"px";image.style.top=y*tileSize-layer.y+"px"}
    ready=ready&&image.complete&&image.naturalWidth>0;
   }
  }
  for(const [key,image] of layer.images){
   if(!required.has(key)){image.remove();layer.images.delete(key)}
  }
  if(ready&&previous){previous.node.remove();previous=null}
 }

 function openCluster(cluster){
  const {items}=cluster;
  if(items.length>1&&view.z<15){
   const pos=identify(cluster.x/items.length,cluster.y/items.length,clusterLevel);
   Object.assign(view,pos,{z:Math.min(17,view.z+2)});schedule();return;
  }
  if(items.length===1&&items[0]===S.mapFocus){
   window.LViewer?.(items[0].id,items,null,{readonly:true});return;
  }
  const ids=new Set(items.map(p=>p.id)),names=new Set(items.map(placeOf));
  S.sm={t:names.size===1?[...names][0]:pl(items.length,"item"),f:p=>ids.has(p.id),back:"map"};
  S.view="albsm";S.cat="All";render();
 }
 function drawPins(z,center,w,h){
  if(z!==clusterLevel){
   clusterLevel=z;
   const groups=new Map();
   for(const point of points){
    const {x,y}=project(point.lat,point.lng,z),key=`${Math.floor(x/60)}/${Math.floor(y/60)}`;
    if(!groups.has(key))groups.set(key,{items:[],x:0,y:0});
    const group=groups.get(key);group.items.push(point);group.x+=x;group.y+=y;
   }
   clusters=[...groups.values()];
   for(const pin of pinNodes.values())pin.remove();
   pinNodes.clear();
  }
  const scale=2**(view.z-z),period=world(view.z),shown=new Set();
  for(const cluster of clusters){
   const n=cluster.items.length;
   const x=wrap(cluster.x/n*scale-center.x+period/2,period)-period/2+w/2;
   const y=cluster.y/n*scale-center.y+h/2;
   if(x<-60||x>w+60||y<-60||y>h+60)continue;
   shown.add(cluster);
   let pin=pinNodes.get(cluster);
   if(!pin){
    const media=cluster.items.find(p=>!isVid(p))||cluster.items[0];
    pin=document.createElement("button");pin.type="button";pin.className="pin";
    pin.setAttribute("aria-label",n>1?pl(n,"item"):media.name||"Open item");
    if(!isVid(media))pin.style.backgroundImage=`url(${JSON.stringify(T(media))})`;
    else pin.textContent="▶";
    if(n>1){const count=document.createElement("b");count.textContent=n;pin.append(count)}
    pin.onclick=e=>{if(e.detail===0)openCluster(cluster)};
    pin.cluster=cluster;
    pins.append(pin);pinNodes.set(cluster,pin);
   }
   pin.style.transform=`translate3d(${x-26}px,${y-26}px,0)`;
  }
  for(const [cluster,pin] of pinNodes){
   if(!shown.has(cluster)){pin.remove();pinNodes.delete(cluster)}
  }
 }
 function draw(){
  if(!el.isConnected)return;
  const w=el.clientWidth,h=el.clientHeight,center=project(view.lat,view.lng,view.z);
  // Keep the last tile level and pin clusters stable while fingers are down.
  const z=pinch&&visible&&Math.abs(view.z-visible.z)<1.25?visible.z:Math.floor(view.z);
  if(visible?.z!==z){
   if(!previous)previous=visible;
   else visible?.node.remove();
   visible=tileLayer(z);
  }
  if(previous)drawTiles(previous,center,w,h,false);
  drawTiles(visible,center,w,h,true);
  drawPins(z,center,w,h);
 }
 function schedule(){
  if(!frame)frame=requestAnimationFrame(()=>{frame=0;draw()});
 }
 const fromEvent=e=>{const box=el.getBoundingClientRect();return{x:e.clientX-box.left,y:e.clientY-box.top}};
 function anchor(point){
  const center=project(view.lat,view.lng,view.z);
  return identify(center.x+point.x-el.clientWidth/2,center.y+point.y-el.clientHeight/2,view.z);
 }
 function zoomAt(z,point,location){
  view.z=clamp(z,minZoom,maxZoom);
  const p=project(location.lat,location.lng,view.z);
  Object.assign(view,identify(p.x-point.x+el.clientWidth/2,p.y-point.y+el.clientHeight/2,view.z));
  schedule();
 }
 function tweenZoom(delta,point){
  cancelAnimationFrame(animation);
  const start=view.z,target=clamp(start+delta,minZoom,maxZoom),location=anchor(point);
  if(matchMedia("(prefers-reduced-motion: reduce)").matches){zoomAt(target,point,location);return}
  const time=performance.now();
  const tick=now=>{
   if(!el.isConnected)return;
   const t=clamp((now-time)/180,0,1);
   zoomAt(start+(target-start)*(1-(1-t)**3),point,location);
   if(t<1)animation=requestAnimationFrame(tick);
  };
  animation=requestAnimationFrame(tick);
 }
 function pair(){
  const [a,b]=pointers.values();
  return {point:{x:(a.x+b.x)/2,y:(a.y+b.y)/2},distance:Math.hypot(b.x-a.x,b.y-a.y)};
 }
 el.onpointerdown=e=>{
  if(e.target.closest(".mz")||pointers.size>=2||e.button!==0)return;
  cancelAnimationFrame(animation);
  const point=fromEvent(e);
  pointers.set(e.pointerId,point);
  if(pointers.size===1)tap={point,pin:e.target.closest(".pin")};
  else{
   const {point,distance}=pair();
   pinch={distance:Math.max(1,distance),z:view.z,location:anchor(point)};
   tap=null;
  }
  try{el.setPointerCapture(e.pointerId)}catch(_){}
 };
 el.onpointermove=e=>{
  const old=pointers.get(e.pointerId);
  if(!old)return;
  const point=fromEvent(e);
  if(pinch){
   pointers.set(e.pointerId,point);
   const {point:midpoint,distance}=pair();
   zoomAt(pinch.z+Math.log2(Math.max(1,distance)/pinch.distance),midpoint,pinch.location);
   return;
  }
  if(tap&&Math.hypot(point.x-tap.point.x,point.y-tap.point.y)<6)return;
  tap=null;pointers.set(e.pointerId,point);
  const center=project(view.lat,view.lng,view.z);
  Object.assign(view,identify(center.x+old.x-point.x,center.y+old.y-point.y,view.z));
  schedule();
 };
 const release=e=>{
  if(!pointers.delete(e.pointerId))return;
  if(pinch){pinch=null;schedule()}
  if(pointers.size)return;
  const cluster=tap?.pin?.cluster;
  tap=null;
  if(e.type==="pointerup"&&cluster)openCluster(cluster);
 };
 el.onpointerup=el.onpointercancel=el.onlostpointercapture=release;
 el.addEventListener("wheel",e=>{
  e.preventDefault();
  if(pointers.size)return;
  cancelAnimationFrame(animation);
  const point=fromEvent(e),delta=e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?el.clientHeight:1);
  zoomAt(view.z-clamp(delta/240,-.5,.5),point,anchor(point));
 },{passive:false});
 el.ondblclick=e=>{if(!e.target.closest(".mz,.pin"))tweenZoom(1,fromEvent(e))};
 el.querySelectorAll("[data-mz]").forEach(button=>button.onclick=()=>tweenZoom(Number(button.dataset.mz),{x:el.clientWidth/2,y:el.clientHeight/2}));
 el.querySelector("[data-mfit]").onclick=()=>{cancelAnimationFrame(animation);fit();schedule()};
 if(window.ResizeObserver){
  const observer=new ResizeObserver(()=>{if(el.isConnected)schedule();else observer.disconnect()});
  observer.observe(el);
 }
 el._refreshMap=()=>{if(S.mv)view=S.mv;schedule()};
 draw();
}
