// Keep the gallery's scroll height, while mounting media only near the viewport.
let virtualGallery;
function bindVirtualGallery(data){
 const grid=document.querySelector("#scr [data-virtual-grid]");
 if(virtualGallery?.grid!==grid){
  virtualGallery?.close();
  virtualGallery=grid?virtualizeGallery(grid):null;
 }
 virtualGallery?.update(data);
}

function virtualizeGallery(grid){
 const screen=grid.closest("#scr"),wide=matchMedia("(min-width:800px)");
 const mounted=new Map();
 let columns=[],data,frame=0,width=-1,count=0;
 const gap=8,overscan=440;

 function layout(){
  width=grid.clientWidth;
  count=wide.matches?3:2;
  const tileWidth=Math.max(1,(width-gap*(count-1))/count);
  columns=Array.from({length:count},()=>({end:0,tiles:[]}));
  for(const photo of data.list.slice(0,data.limit)){
   const ratio=Number(photo.w)/Number(photo.h);
   const aspect=Number.isFinite(ratio)&&ratio>0?Math.min(8,Math.max(1/8,ratio)):isVid(photo)?9/16:4/3;
   const height=tileWidth/aspect;
   let shortest=0;
   for(let col=1;col<count;col++)if(columns[col].end<columns[shortest].end)shortest=col;
   const column=columns[shortest],top=column.end;
   column.tiles.push({photo,top,height,left:shortest*(tileWidth+gap),width:tileWidth});
   column.end=top+height+gap;
  }
  grid.style.height=Math.max(0,...columns.map(column=>column.end-gap))+"px";
 }

 function draw(){
  frame=0;
  if(!grid.isConnected||!data)return;
  if(width!==grid.clientWidth||count!==(wide.matches?3:2))layout();
  const rootTop=grid.getBoundingClientRect().top,viewport=screen.getBoundingClientRect();
  const top=viewport.top-rootTop-overscan,bottom=viewport.bottom-rootTop+overscan;
  const visible=new Map();
  for(const {tiles} of columns){
   let left=0,right=tiles.length;
   while(left<right){
    const mid=(left+right)>>1;
    if(tiles[mid].top+tiles[mid].height<top)left=mid+1;
    else right=mid;
   }
   for(let index=left;index<tiles.length&&tiles[index].top<=bottom;index++){
    const tile=tiles[index];visible.set(tile.photo.id,tile);
   }
  }
  for(const [id,{node}] of mounted){
   if(!visible.has(id)){node.remove();mounted.delete(id)}
  }
  for(const [id,{photo,top,height,left,width}] of visible){
   let entry=mounted.get(id);
   if(!entry||entry.photo!==photo||entry.fav!==photo.fav){
    const node=$(libraryTile(photo));
    if(entry)entry.node.replaceWith(node);
    else grid.append(node);
    entry={photo,node,fav:photo.fav};mounted.set(id,entry);
   }
   const node=entry.node;
   node.classList.toggle("s",S.sel.has(id));
   node.style.top=top+"px";node.style.left=left+"px";
   node.style.width=width+"px";node.style.height=height+"px";
  }
 }
 function schedule(){if(!frame)frame=requestAnimationFrame(draw)}
 const observer=typeof ResizeObserver==="function"?new ResizeObserver(schedule):null;
 observer?.observe(screen);
 screen.addEventListener("scroll",schedule,{passive:true});
 addEventListener("resize",schedule);
 grid.onclick=event=>{
  const tile=event.target.closest(".mi[data-id]");
  if(tile)clickLibraryTile(tile);
 };
 return {
  grid,
  update(value){
   if(!value)return;
   data=value;
   layout();
   cancelAnimationFrame(frame);
   draw();
  },
  close(){
   cancelAnimationFrame(frame);
   observer?.disconnect();
   screen.removeEventListener("scroll",schedule);
   removeEventListener("resize",schedule);
  },
 };
}
