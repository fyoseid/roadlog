// Swipe from the visible grab handle; native scrolling inside sheets remains intact.
export function sheetAction(start, delta) {
  if(Math.abs(delta)<35)return null;
  if(delta<0)return start==='collapsed'?'normal':'expanded';
  return start==='expanded'?'normal':'collapsed';
}
export function installSheetGestures(sheets,onChange=()=>{}) {
  for(const el of sheets){
    let start=null, lastSwipe=0;
    const state=()=>el.classList.contains('expanded')?'expanded':el.classList.contains('collapsed')?'collapsed':'normal';
    const change=next=>{el.classList.toggle('expanded',next==='expanded');el.classList.toggle('collapsed',next==='collapsed');el.scrollTop=0;onChange();};
    el.addEventListener('pointerdown',e=>{
      if(!e.target.closest('.grab'))return;
      start={y:e.clientY,id:e.pointerId,state:state()};
      e.target.setPointerCapture?.(e.pointerId);
    });
    el.addEventListener('pointerup',e=>{
      if(!start||e.pointerId!==start.id)return;
      const next=sheetAction(start.state,e.clientY-start.y);
      start=null;
      if(next){lastSwipe=Date.now();change(next);e.preventDefault();}
    });
    el.addEventListener('click',e=>{if(e.target.closest('.grab')&&Date.now()-lastSwipe>400){change(state()==='expanded'?'normal':'expanded');}});
    el.addEventListener('pointercancel',()=>{start=null;});
    el.addEventListener('keydown',e=>{
      if(!e.target.closest('.grab'))return;
      if(e.key==='ArrowUp'||e.key==='ArrowDown'||e.key==='Enter'||e.key===' '){
        e.preventDefault();change(e.key==='ArrowDown'?'collapsed':state()==='expanded'?'normal':'expanded');
      }
    });
  }
}
