// 工作台编辑器。由 build.mjs 内联进 template.html 的工作台闭包，共用选段、时钟和历史记录。
let sketching = false;
const activeMotion = () => built.segments.find(s=>s.id===selected);
const distance2D = (a,b) => Math.hypot(a.x-b.x,a.y-b.y);
const pixel = p => ({ x: Math.round(p.x), y: Math.round(p.y) });
const pathModes = [
  ['line', '直线', 'M4 17L36 3'],
  ['arc', '弧线', 'M4 17Q10 -3 36 5'],
  ['s', 'S 形', 'M4 15C15 -18 25 38 36 5'],
  ['route', '自定义', 'M3 16Q9 -4 19 9T37 3'],
];

function modeOf(s) {
  if(s.sample.motion==='route') return 'route';
  if(s.path==='s') return 's';
  return s.arc===0 && s.sample.motion==='classic' ? 'line' : 'arc';
}
function changeType(m,type) {
  const s=activeMotion();
  const base={id:m.id,label:m.label,type,size:m.size};
  if(type==='figureEight') {
    Object.assign(base,{origin:m.origin??m.to??[640,360],span:220,start:s.startSec,duration:s.duration});
  } else {
    const from=m.from??m.origin, a=pt(from);
    Object.assign(base,{from,to:m.to??[a.x+200,a.y],arc:m.arc});
    if(type==='drag') Object.assign(base,{at:s.startSec,duration:s.duration,via:[],pin:[0,-80]});
    else Object.assign(base,{start:s.startSec,duration:s.durationEnd-s.startSec});
  }
  CFG.motions[CFG.motions.indexOf(m)]=base;
}

// 切换走法只改变路径参数。若旧工程省略时长，锁定原采样器实际使用的时长。
function setMode(m,s,mode,points=[]) {
  m.duration=s.duration;
  if(mode==='route' && points.length){
    m.motion='route'; m.via=points; delete m.path;
    return;
  }
  for(const key of ['via','timing','heading','turnSec','carry','fromTiltDeg','toTiltDeg','minScale']) delete m[key];
  m.motion=mode==='s' ? 'flight' : 'classic';
  m.arc=mode==='line' ? 0 : (m.arc || (mode==='s' ? 0.23 : 0.16));
  if(mode==='s'){ m.path='s'; delete m.maxTiltDeg; }
  else delete m.path;
}
function showPoints(){
  $('#optPts').checked=true;
  $('#optSeg').checked=true;
}

// 双击时插入离点击位置最近的一段。用面板加点时把最长一段分成两段。
function newVia(s,position){
  const pts=[s.fromP,...s.viaP,s.toP];
  let index=0, best=Infinity;
  for(let i=0;i<pts.length-1;i++){
    const a=pts[i], b=pts[i+1], dx=b.x-a.x, dy=b.y-a.y;
    const len2=dx*dx+dy*dy;
    let score=-len2;
    if(position){
      const u=Math.max(0,Math.min(1, ((position.x-a.x)*dx+(position.y-a.y)*dy)/(len2||1)));
      score=distance2D(position,{x:a.x+dx*u,y:a.y+dy*u});
    }
    if(score<best){ index=i; best=score; }
  }
  let p=position;
  if(!p){
    const a=pts[index], b=pts[index+1];
    p={x:(a.x+b.x)/2, y:(a.y+b.y)/2};
    if(!s.viaP.length && s.path!=='s'){
      const bend=(s.arc??0.16)/2;
      p.x-=(b.y-a.y)*bend; p.y+=(b.x-a.x)*bend;
    }
    if(distance2D(a,b)<2) p={x:a.x+60,y:a.y-40};
  }
  const via=[...(s.via??[])];
  via.splice(index,0,pixel(p));
  return via;
}

function insertVia(position){
  const s=activeMotion();
  if(s?.type!=='move') return;
  showPoints();
  edit(()=>setMode(selSeg(),s,'route',newVia(s,position)));
}
function replaceVia(m,s,i,point){
  m.via[i]=point;
  m.motion='route';
  m.duration=s.duration;
}
function renderViaTable(panel,m,s){
  const table=document.createElement('div');
  table.className='via-table';
  table.innerHTML='<div class="via-row"><span>点</span><span>X</span><span>Y</span><span>到达秒数</span></div>';
  s.viaP.forEach((point,i)=>{
    const row=document.createElement('div');
    row.className='via-row';
    row.innerHTML='<b>'+(i+1)+'</b>';
    for(const key of ['x','y','at']){
      const input=document.createElement('input');
      input.type='number'; input.step=key==='at'?'0.01':'1'; input.value=point[key]??'';
      input.setAttribute('aria-label','途经点 '+(i+1)+' '+(key==='at'?'到达秒数':key));
      if(key==='at'){ input.placeholder='自动'; input.title='从本段开始算起，留空自动分配'; }
      input.onchange=()=>edit(()=>{
        if(input.validity.badInput || (!input.value && key!=='at')) throw Error('请填写途经点坐标');
        const value=input.value==='' ? undefined : input.valueAsNumber;
        replaceVia(m,s,i,{...point,[key]:value});
      });
      row.appendChild(input);
    }
    const del=document.createElement('button');
    del.dataset.removeVia=i; del.textContent='×'; del.title='移除途经点 '+(i+1);
    del.setAttribute('aria-label',del.title);
    del.onclick=()=>edit(()=>{
      const via=m.via.filter((_,j)=>j!==i);
      setMode(m,s,via.length?'route':(m.arc===0?'line':'arc'),via);
    });
    row.appendChild(del); table.appendChild(row);
  });
  panel.appendChild(table);
}

function renderTrajectory(panel,m,s){
  const mode=modeOf(s);
  const section=document.createElement('div');
  section.className='route-title';
  section.innerHTML='<span>运动轨迹</span><small>'+fmt(s.startSec)+' – '+fmt(s.durationEnd)+' 秒</small>';
  panel.appendChild(section);
  const modes=document.createElement('div');
  modes.className='route-modes';
  for(const [key,name,path] of pathModes){
    const btn=document.createElement('button');
    btn.dataset.pathMode=key;
    btn.classList.toggle('on',mode===key);
    btn.setAttribute('aria-pressed',String(mode===key));
    btn.innerHTML='<svg viewBox="0 0 40 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="'+path+'"/>'+
      (key==='route'?'<circle cx="19" cy="9" r="2.6" fill="#54dec8" stroke="none"/>':'')+'</svg>'+name;
    btn.onclick=()=>{
      if(key===mode) return;
      if(key==='route') insertVia();
      else{
        showPoints();
        if(edit(()=>setMode(m,s,key)) && s.viaP.length) toast('已切换路径，撤销可恢复原途经点');
      }
    };
    modes.appendChild(btn);
  }
  panel.appendChild(modes);
  const actions=document.createElement('div');
  actions.className='route-actions';
  for(const [id,label,path,run] of [
    ['btnAddVia','途经点','M8 2V14M2 8H14',()=>insertVia()],
    ['btnSketch','手绘','M2 14L3 10L11 2L14 5L6 13Z M9 4L12 7',toggleSketch],
    ['btnPreviewMotion','预览本段','M4 2L14 8L4 14Z',previewMotion],
  ]){
    const btn=document.createElement('button'); btn.id=id;
    btn.innerHTML='<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="'+path+'"/></svg>'+label;
    btn.onclick=run;
    if(id==='btnAddVia') btn.title='在最长一段中间添加途经点';
    actions.appendChild(btn);
  }
  panel.appendChild(actions);
  const note=document.createElement('div'); note.className='route-note';
  note.textContent=s.viaP.length ? '到达时间从本段起点算起，留空自动分配。' : '双击画布添加途经点，或手绘新路径。起终点与时长保持不变。';
  panel.appendChild(note);
  if(s.viaP.length) renderViaTable(panel,m,s);
}

function updateTools(){
  overlay.classList.toggle('drawing',sketching);
  overlay.style.cursor=sketching?'crosshair':'default';
  const btn=$('#btnSketch');
  if(btn){
    btn.classList.toggle('on',sketching);
    btn.setAttribute('aria-pressed',String(sketching));
  }
  const s=activeMotion();
  $('#hint').textContent=sketching ? '按住画出新路线，松开后自动连接起终点 · Esc 取消' :
    s?.type==='drag'?'拖动编号点调整换向位置 · 拖动紫点调整抓取偏移' :
    s?.type==='figureEight'?'拖动中心点改变盘旋位置' :
    s?.viaP.length?'拖动编号点调整路径 · 双击加点 · Ctrl+Z 撤销' :
    '拖动橙点调整弧度 · 双击画布加点 · 蓝点为起终点';
}
function toggleSketch(){
  const enable=!sketching;
  stopEditing();
  sketching=enable;
  if(enable) showPoints();
  updateTools(); drawOverlay();
}
function previewMotion(){
  const wasPreview=previewEnd!==null;
  stopEditing();
  if(wasPreview) return;
  const s=activeMotion();
  previewEnd=Math.min(CFG.duration,s.durationEnd,s.endSec);
  if(previewEnd<=s.startSec){ pause(); toast('当前动作超出时间轴或与下一段重叠'); return; }
  seek(s.startSec);
  $('#btnPreviewMotion').classList.add('on');
  play();
}

// 橙色手柄对应二次贝塞尔的控制点。S 形使用第一处波峰的垂直偏移量。
function handlesOf(s){
  if(!s) return [];
  if(s.type==='figureEight') return [{key:'origin',label:'心',...s.originP}];
  const a=s.fromP,b=s.toP;
  const handles=[{key:'from',label:'起',...a},{key:'to',label:'终',...b}];
  for(const [i,p] of s.viaP.entries()) handles.push({key:'via',i,label:String(i+1),...p});
  if(s.type==='drag'){
    handles.push({key:'pin',label:'挂',x:a.x-s.pinP.x,y:a.y-s.pinP.y});
  } else if(!s.viaP.length && distance2D(a,b)>1){
    const dx=b.x-a.x,dy=b.y-a.y, wave=s.path==='s';
    const u=wave?0.226:0.5, factor=wave?-1.075:1;
    const bend=factor*(s.arc??0.16);
    handles.push({key:'arc',label:'弧',u,factor,x:a.x+dx*u-dy*bend,y:a.y+dy*u+dx*bend});
  }
  return handles;
}
function drawHandles(s){
  if(!s) return;
  const handles=handlesOf(s);
  const arc=handles.find(h=>h.key==='arc');
  octx.save();
  if(arc){
    octx.beginPath(); octx.moveTo(s.fromP.x,s.fromP.y); octx.lineTo(arc.x,arc.y);
    if(s.path!=='s') octx.lineTo(s.toP.x,s.toP.y);
    octx.strokeStyle='rgba(255,170,81,.68)'; octx.lineWidth=1.6; octx.setLineDash([5,5]);
    octx.stroke(); octx.setLineDash([]);
  }
  const radius=Math.max(11,11*CFG.width/Math.max(1,overlay.clientWidth));
  octx.textAlign='center'; octx.textBaseline='middle';
  for(const h of handles){
    octx.beginPath(); octx.arc(h.x,h.y,radius,0,Math.PI*2);
    octx.fillStyle=({arc:'#ffb054',via:'#54dec8',pin:'#ca99ff'})[h.key]||'#2676db';
    octx.fill(); octx.lineWidth=2; octx.strokeStyle='#eef6ff'; octx.stroke();
    octx.font='700 '+Math.round(radius*(h.label.length>1?0.91:1.04))+'px sans-serif';
    octx.fillStyle=['arc','via','pin'].includes(h.key)?'#0b2332':'#fff';
    octx.fillText(h.label,h.x,h.y+0.5);
  }
  octx.restore();
}
function drawSketch(d){
  octx.save(); octx.beginPath(); octx.lineWidth=3.5; octx.lineJoin='round';
  octx.strokeStyle='#54dec8';
  for(const p of d.stroke) octx.lineTo(p.x,p.y);
  octx.stroke(); octx.restore();
}
function toLogical(ev){
  const r=overlay.getBoundingClientRect();
  return {x:(ev.clientX-r.left)*CFG.width/r.width, y:(ev.clientY-r.top)*CFG.height/r.height};
}
function hitHandle(p){
  if(!$('#optPts').checked) return;
  let best=16*CFG.width/overlay.clientWidth, hit;
  for(const h of handlesOf(activeMotion())){
    const d=distance2D(h,p);
    if(d<=best){ best=d; hit=h; }
  }
  return hit;
}
function stopEditing(){
  pause();
  if(dragState){
    const id=dragState.id;
    dragState=null;
    if(overlay.hasPointerCapture(id)) overlay.releasePointerCapture(id);
    built=buildMotion(CFG);
    renderFrame();
  }
  if(sketching){ sketching=false; updateTools(); }
}
// 交接点由两段共用。只同步原先重合的端点，不改布局或未连接的镜头。
function setEndpoint(project,segment,key,value){
  const motion=id=>project.motions.find(m=>m.id===id);
  motion(segment.id)[key]=value;
  const old=segment[key+'P'];
  const index=built.segments.findIndex(s=>s.id===segment.id);
  for(const step of [-1,1]){
    if((step<0 && key==='to') || (step>0 && key==='from')) continue;
    for(let i=index+step;built.segments[i];i+=step){
      const neighbor=built.segments[i], m=motion(neighbor.id);
      const side=m.type==='figureEight'?'origin':step<0?'to':'from';
      if(distance2D(pt(m[side]),old)>0.01) break;
      m[side]=value;
      if(side!=='origin') break;
    }
  }
}
function moveHandle(draft,d,p){
  const m=draft.motions.find(m=>m.id===selected), s=d.seg, {key,i,u,factor}=d.handle;
  const a=s.fromP, b=s.toP;
  if(key==='arc'){
    const dx=b.x-a.x,dy=b.y-a.y;
    const normal=(-(p.x-a.x-u*dx)*dy+(p.y-a.y-u*dy)*dx)/(dx*dx+dy*dy);
    m.arc=Number(Math.max(-0.6,Math.min(0.6,normal/factor)).toFixed(3));
  } else if(key==='pin'){
    m.pin=[a.x-p.x,a.y-p.y];
  } else if(key==='via'){
    const old=s.viaP[i];
    if(s.type==='drag') m.via[i]=[p.x,p.y,old.hold];
    else replaceVia(m,s,i,{...old,...p});
  } else {
    setEndpoint(draft,s,key,[p.x,p.y]);
  }
}
overlay.addEventListener('pointerdown',ev=>{
  if(dragState || ev.button!==0 || !ev.isPrimary) return;
  const p=toLogical(ev), handle=hitHandle(p);
  if(!handle && !sketching) return;
  pause();
  dragState={id:ev.pointerId,seg:activeMotion(),handle,start:p,stroke:sketching?[pixel(p)]:null};
  overlay.setPointerCapture(ev.pointerId);
  overlay.style.cursor=sketching?'crosshair':'grabbing';
  ev.preventDefault();
});
overlay.addEventListener('pointermove',ev=>{
  const d=dragState,p=toLogical(ev);
  if(!d){ overlay.style.cursor=sketching?'crosshair':hitHandle(p)?'grab':'crosshair'; return; }
  if(ev.pointerId!==d.id) return;
  if(d.stroke){
    if(distance2D(d.stroke.at(-1),p)>2) d.stroke.push(pixel(p));
    drawOverlay(); return;
  }
  if(!d.draft && distance2D(d.start,p)<2) return;
  // 拖动只更新预览，松手才质检、保存和记录一次撤销。
  const draft=JSON.parse(snap());
  moveHandle(draft,d,pixel(p));
  try{
    built=buildMotion(draft);
    d.draft=draft; d.error=null;
    renderFrame();
  }catch(e){ d.error=e.message; }
});
overlay.addEventListener('pointerup',ev=>{
  const d=dragState;
  if(!d || d.id!==ev.pointerId) return;
  dragState=null;
  overlay.releasePointerCapture(d.id);
  overlay.style.cursor='crosshair';
  if(d.stroke){
    d.stroke.push(pixel(toLogical(ev)));
    sketching=false; updateTools();
    const s=d.seg;
    if(!d.stroke.some(p=>distance2D(p,d.start)>8)){
      drawOverlay(); toast('按住并移动鼠标即可绘制，原路径已保留'); return;
    }
    const points=sketchViaPoints(s.fromP,s.toP,d.stroke);
    if(!points.length && distance2D(s.fromP,s.toP)<1){
      drawOverlay(); toast('未识别到新路线，原路径已保留'); return;
    }
    if(edit(()=>setMode(selSeg(),s,points.length?'route':'line',points)))
      toast(points.length?'已生成 '+points.length+' 个途经点，可拖动微调':'已绘制直线');
  } else if(d.error){
    built=buildMotion(CFG); renderFrame(); toast(d.error);
  } else if(d.draft){
    edit(()=>{CFG=d.draft;});
  }
});
for(const event of ['pointercancel','lostpointercapture']) overlay.addEventListener(event,ev=>{
  if(dragState?.id===ev.pointerId) stopEditing();
});
overlay.addEventListener('dblclick',ev=>{
  if(sketching || activeMotion()?.type!=='move') return;
  const p=toLogical(ev);
  if(!hitHandle(p)) insertVia(p);
});
