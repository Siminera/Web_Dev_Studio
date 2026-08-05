import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';

const CELL_PX=28,FLOOR_HEIGHT=2,STORAGE_KEY='mapforge_maps',MAX_HISTORY=60;
let VIEWPORT_COLS=32,VIEWPORT_ROWS=24;
const SHAPE_OPTIONS=[['slab','Slab'],['block','Block'],['sphere','Sphere'],['cone','Cone'],['cylinder','Cylinder'],['pyramid','Pyramid'],['tree','Tree'],['flower','Flower']];
const SHAPE_ICON={slab:'\u25AC',block:'\u25A6',sphere:'\u25CF',cone:'\u25B2',cylinder:'\u25AE',pyramid:'\u25B3',tree:'\uD83C\uDF32',flower:'\uD83C\uDF3C'};

function builtin(key,label,color,shape,height,opacity=1){
  return{key,label,color,shape,height,custom:false,
    parts:[{shape,color,size:height,opacity,collision:true,roughness:0.82,metalness:0.05,type:'terrain',ox:0,oy:0,oz:0,rx:0,ry:0,rz:0}]};}
function defaultRegistry(){
  return[builtin('grass','Grass','#4caf50','slab',0.15),builtin('sand','Sand','#e0c46a','slab',0.12),
    builtin('dirt','Dirt','#8d6e33','block',1),builtin('stone','Rock','#9aa1ab','block',2),
    builtin('brick','Brick','#b0503a','block',1),builtin('snow','Snow','#f4f6fa','block',3),
    builtin('tree','Tree','#2f7a33','tree',1),builtin('flower','Flower','#ffd93d','flower',1),
    builtin('water','Water','#38b6e8','slab',0.1,0.7)];}

function loadMaps(){try{return JSON.parse(localStorage.getItem(STORAGE_KEY))||[];}catch{return[];}}
function saveMaps(m){localStorage.setItem(STORAGE_KEY,JSON.stringify(m));}
function makeFloor(){return{name:'Floor 1',cells:new Map(),rotations:new Map(),props:new Map()};}
function cellsToObj(m){const o={};m.forEach((v,k)=>o[k]=v);return o;}
function objToCells(o){
  if(!o||typeof o!=='object')return new Map();
  const m=new Map();for(const k in o)m.set(k,o[k]);return m;
}
function createMapEntry(name,creator){
  const id=crypto.randomUUID(),vid=crypto.randomUUID();
  const reg={},ord=[];for(const b of defaultRegistry()){reg[b.key]=b;ord.push(b.key);}
  const cells={};
  for(let r=0;r<16;r++)for(let c=0;c<16;c++)cells[r+','+c]='grass';
  return{id,name,creator,createdAt:Date.now(),
    versions:[{id:vid,parentId:null,creator,name:'v1',createdAt:Date.now(),
      data:{floors:[{name:'Floor 1',cells,rotations:{}}],registry:reg,order:ord,characters:[],characterInstances:[]}}],
    currentVersionId:vid};}

let maps=loadMaps(),currentMapEntry=null,currentVersion=null;
let registry={},order=[];
let floors=[],currentFloor=0;
let selected='stone',tool='paint',customCounter=1,isDirty=false;
let history=[],historyIdx=-1;
let needsCameraFrame=true;
let panX=-Math.floor(VIEWPORT_COLS/2),panY=-Math.floor(VIEWPORT_ROWS/2);
let isPanning=false,panStartX=0,panStartY=0,panStartPX=0,panStartPY=0;
let characters=[],characterInstances=[],isPlaying=false;
let charMixers=new Map();
let activeCharInstance=null;
let charCurrentState='idle';
let playerMoveDir=new THREE.Vector3();
function mat(color,opacity,roughness,metalness){const op=opacity!=null?opacity:1;const r=roughness!=null?roughness:0.82;const m=metalness!=null?metalness:0.05;const k=color+'_op'+op.toFixed(2)+'_r'+r.toFixed(2)+'_m'+m.toFixed(2);
  if(!materials.has(k))materials.set(k,new THREE.MeshStandardMaterial({color,roughness:r,metalness:m,transparent:op<1,opacity:op}));return materials.get(k);}
function makeMesh(geom,color,opacity,x,y,z,cast=true,roughness,metalness){
  const m=new THREE.Mesh(geom,mat(color,opacity,roughness,metalness));m.position.set(x,y,z);if(cast)m.castShadow=true;m.receiveShadow=true;return m;}
const GEO_CACHE=new Map();
function box(w,h,d){const k='b'+w+'_'+h+'_'+d;if(!GEO_CACHE.has(k))GEO_CACHE.set(k,new THREE.BoxGeometry(w,h,d));return GEO_CACHE.get(k);}
function cyl(rt,rb,h,s){const k='c'+rt+'_'+rb+'_'+h+'_'+s;if(!GEO_CACHE.has(k))GEO_CACHE.set(k,new THREE.CylinderGeometry(rt,rb,h,s));return GEO_CACHE.get(k);}
function sph(r){const k='s'+r;if(!GEO_CACHE.has(k))GEO_CACHE.set(k,new THREE.SphereGeometry(r,14,12));return GEO_CACHE.get(k);}
const H=1.0;
function partMesh(p,x,y,z){
  const sz=Math.max(p.size||0.5,0.2)*0.55,color=p.color,op=p.opacity!=null?p.opacity:1;
  const r=p.roughness!=null?p.roughness:0.82,m=p.metalness!=null?p.metalness:0.05;
  if(p.shape==='custom'&&p.vertices){
    const geo=new THREE.BufferGeometry();
    geo.setAttribute('position',new THREE.Float32BufferAttribute(p.vertices,3));
    if(p.normals)geo.setAttribute('normal',new THREE.Float32BufferAttribute(p.normals,3));else geo.computeVertexNormals();
    if(p.uvs)geo.setAttribute('uv',new THREE.Float32BufferAttribute(p.uvs,2));
    const material=p.texImage?new THREE.MeshStandardMaterial({map:p.texImage,roughness:r,metalness:m,transparent:op<1,opacity:op}):mat(color,op,r,m);
    const mesh=new THREE.Mesh(geo,material);mesh.position.set(x,y,z);mesh.castShadow=true;mesh.receiveShadow=true;
    mesh.scale.setScalar(p.size||1);
    return[mesh];
  }
  if(p.shape==='character'&&p.vertices){
    const geo=new THREE.BufferGeometry();
    geo.setAttribute('position',new THREE.Float32BufferAttribute(p.vertices,3));
    if(p.normals)geo.setAttribute('normal',new THREE.Float32BufferAttribute(p.normals,3));else geo.computeVertexNormals();
    if(p.uvs)geo.setAttribute('uv',new THREE.Float32BufferAttribute(p.uvs,2));
    const material=p.texImage?new THREE.MeshStandardMaterial({map:p.texImage,roughness:r,metalness:m,transparent:op<1,opacity:op}):mat(color,op,r,m);
    const mesh=new THREE.Mesh(geo,material);mesh.position.set(x,y,z);mesh.castShadow=true;mesh.receiveShadow=true;mesh.userData.isCharacter=true;
    mesh.scale.setScalar(p.size||1);
    return[mesh];
  }
  switch(p.shape){
    case'slab':return[makeMesh(box(H,p.size||0.15,H),color,op,x,y+(p.size||0.15)/2,z,true,r,m)];
    case'block':return[makeMesh(box(H,Math.max(p.size||0.5,0.3),H),color,op,x,y+Math.max(p.size||0.5,0.3)/2,z,true,r,m)];
    case'sphere':return[makeMesh(sph(sz),color,op,x,y+sz,z,true,r,m)];
    case'cone':{const h=Math.max(p.size||0.5,0.4);return[makeMesh(cyl(0.02,sz,h,24),color,op,x,y+h/2,z,true,r,m)];}
    case'cylinder':{const h=Math.max(p.size||0.5,0.4);return[makeMesh(cyl(sz,sz,h,20),color,op,x,y+h/2,z,true,r,m)];}
    case'pyramid':{const h=Math.max(p.size||0.5,0.4);return[makeMesh(cyl(0.02,sz,h,4),color,op,x,y+h/2,z,true,r,m)];}
    case'tree':{const h=Math.max(p.size||0.5,0.4);return[makeMesh(box(0.35,h*0.7,0.35),'#6b4c2a',1,x,y+h*0.35,z,true,r,m),makeMesh(box(H,h*0.8,H),color,op,x,y+h*0.7+h*0.4,z,true,r,m)];}
    case'flower':{const h=Math.max(p.size||0.5,0.4);return[makeMesh(cyl(0.03,0.03,h*0.8,6),'#2f7a33',1,x,y+h*0.4,z,true,r,m),makeMesh(sph(sz*0.5),color,op,x,y+h*0.8+sz*0.5,z,true,r,m)];}
    default:return[makeMesh(box(H,0.15,H),color,op,x,y+0.07,z,true,r,m)];}
}
function meshesFor(t,x,z,floorY){
  const out=[],parts=t.parts&&t.parts.length?t.parts:[];
  if(!parts.length)parts.push({shape:t.shape,color:t.color,size:t.height,opacity:t.opacity!=null?t.opacity:1,collision:true,roughness:0.82,metalness:0.05,type:'terrain',ox:0,oy:0,oz:0,rx:0,ry:0,rz:0});
  for(const p of parts){
    if(p.type==='prop')continue;
    if(p.shape==='character'&&p.vertices){
      const geo=new THREE.BufferGeometry();
      geo.setAttribute('position',new THREE.Float32BufferAttribute(p.vertices,3));
      if(p.normals)geo.setAttribute('normal',new THREE.Float32BufferAttribute(p.normals,3));else geo.computeVertexNormals();
      if(p.uvs)geo.setAttribute('uv',new THREE.Float32BufferAttribute(p.uvs,2));
      const op=p.opacity!=null?p.opacity:1;
      const r=p.roughness!=null?p.roughness:0.82,mt=p.metalness!=null?p.metalness:0.05;
      const material=p.texImage?new THREE.MeshStandardMaterial({map:p.texImage,roughness:r,metalness:mt,transparent:op<1,opacity:op}):mat(p.color,op,r,mt);
      const mesh=new THREE.Mesh(geo,material);
      mesh.position.set(x+(p.ox||0),(p.oy||0)+floorY,z+(p.oz||0));
      mesh.scale.setScalar(p.size||1);
      if(p.rx||p.ry||p.rz)mesh.rotation.set(p.rx||0,p.ry||0,p.rz||0);
      mesh.castShadow=true;mesh.receiveShadow=true;
      mesh.userData.isCharacter=true;
      if(p.animations&&p.animations.length){
        const clips=p.animations.map(clip=>parseClipFromJSON(clip));
        const mixer=new THREE.AnimationMixer(mesh);
        for(const clip of clips){const a=mixer.clipAction(clip);if(isPlaying)a.play();}
        mixers.push(mixer);
      }
      out.push(mesh);
      continue;
    }
    for(const m of partMesh(p,x+(p.ox||0),(p.oy||0)+floorY,z+(p.oz||0))){
      if(p.rx||p.ry||p.rz)m.rotation.set(p.rx||0,p.ry||0,p.rz||0);out.push(m);
    }
  }
  return out;
}
function render3D(){
  while(meshGroup.children.length)meshGroup.children.pop();
  for(const m of mixers){m.stopAllAction();m._root=false;}
  mixers.length=0;
  let minX=Infinity,maxX=-Infinity,minZ=Infinity,maxZ=-Infinity;
  for(let fi=0;fi<floors.length;fi++){
    const floorY=fi*FLOOR_HEIGHT,cells=floors[fi].cells,rots=floors[fi].rotations,cellProps=floors[fi].props;
    cells.forEach((terrainKey,k)=>{
      const[rs,cs]=k.split(',');const r=parseInt(rs),c=parseInt(cs);
      const t=registry[terrainKey];if(!t)return;
      const cellRot=rots.get(k)||0;
      for(const m of meshesFor(t,c,r,floorY)){
        if(cellRot)m.rotation.y+=cellRot;
        meshGroup.add(m);
      }
      if(c<minX)minX=c;if(c>maxX)maxX=c;if(r<minZ)minZ=r;if(r>maxZ)maxZ=r;
    });
    if(cellProps)cellProps.forEach((propParts,k)=>{
      const[rs,cs]=k.split(',');const r=parseInt(rs),c=parseInt(cs);
      const terrainKey=cells.get(k);
      const t=terrainKey?registry[terrainKey]:null;
      const terrainH=t?terrainTop(t):0;
      const cellRot=rots.get(k)||0;
      for(const pp of propParts){
        for(const m of partMesh(pp,c+(pp.ox||0),floorY+terrainH+(pp.oy||0),r+(pp.oz||0))){
          if(cellRot||pp.rx||pp.ry||pp.rz)m.rotation.y+=(cellRot||0)+(pp.ry||0);
          meshGroup.add(m);
        }
        if(pp.shape==='character'&&pp.vertices){
          const geo=new THREE.BufferGeometry();
          geo.setAttribute('position',new THREE.Float32BufferAttribute(pp.vertices,3));
          if(pp.normals)geo.setAttribute('normal',new THREE.Float32BufferAttribute(pp.normals,3));else geo.computeVertexNormals();
          if(pp.uvs)geo.setAttribute('uv',new THREE.Float32BufferAttribute(pp.uvs,2));
          const op=pp.opacity!=null?pp.opacity:1;
          const rr=pp.roughness!=null?pp.roughness:0.82,mm=pp.metalness!=null?pp.metalness:0.05;
          const material=pp.texImage?new THREE.MeshStandardMaterial({map:pp.texImage,roughness:rr,metalness:mm,transparent:op<1,opacity:op}):mat(pp.color,op,rr,mm);
          const mesh=new THREE.Mesh(geo,material);
          mesh.position.set(c+(pp.ox||0),floorY+terrainH+(pp.oy||0),r+(pp.oz||0));
          if(pp.rx||pp.ry||pp.rz)mesh.rotation.set(pp.rx||0,pp.ry||0,pp.rz||0);
          mesh.castShadow=true;mesh.receiveShadow=true;
          if(pp.animations&&pp.animations.length){
            const clips=pp.animations.map(clip=>parseClipFromJSON(clip));
            const mixer=new THREE.AnimationMixer(mesh);
            for(const clip of clips){const a=mixer.clipAction(clip);if(isPlaying)a.play();}
            mixers.push(mixer);
          }
          meshGroup.add(mesh);
        }
      }
      if(c<minX)minX=c;if(c>maxX)maxX=c;if(r<minZ)minZ=r;if(r>maxZ)maxZ=r;
    });
  }
  if(!scene.getObjectByName('ground')){
    const g=new THREE.Mesh(new THREE.BoxGeometry(200,1,200),new THREE.MeshStandardMaterial({color:'#0a0f16'}));
    g.name='ground';g.position.y=-0.5;g.receiveShadow=true;scene.add(g);
   }
  for(const inst of characterInstances){
    if(inst.x<minX)minX=inst.x;if(inst.x>maxX)maxX=inst.x;
    if(inst.z<minZ)minZ=inst.z;if(inst.z>maxZ)maxZ=inst.z;
  }
  if(needsCameraFrame){
    if(minX<Infinity){
      const cx=(minX+maxX)/2,cz=(minZ+maxZ)/2;
      const span=Math.max(maxX-minX,maxZ-minZ,10);
      camera.position.set(cx+span*1.1,span*1.0,cz+span*1.1);
      controls.target.set(cx,floors.length*FLOOR_HEIGHT*0.3,cz);controls.update();
    }else{
      camera.position.set(16,16,16);
      controls.target.set(0,0,0);controls.update();
    }
    needsCameraFrame=false;
  }
  renderCharacters();
}

const homescreenEl=document.getElementById('homescreen');
const editorEl=document.getElementById('editor');
const mapListEl=document.getElementById('map-list');
const mapListEmptyEl=document.getElementById('map-list-empty');
const paletteEl=document.getElementById('palette');
const gridWrap=document.getElementById('grid-wrap');
const gridEl=document.getElementById('grid');
const hintEl=document.getElementById('coord-hint');
const canvas=document.getElementById('view');
const renderer=new THREE.WebGLRenderer({canvas,antialias:true});
renderer.setPixelRatio(Math.min(window.devicePixelRatio,2));renderer.shadowMap.enabled=true;
const scene=new THREE.Scene();scene.background=new THREE.Color('#0e1620');scene.fog=new THREE.Fog('#0e1620',40,80);
const camera=new THREE.PerspectiveCamera(50,1,0.1,200);
const controls=new OrbitControls(camera,canvas);controls.enableDamping=true;controls.update();
scene.add(new THREE.AmbientLight(0xffffff,0.7));
const dl=new THREE.DirectionalLight(0xffffff,1.3);dl.position.set(5,10,5);dl.castShadow=true;
dl.shadow.camera.left=-20;dl.shadow.camera.right=20;dl.shadow.camera.top=20;dl.shadow.camera.bottom=-20;scene.add(dl);
const mixers=[];
const clock=new THREE.Clock();
const materials=new Map();
const meshGroup=new THREE.Group();scene.add(meshGroup);

function showHomescreen(){homescreenEl.hidden=false;editorEl.hidden=true;sessionStorage.removeItem('mapforge_current');renderMapList();}
function showEditor(entry,vid){
  currentMapEntry=entry;currentVersion=entry.versions.find(v=>v.id===vid)||entry.versions[0];
  entry.currentVersionId=currentVersion.id;sessionStorage.setItem('mapforge_current',entry.id);
  registry={};order=[];const d=currentVersion.data;
  for(const k of d.order){registry[k]=d.registry[k];order.push(k);}
  floors=d.floors.map(f=>{
    let cells;
    if(f.cells instanceof Map)cells=f.cells;
    else if(f.cells&&typeof f.cells==='object'&&!Array.isArray(f.cells))cells=objToCells(f.cells);
    else if(f.grid){
      cells=new Map();
      for(let r=0;r<f.grid.length;r++)for(let c=0;c<f.grid[r].length;c++){
        if(f.grid[r][c]!=='grass')cells.set(r+','+c,f.grid[r][c]);
      }
    }else cells=new Map();
    let rotations;
    if(f.rotations instanceof Map)rotations=f.rotations;
    else if(f.rotations&&typeof f.rotations==='object')rotations=objToCells(f.rotations);
    else rotations=new Map();
    let props;
    if(f.props instanceof Map)props=f.props;
    else if(f.props&&typeof f.props==='object'&&!Array.isArray(f.props)){
      props=new Map();for(const[k,v] of Object.entries(f.props))props.set(k,v);
    }else props=new Map();
    return{name:f.name,cells,rotations,props};
  });
  characters=(d.characters||[]).map(c=>JSON.parse(JSON.stringify(c)));
  characterInstances=d.characterInstances||[];
  if(!floors.length)floors=[makeFloor()];
  currentFloor=0;selected=order[0]||'grass';customCounter=1;
  for(const k of order){if(k.startsWith('custom')){const n=parseInt(k.slice(6));if(n>=customCounter)customCounter=n+1;}}
  document.getElementById('editor-map-name').textContent=entry.name;
  homescreenEl.hidden=true;editorEl.hidden=false;
  history=[];historyIdx=-1;panX=-Math.floor(VIEWPORT_COLS/2);panY=-Math.floor(VIEWPORT_ROWS/2);snapshot();
  buildPalette();buildGrid();fitViewport();center2D();needsCameraFrame=true;render3D();updateFloorPicker();
  activeCharInstance=null;charCurrentState='idle';
}
function renderMapList(){
  mapListEl.innerHTML='';mapListEmptyEl.hidden=maps.length>0;
  for(const m of maps){
    const card=document.createElement('div');card.className='map-card';
    const hdr=document.createElement('div');hdr.className='map-card-header';
    const nm=document.createElement('div');nm.className='map-card-name';nm.textContent=m.name;
    const vr=document.createElement('div');vr.className='map-card-version';vr.textContent=m.versions[0].name||m.versions[0].id.slice(0,8);
    hdr.append(nm,vr);
    const meta=document.createElement('div');meta.className='map-card-meta';
    meta.textContent=m.creator+' \u00b7 '+new Date(m.createdAt).toLocaleDateString();
    const actions=document.createElement('div');actions.className='map-card-actions';
    const open=document.createElement('button');open.className='btn-open';open.textContent='Open';
    open.addEventListener('click',()=>showEditor(m,m.currentVersionId||m.versions[0].id));
    const df=document.createElement('button');df.textContent='Delete';df.className='btn-delete';
    df.addEventListener('click',()=>{if(confirm('Delete map '+m.name+'?')){maps=maps.filter(x=>x.id!==m.id);saveMaps(maps);renderMapList();}});
    actions.append(open,df);
    card.append(hdr,meta,actions);
    mapListEl.appendChild(card);
  }
}
document.getElementById('btn-create-map').addEventListener('click',()=>{
  const nm=document.getElementById('new-map-name').value.trim();const cr=document.getElementById('new-map-creator').value.trim();
  if(!nm||!cr)return alert('Name and creator required.');
  const entry=createMapEntry(nm,cr);maps.push(entry);saveMaps(maps);showEditor(entry,entry.currentVersionId);
});
document.getElementById('btn-back-home').addEventListener('click',()=>{
  if(isDirty&&!confirm('Discard changes?'))return;
  showHomescreen();
});

function curCells(){return floors[currentFloor].cells;}
function curRots(){return floors[currentFloor].rotations;}
function curProps(){return floors[currentFloor].props;}
function cellKey(r,c){return r+','+c;}
function getCell(r,c){return curCells().get(cellKey(r,c))||null;}
function setCell(r,c,v){
  curCells().set(cellKey(r,c),v);
  const t=registry[v];
  if(t&&t.parts){
    const propParts=t.parts.filter(p=>p.type==='prop');
    if(propParts.length){
      const key=cellKey(r,c);
      const existing=curProps().get(key)||[];
      const newProps=existing.concat(propParts.map(p=>JSON.parse(JSON.stringify(p))));
      curProps().set(key,newProps);
    }
  }
  isDirty=true;
}
function getRot(r,c){return curRots().get(cellKey(r,c))||0;}
function setRot(r,c,v){curRots().set(cellKey(r,c),v);isDirty=true;}

function snapshot(){
  const s=JSON.stringify({floors,currentFloor},(_,v)=>{
    if(v instanceof Map)return{_type:'Map',entries:Object.fromEntries(v)};
    return v;
  });
  history=history.slice(0,historyIdx+1);history.push(s);
  if(history.length>MAX_HISTORY)history.shift();historyIdx=history.length-1;
  updateUndoRedoButtons();
}
function undo(){if(historyIdx<=0)return;historyIdx--;restoreState(JSON.parse(history[historyIdx]));updateUndoRedoButtons();}
function redo(){if(historyIdx>=history.length-1)return;historyIdx++;restoreState(JSON.parse(history[historyIdx]));updateUndoRedoButtons();}
function restoreState(s){
  floors=s.floors.map(f=>{
    const cells=f.cells&&f.cells.entries?new Map(Object.entries(f.cells.entries)):new Map();
    const rotations=f.rotations&&f.rotations.entries?new Map(Object.entries(f.rotations.entries)):new Map();
    return{name:f.name,cells,rotations};
  });
  currentFloor=s.currentFloor;
  buildPalette();renderGrid();render3D();updateFloorPicker();
}
function updateUndoRedoButtons(){
  document.getElementById('btn-undo').disabled=historyIdx<=0;
  document.getElementById('btn-redo').disabled=historyIdx>=history.length-1;
}

function buildPalette(){
  paletteEl.innerHTML='';
  for(const key of order){
    const t=registry[key];
    const sw=document.createElement('div');sw.className='swatch'+(key===selected?' active':'');
    sw.style.background=t.color;sw.title=t.label;sw.dataset.key=key;
    sw.textContent=SHAPE_ICON[t.shape]||'';
    if(t.custom&&t.parts.some(p=>p.shape==='character'||p.shape==='custom'))sw.textContent='\uD83D\uDC4D';
    sw.addEventListener('click',()=>{selected=key;document.querySelectorAll('.swatch').forEach(s=>s.classList.toggle('active',s.dataset.key===key));});
    paletteEl.appendChild(sw);
  }
}
function buildGrid(){
  gridEl.innerHTML='';gridEl.style.gridTemplateColumns='repeat('+VIEWPORT_COLS+','+CELL_PX+'px)';
  gridEl.style.gridTemplateRows='repeat('+VIEWPORT_ROWS+','+CELL_PX+'px)';
  for(let r=0;r<VIEWPORT_ROWS;r++)for(let c=0;c<VIEWPORT_COLS;c++){
    const cell=document.createElement('div');cell.className='cell';cell.dataset.r=r;cell.dataset.c=c;
    cell.addEventListener('mouseenter',e=>{
      const gr=panY+r,gc=panX+c;const ct=getCell(gr,gc);hintEl.textContent=String.fromCharCode(65+((gc%26+26)%26))+gr+': '+(ct?registry[ct].label:'empty');
      if(e.buttons===1&&tool!=='')paintAt(r,c);
    });
    cell.addEventListener('mousedown',e=>{if(e.button===0){e.preventDefault();paintAt(r,c);}});
    gridEl.appendChild(cell);
  }
}
function fitViewport(){
  const rect=gridWrap.getBoundingClientRect();
  if(!rect.width||!rect.height)return;
  const cols=Math.max(4,Math.floor(rect.width/CELL_PX));
  const rows=Math.max(4,Math.floor(rect.height/CELL_PX));
  if(cols===VIEWPORT_COLS&&rows===VIEWPORT_ROWS&&gridEl.children.length)return;
  const cx=panX+VIEWPORT_COLS/2,cy=panY+VIEWPORT_ROWS/2;
  VIEWPORT_COLS=cols;VIEWPORT_ROWS=rows;
  panX=Math.round(cx-cols/2);panY=Math.round(cy-rows/2);
  buildGrid();renderGrid();
}
new ResizeObserver(fitViewport).observe(gridWrap);

function paintAt(vr,vc){
  if(charToPlace||isPlaying)return;
  const r=panY+vr,c=panX+vc;
  const cells=curCells();
  if(tool==='fill'){floodFill(r,c,getCell(r,c),selected);}
  else if(tool==='eraser'){cells.delete(cellKey(r,c));curRots().delete(cellKey(r,c));curProps().delete(cellKey(r,c));isDirty=true;snapshot();renderGrid();render3D();}
  else if(tool==='rotate-cell'){
    if(getCell(r,c)){const cur=getRot(r,c);setRot(r,c,cur+Math.PI/2);}
    snapshot();renderGrid();render3D();
  }
  else{setCell(r,c,selected);snapshot();renderGrid();render3D();}
}
function floodFill(sr,sc,target,replace){
  if(target===replace)return;const stack=[[sr,sc]];
  while(stack.length){const[r,c]=stack.pop();const k=cellKey(r,c);
    if(getCell(r,c)!==target)continue;setCell(r,c,replace);stack.push([r+1,c],[r-1,c],[r,c+1],[r,c-1]);}
  snapshot();renderGrid();render3D();
}
function renderGrid(){
  const cells=gridEl.children;let idx=0;
  for(let vr=0;vr<VIEWPORT_ROWS;vr++)for(let vc=0;vc<VIEWPORT_COLS;vc++){
    const r=panY+vr,c=panX+vc;const t=getCell(r,c);
    if(idx<cells.length){cells[idx].style.background=t?registry[t].color:'#141a24';}
    idx++;
  }
}
gridWrap.addEventListener('mousedown',e=>{
  if(e.button===1||e.button===2){e.preventDefault();isPanning=true;panStartX=e.clientX;panStartY=e.clientY;panStartPX=panX;panStartPY=panY;}
});
gridWrap.addEventListener('contextmenu',e=>e.preventDefault());
document.addEventListener('mousemove',e=>{
  if(!isPanning)return;
  const dx=e.clientX-panStartX,dy=e.clientY-panStartY;
  panX=panStartPX-Math.round(dx/CELL_PX);panY=panStartPY-Math.round(dy/CELL_PX);renderGrid();
});
document.addEventListener('mouseup',()=>{isPanning=false;});
gridWrap.addEventListener('wheel',e=>{
  e.preventDefault();panX+=Math.round(e.deltaX/CELL_PX);panY+=Math.round(e.deltaY/CELL_PX);renderGrid();
},{passive:false});

function center2D(){
  let minR=Infinity,maxR=-Infinity,minC=Infinity,maxC=-Infinity;
  const cells=curCells();
  cells.forEach((_,k)=>{const[r,c]=k.split(',').map(Number);if(r<minR)minR=r;if(r>maxR)maxR=r;if(c<minC)minC=c;if(c>maxC)maxC=c;});
  if(minR<Infinity){
    const cr=(minR+maxR)/2,cc=(minC+maxC)/2;
    panX=Math.round(cc-Math.floor(VIEWPORT_COLS/2));panY=Math.round(cr-Math.floor(VIEWPORT_ROWS/2));
  }else{panX=-Math.floor(VIEWPORT_COLS/2);panY=-Math.floor(VIEWPORT_ROWS/2);}
  renderGrid();
}
document.getElementById('btn-center-2d').addEventListener('click',center2D);
document.getElementById('btn-center-3d').addEventListener('click',()=>{needsCameraFrame=true;render3D();});

function updateFloorPicker(){
  const fp=document.getElementById('floor-pick');fp.innerHTML='';
  for(let i=0;i<floors.length;i++){const opt=document.createElement('option');opt.value=i;opt.textContent=floors[i].name||('Floor '+(i+1));if(i===currentFloor)opt.selected=true;fp.appendChild(opt);}
}
document.getElementById('floor-pick').addEventListener('change',e=>{currentFloor=parseInt(e.target.value);render3D();});
document.getElementById('btn-floor-add').addEventListener('click',()=>{
  const nm=prompt('Floor name:','Floor '+(floors.length+1));if(nm===null)return;
  floors.push(makeFloor());floors[floors.length-1].name=nm;currentFloor=floors.length-1;snapshot();updateFloorPicker();renderGrid();render3D();
});
document.getElementById('btn-floor-del').addEventListener('click',()=>{
  if(floors.length<=1)return alert('Cannot delete the last floor.');
  if(!confirm('Delete floor '+(currentFloor+1)+'?'))return;
  floors.splice(currentFloor,1);currentFloor=Math.max(0,floors.length-1);snapshot();updateFloorPicker();renderGrid();render3D();
});

const forkModal=document.getElementById('fork-modal');
const forkName=document.getElementById('fork-name');
const forkCreator=document.getElementById('fork-creator');
function openForkModal(){
  forkName.value='';forkCreator.value='';
  forkModal.hidden=false;document.getElementById('fork-name').focus();
}
document.getElementById('fork-close').addEventListener('click',()=>{forkModal.hidden=true;});
forkModal.addEventListener('click',e=>{if(e.target===forkModal)forkModal.hidden=true;});
document.getElementById('btn-confirm-fork').addEventListener('click',()=>{
  const nm=forkName.value.trim();const cr=forkCreator.value.trim();
  if(!nm||!cr)return alert('Name and creator required.');
  if(!currentMapEntry||!currentVersion)return;
  const parent=currentVersion;
  const newVid=crypto.randomUUID();
  const forkV={id:newVid,parentId:parent.id,creator:cr,name:nm,createdAt:Date.now(),
    data:JSON.parse(JSON.stringify(parent.data))};
  currentMapEntry.versions.push(forkV);
  currentMapEntry.currentVersionId=newVid;
  saveMaps(maps);
  showEditor(currentMapEntry,newVid);
});


function setupTools(){
  const paint=document.getElementById('btn-paint'),fill=document.getElementById('btn-fill'),
    eraser=document.getElementById('btn-eraser'),rot=document.getElementById('btn-rotate-cell'),
    clear=document.getElementById('btn-clear'),customize=document.getElementById('btn-customize');
  const setActive=b=>{[paint,fill,eraser,rot].forEach(b2=>b2.classList.remove('active'));b.classList.add('active');};
  paint.addEventListener('click',()=>{tool='paint';setActive(paint);});
  fill.addEventListener('click',()=>{tool='fill';setActive(fill);});
  eraser.addEventListener('click',()=>{tool='eraser';setActive(eraser);});
  rot.addEventListener('click',()=>{tool='rotate-cell';setActive(rot);});
  clear.addEventListener('click',()=>{if(!confirm('Clear the entire floor?'))return;floors[currentFloor].cells=new Map();floors[currentFloor].rotations=new Map();floors[currentFloor].props=new Map();tool='paint';setActive(paint);snapshot();renderGrid();render3D();});
  customize.addEventListener('click',openBuilder);
  document.getElementById('btn-undo').addEventListener('click',undo);
  document.getElementById('btn-redo').addEventListener('click',redo);
  document.addEventListener('keydown',e=>{
    if((e.ctrlKey||e.metaKey)&&e.key==='z'){e.preventDefault();undo();}
    if((e.ctrlKey||e.metaKey)&&(e.key==='y'||(e.shiftKey&&e.key==='z'))){e.preventDefault();redo();}
  });
}
document.getElementById('btn-save').addEventListener('click',saveVersion);
document.getElementById('btn-fork').addEventListener('click',openForkModal);
document.getElementById('btn-versions').addEventListener('click',showVersions);
function saveVersion(){
  if(!currentMapEntry||!currentVersion)return;
  currentVersion.data={floors:floors.map(f=>{const propsObj={};f.props.forEach((v,k)=>propsObj[k]=v);return{name:f.name,cells:cellsToObj(f.cells),rotations:cellsToObj(f.rotations),props:propsObj};}),
    registry:JSON.parse(JSON.stringify(registry)),order:[...order],
    characters:JSON.parse(JSON.stringify(characters)),
    characterInstances:JSON.parse(JSON.stringify(characterInstances))};
  saveMaps(maps);isDirty=false;
  const badge=document.createElement('span');badge.textContent='Saved!';badge.style.cssText='color:var(--success);font-size:12px;margin-left:8px;';
  document.getElementById('btn-save').parentElement.appendChild(badge);setTimeout(()=>badge.remove(),1500);
}
const versionModal=document.getElementById('version-modal');
document.getElementById('version-close').addEventListener('click',()=>{versionModal.hidden=true;});
versionModal.addEventListener('click',e=>{if(e.target===versionModal)versionModal.hidden=true;});
function showVersions(){
  if(!currentMapEntry)return;const list=document.getElementById('version-list');list.innerHTML='';
  for(const v of currentMapEntry.versions){
    const item=document.createElement('div');item.className='version-item'+(v.id===currentVersion.id?' current':'');
    const dot=document.createElement('div');dot.className='version-dot'+(v.parentId?' parent':'');
    const info=document.createElement('div');info.className='version-info';
    const nm=document.createElement('div');nm.className='version-info-name';nm.textContent=v.name||'Unnamed';
    const meta=document.createElement('div');meta.className='version-info-meta';
    meta.textContent='by '+v.creator+' \u00b7 '+new Date(v.createdAt).toLocaleDateString();
    info.append(nm,meta);item.append(dot,info);
    if(v.id!==currentVersion.id){
      const sw=document.createElement('button');sw.textContent='Switch';sw.style.cssText='background:var(--panel-2);color:var(--text);border:1px solid var(--line);border-radius:6px;padding:4px 10px;font-family:inherit;font-size:11px;cursor:pointer;';
      sw.addEventListener('click',()=>{showEditor(currentMapEntry,v.id);versionModal.hidden=true;});item.appendChild(sw);}
    list.appendChild(item);}versionModal.hidden=false;
}

const builderModal=document.getElementById('builder-modal');
const builderCanvas=document.getElementById('builder-canvas');
const builderPartsList=document.getElementById('builder-parts-list');
const builderTerrainPick=document.getElementById('builder-terrain-pick');
const propColor=document.getElementById('prop-color');
const propShape=document.getElementById('prop-shape');
const propOpacity=document.getElementById('prop-opacity');
const propOpacityVal=document.getElementById('prop-opacity-val');
const propImport=document.getElementById('prop-import');
let builderRenderer,builderScene,builderCamera,builderOrbit,builderTransform;
let builderTerrainKey=null,builderPartIndex=-1;
let builderMeshes=[],builderGroup=new THREE.Group();
let builderRaycaster=new THREE.Raycaster(),builderMouse=new THREE.Vector2();
let builderGizmoMode='translate',builderActive=false;

function initBuilder(){
  builderRenderer=new THREE.WebGLRenderer({canvas:builderCanvas,antialias:true});
  builderRenderer.setPixelRatio(Math.min(window.devicePixelRatio,2));builderRenderer.shadowMap.enabled=true;
  builderScene=new THREE.Scene();builderScene.background=new THREE.Color('#10151b');
  builderCamera=new THREE.PerspectiveCamera(50,1,0.01,100);builderCamera.position.set(4,4,4);
  builderOrbit=new OrbitControls(builderCamera,builderCanvas);builderOrbit.enableDamping=true;builderOrbit.target.set(0,0.5,0);builderOrbit.update();
  builderTransform=new TransformControls(builderCamera,builderCanvas);builderTransform.setSpace('local');
  builderScene.add(new THREE.AmbientLight(0xffffff,0.8));
  const dl=new THREE.DirectionalLight(0xffffff,1.0);dl.position.set(3,5,3);builderScene.add(dl);
  builderScene.add(builderGroup);
  builderTransform.addEventListener('dragging-changed',e=>{builderOrbit.enabled=!e.value;
    if(e.value&&builderGizmoMode==='scale'&&builderPartIndex>=0&&builderTerrainKey){
      const p=registry[builderTerrainKey].parts[builderPartIndex];
      if(builderMeshes[builderPartIndex])builderMeshes[builderPartIndex].userData.startSize=p.size||0.5;}});
  builderTransform.addEventListener('objectChange',onBuilderTransform);
  builderScene.add(builderTransform);
  const gs=8;
  const gridMat=new THREE.LineBasicMaterial({color:'#2a3340'});const gridLines=new THREE.Group();
  for(let i=-gs;i<=gs;i++){
    const p=i-0.5;
    gridLines.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(p,0,-gs),new THREE.Vector3(p,0,gs)]),gridMat));
    gridLines.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(-gs,0,p),new THREE.Vector3(gs,0,p)]),gridMat));
  }
  for(let i=-gs;i<gs;i++)for(let j=-gs;j<gs;j++){
    const face=new THREE.PlaneGeometry(1,1);
    const faceMat=new THREE.MeshBasicMaterial({color:((i+j)%2===0)?0x141a24:0x181f2b,side:2,depthWrite:false,transparent:true,opacity:0.5});
    const mesh=new THREE.Mesh(face,faceMat);mesh.rotation.x=-Math.PI/2;mesh.position.set(i,0.001,j);gridLines.add(mesh);
  }
  const originMat=new THREE.MeshBasicMaterial({color:'#4f8cff',side:2,depthWrite:false,transparent:true,opacity:0.3});
  const originCell=new THREE.Mesh(new THREE.PlaneGeometry(1,1),originMat);originCell.rotation.x=-Math.PI/2;originCell.position.set(0,0.001,0);
  gridLines.add(originCell);
  builderScene.add(gridLines);
  builderCanvas.addEventListener('click',onBuilderClick);
  setupBuilderModes();
}
function setupBuilderModes(){
  const tm=document.getElementById('btn-mode-translate'),rm=document.getElementById('btn-mode-rotate'),sm=document.getElementById('btn-mode-scale');
  const modes=[{el:tm,m:'translate'},{el:rm,m:'rotate'},{el:sm,m:'scale'}];
  for(const{el,m}of modes)el.addEventListener('click',()=>{builderGizmoMode=m;builderTransform.setMode(m);modes.forEach(x=>x.el.classList.toggle('active',x.m===m));});
}
function onBuilderClick(e){
  if(!builderActive)return;const rect=builderCanvas.getBoundingClientRect();
  builderMouse.x=((e.clientX-rect.left)/rect.width)*2-1;builderMouse.y=-((e.clientY-rect.top)/rect.height)*2+1;
  builderRaycaster.setFromCamera(builderMouse,builderCamera);
  const hits=builderRaycaster.intersectObjects(builderMeshes,false);
  if(hits.length>0){const idx=builderMeshes.indexOf(hits[0].object);if(idx>=0)selectBuilderPart(Math.floor(idx));}
  else selectBuilderPart(-1);
}
function selectBuilderPart(idx){
  builderPartIndex=idx;
  if(idx>=0&&idx<builderMeshes.length){
    builderTransform.attach(builderMeshes[idx]);const p=registry[builderTerrainKey].parts[idx];
    propColor.value=p.color;propShape.value=p.shape;
    const op=p.opacity!=null?p.opacity:1;propOpacity.value=op;propOpacityVal.textContent=op.toFixed(2);
    const propCollision=document.getElementById('prop-collision');
    const propRoughness=document.getElementById('prop-roughness');
    const propRoughnessVal=document.getElementById('prop-roughness-val');
    const propMetalness=document.getElementById('prop-metalness');
    const propMetalnessVal=document.getElementById('prop-metalness-val');
    if(propCollision)propCollision.checked=p.collision!==false;
    if(propRoughness){const rv=p.roughness!=null?p.roughness:0.82;propRoughness.value=rv;propRoughnessVal.textContent=rv.toFixed(2);}
    if(propMetalness){const mv=p.metalness!=null?p.metalness:0.05;propMetalness.value=mv;propMetalnessVal.textContent=mv.toFixed(2);}
    const propPartType=document.getElementById('prop-part-type');
    if(propPartType)propPartType.value=p.type||'terrain';
    document.getElementById('builder-del-part').disabled=registry[builderTerrainKey].parts.length<=1;
  }else{builderTransform.detach();document.getElementById('builder-del-part').disabled=true;}
  renderBuilderPartsList();
}
function onBuilderTransform(){
  if(builderPartIndex<0||!builderTerrainKey)return;
  const t=registry[builderTerrainKey],p=t.parts[builderPartIndex],mesh=builderMeshes[builderPartIndex];
  if(builderGizmoMode==='translate'){
    p.ox=parseFloat(mesh.position.x.toFixed(2));p.oy=Math.max(0,parseFloat(mesh.position.y.toFixed(2)));p.oz=parseFloat(mesh.position.z.toFixed(2));mesh.position.y=p.oy;
  }else if(builderGizmoMode==='rotate'){p.rx=parseFloat(mesh.rotation.x.toFixed(2));p.ry=parseFloat(mesh.rotation.y.toFixed(2));p.rz=parseFloat(mesh.rotation.z.toFixed(2));
  }else if(builderGizmoMode==='scale'){
    const avg=(mesh.scale.x+mesh.scale.y+mesh.scale.z)/3;
    if(avg>0.01&&avg<100){
      p.size=parseFloat((mesh.userData.startSize*avg).toFixed(2));
      if(builderPartIndex===0)t.height=p.size;
    }
  }
  render3D();isDirty=true;
}

function renderBuilderTerrainPick(){builderTerrainPick.innerHTML='';for(const k of order){
  const opt=document.createElement('option');opt.value=k;opt.textContent=registry[k].label;if(k===builderTerrainKey)opt.selected=true;builderTerrainPick.appendChild(opt);}}
builderTerrainPick.addEventListener('change',()=>{builderTerrainKey=builderTerrainPick.value;renderBuilderScene();});
function renderBuilderScene(){
  const prevIdx=builderPartIndex;
  while(builderGroup.children.length)builderGroup.children.pop();builderMeshes=[];builderPartIndex=-1;builderTransform.detach();
  if(!builderTerrainKey||!registry[builderTerrainKey])return;const t=registry[builderTerrainKey];
  const parts=t.parts&&t.parts.length?t.parts:[{shape:t.shape,color:t.color,size:t.height,opacity:t.opacity!=null?t.opacity:1,type:'terrain',ox:0,oy:0,oz:0,rx:0,ry:0,rz:0}];
  for(let i=0;i<parts.length;i++){const p=parts[i];const meshes=partMesh(p,p.ox||0,p.oy||0,p.oz||0);
    for(const m of meshes){m.userData.partIndex=i;m.userData.originalSize=p.size||0.5;m.userData.startSize=p.size||0.5;if(p.rx||p.ry||p.rz)m.rotation.set(p.rx||0,p.ry||0,p.rz||0);builderGroup.add(m);builderMeshes.push(m);}}
  renderBuilderPartsList();
  if(prevIdx>=0&&prevIdx<builderMeshes.length)selectBuilderPart(prevIdx);
}
function renderBuilderPartsList(){builderPartsList.innerHTML='';if(!builderTerrainKey||!registry[builderTerrainKey])return;
  const t=registry[builderTerrainKey];const parts=t.parts&&t.parts.length?t.parts:[];
  for(let i=0;i<parts.length;i++){const p=parts[i];
    const item=document.createElement('div');item.className='builder-part-item'+(i===builderPartIndex?' selected':'');
    const sw=document.createElement('div');sw.className='builder-part-swatch';sw.style.background=p.color;
    const op=p.opacity!=null?p.opacity:1;if(op<1)sw.style.opacity=op;
    const isChar=p.shape==='character'||p.shape==='custom';
    const lb=document.createElement('span');lb.className='builder-part-label';
    const typeTag=p.type==='prop'?' [P]':'';
    lb.textContent=(isChar?(p.shape==='character'?'Char':'Model'):'Part '+(i+1))+typeTag;
    const sh=document.createElement('span');sh.className='builder-part-shape';
    sh.textContent=isChar?(p.animations&&p.animations.length?p.animations.length+' anim':'static'):p.shape;
    item.append(sw,lb,sh);item.addEventListener('click',()=>selectBuilderPart(i));builderPartsList.appendChild(item);}
}
propColor.addEventListener('input',()=>{if(builderPartIndex<0||!builderTerrainKey)return;const t=registry[builderTerrainKey],p=t.parts[builderPartIndex];p.color=propColor.value;
  if(builderPartIndex===0){t.color=p.color;buildPalette();renderGrid();}renderBuilderScene();render3D();isDirty=true;});
propShape.addEventListener('change',()=>{if(builderPartIndex<0||!builderTerrainKey)return;const t=registry[builderTerrainKey],p=t.parts[builderPartIndex];p.shape=propShape.value;
  if(builderPartIndex===0){t.shape=p.shape;buildPalette();}renderBuilderScene();render3D();isDirty=true;});
propOpacity.addEventListener('input',()=>{propOpacityVal.textContent=parseFloat(propOpacity.value).toFixed(2);
  if(builderPartIndex<0||!builderTerrainKey)return;const t=registry[builderTerrainKey],p=t.parts[builderPartIndex];p.opacity=parseFloat(propOpacity.value);renderBuilderScene();render3D();isDirty=true;});
document.getElementById('prop-collision').addEventListener('change',function(){if(builderPartIndex<0||!builderTerrainKey)return;const t=registry[builderTerrainKey],p=t.parts[builderPartIndex];p.collision=this.checked;render3D();isDirty=true;});
document.getElementById('prop-roughness').addEventListener('input',function(){const v=parseFloat(this.value);document.getElementById('prop-roughness-val').textContent=v.toFixed(2);if(builderPartIndex<0||!builderTerrainKey)return;const t=registry[builderTerrainKey],p=t.parts[builderPartIndex];p.roughness=v;materials.clear();renderBuilderScene();render3D();isDirty=true;});
document.getElementById('prop-metalness').addEventListener('input',function(){const v=parseFloat(this.value);document.getElementById('prop-metalness-val').textContent=v.toFixed(2);if(builderPartIndex<0||!builderTerrainKey)return;const t=registry[builderTerrainKey],p=t.parts[builderPartIndex];p.metalness=v;materials.clear();renderBuilderScene();render3D();isDirty=true;});
document.getElementById('prop-part-type').addEventListener('change',function(){if(builderPartIndex<0||!builderTerrainKey)return;const t=registry[builderTerrainKey],p=t.parts[builderPartIndex];p.type=this.value;renderBuilderScene();render3D();isDirty=true;});
document.getElementById('builder-add-part').addEventListener('click',()=>{if(!builderTerrainKey)return;const t=registry[builderTerrainKey];
  t.parts.push({shape:'block',color:'#ffffff',size:0.5,opacity:1,collision:true,roughness:0.82,metalness:0.05,type:'terrain',ox:0,oy:0,oz:0,rx:0,ry:0,rz:0});renderBuilderScene();buildPalette();render3D();isDirty=true;});
document.getElementById('builder-del-part').addEventListener('click',()=>{if(builderPartIndex<0||!builderTerrainKey)return;const t=registry[builderTerrainKey];
  if(t.parts.length<=1)return;t.parts.splice(builderPartIndex,1);
  if(builderPartIndex===0&&t.parts.length){t.shape=t.parts[0].shape;t.color=t.parts[0].color;t.height=t.parts[0].size;buildPalette();renderGrid();}
  renderBuilderScene();buildPalette();render3D();isDirty=true;});
for(const[k,text] of SHAPE_OPTIONS){const opt=document.createElement('option');opt.value=k;opt.textContent=text;propShape.appendChild(opt);}
  const gltfLoader=new GLTFLoader(),fbxLoader=new FBXLoader(),objLoader=new OBJLoader();
  const gltfAnims=[];
  propImport.addEventListener('change',e=>{const file=e.target.files[0];if(!file||!builderTerrainKey)return;
    const ext=file.name.split('.').pop().toLowerCase();const reader=new FileReader();
    reader.onload=()=>{const data=reader.result;let promise;
      if(ext==='glb'||ext==='gltf')promise=gltfLoader.parseAsync(data,'');
      else if(ext==='fbx')promise=Promise.resolve(fbxLoader.parse(data,''));
      else if(ext==='obj')promise=Promise.resolve(objLoader.parse(data,''));else{return;}
      promise.then(result=>{const obj=result.scene||result;
        obj.updateMatrixWorld(true);
        let allUvs=true;
        obj.traverse(child=>{if(child.isMesh||child.isSkinnedMesh){if(!child.geometry.getAttribute('uv'))allUvs=false;}});
        if(!allUvs){obj.traverse(child=>{if(child.isMesh||child.isSkinnedMesh){child.geometry.computeBoundingBox();const bb=child.geometry.boundingBox;
          const pAttr=child.geometry.getAttribute('position');const uvs=new Float32Array(pAttr.count*2);
          for(let i=0;i<pAttr.count;i++){uvs[i*2]=(pAttr.getX(i)-bb.min.x)/(bb.max.x-bb.min.x||1);uvs[i*2+1]=(pAttr.getY(i)-bb.min.y)/(bb.max.y-bb.min.y||1);}
          child.geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uvs,2));}});}
        const pos=[],norm=[],uvAttr=[];
        obj.traverse(child=>{if(child.isMesh||child.isSkinnedMesh){const g=child.geometry.clone();child.updateMatrixWorld(true);g.applyMatrix4(child.matrixWorld);
          const pA=g.getAttribute('position'),nA=g.getAttribute('normal'),uA=g.getAttribute('uv');
          for(let i=0;i<pA.count;i++){pos.push(pA.getX(i),pA.getY(i),pA.getZ(i));if(nA)norm.push(nA.getX(i),nA.getY(i),nA.getZ(i));if(uA)uvAttr.push(uA.getX(i),uA.getY(i));}}});
        if(!pos.length){alert('No mesh data found.');return;}
        const geo=new THREE.BufferGeometry();geo.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
        if(norm.length)geo.setAttribute('normal',new THREE.Float32BufferAttribute(norm,3));else geo.computeVertexNormals();
        if(uvAttr.length)geo.setAttribute('uv',new THREE.Float32BufferAttribute(uvAttr,2));
        geo.computeBoundingBox();const bb=geo.boundingBox;
        const impScale=parseFloat(document.getElementById('prop-import-scale')?.value)||1;
        const sc=impScale/Math.max(bb.max.x-bb.min.x,bb.max.y-bb.min.y,bb.max.z-bb.min.z,0.01);geo.scale(sc,sc,sc);
        geo.translate(-(bb.min.x+bb.max.x)/2*sc,-bb.min.y*sc,-(bb.min.z+bb.max.z)/2*sc);
        let texImage=null;
        obj.traverse(child=>{if(texImage)return;if(child.isMesh||child.isSkinnedMesh){
          const m=child.material;if(m){
            const maps=[m.map,m.emissiveMap,m.normalMap,m.specularMap,m.roughnessMap,m.metalnessMap].filter(Boolean);
            if(maps.length){texImage=maps[0];}
          }}});
        const hasAnims=result.animations&&result.animations.length>0;
        const anJSON=hasAnims?result.animations.map(clip=>clip.toJSON()):null;
        const importPart={shape:hasAnims?'character':'custom',color:'#ffffff',size:1,opacity:1,collision:true,roughness:0.82,metalness:0.05,type:'terrain',ox:0,oy:0,oz:0,rx:0,ry:0,rz:0,
          vertices:Array.from(geo.getAttribute('position').array),normals:Array.from(geo.getAttribute('normal').array),
          uvs:uvAttr.length?Array.from(uvAttr):null,
          texImage:texImage,animations:anJSON};
        const baseName=file.name.split('.')[0].replace(/[^a-zA-Z0-9_-]/g,'');
        const key=crypto.randomUUID().slice(0,8);
        registry[key]={key,label:baseName,color:importPart.texImage?'#cccccc':'#ffffff',
          shape:importPart.shape,height:1,custom:true,parts:[importPart]};
        order.push(key);builderTerrainKey=key;
        buildPalette();renderBuilderTerrainPick();renderBuilderScene();render3D();isDirty=true;}).catch(err=>{console.error(err);alert('Failed: '+err.message);});};
    reader.readAsArrayBuffer(file);e.target.value='';});
document.getElementById('builder-new-terrain').addEventListener('click',()=>{
  const nm=prompt('New terrain name:','Character '+(order.length+1));if(!nm)return;
  const key=crypto.randomUUID().slice(0,8);
  registry[key]={key,label:nm,color:'#ffffff',shape:'custom',height:1,custom:true,
    parts:[{shape:'block',color:'#ffffff',size:0.5,opacity:1,collision:true,roughness:0.82,metalness:0.05,type:'terrain',ox:0,oy:0,oz:0,rx:0,ry:0,rz:0}]};
  order.push(key);renderBuilderTerrainPick();builderTerrainKey=key;renderBuilderScene();render3D();isDirty=true;});
function openBuilder(){builderTerrainKey=order[0]||null;renderBuilderTerrainPick();builderModal.hidden=false;builderActive=true;
  requestAnimationFrame(()=>{builderRenderer.setPixelRatio(Math.min(window.devicePixelRatio,2));resizeBuilder();renderBuilderScene();});}
function closeBuilder(){builderModal.hidden=true;builderActive=false;builderTransform.detach();
  buildPalette();renderGrid();render3D();}
document.getElementById('builder-close').addEventListener('click',closeBuilder);
builderModal.addEventListener('click',e=>{if(e.target===builderModal)closeBuilder();});
function resizeBuilder(){
  if(!builderActive||!builderRenderer)return;
  const rect=builderCanvas.parentElement.getBoundingClientRect();
  if(rect.width&&rect.height){
    builderRenderer.setPixelRatio(Math.min(window.devicePixelRatio,2));
    builderRenderer.setSize(rect.width,rect.height);
    builderCamera.aspect=rect.width/rect.height;
    builderCamera.updateProjectionMatrix();
  }
}
let builderResizeObserver=null;
if(!builderResizeObserver){
  builderResizeObserver=new ResizeObserver(()=>{if(builderActive)resizeBuilder();});
  builderResizeObserver.observe(builderCanvas.parentElement);
}

function resize(){const rect=canvas.parentElement.getBoundingClientRect();
  renderer.setSize(rect.width,rect.height);camera.aspect=rect.width/rect.height;camera.updateProjectionMatrix();}
new ResizeObserver(resize).observe(canvas.parentElement);
window.addEventListener('resize',()=>{resize();resizeBuilder();fitViewport();});
/* ==================== INPUT ==================== */
const keys={};
document.addEventListener('keydown',e=>{
  const tag=e.target&&e.target.tagName;
  if(tag==='INPUT'||tag==='SELECT'||tag==='TEXTAREA')return;
  keys[e.code]=true;
  if(isPlaying&&(e.code==='Space'||e.code.startsWith('Arrow')))e.preventDefault();
  if(e.code==='Escape'){
    if(charToPlace){cancelPlacement();return;}
    if(isPlaying){setPlaying(false);return;}
  }
  if(e.code==='KeyP'&&!e.ctrlKey&&!e.metaKey){e.preventDefault();setPlaying(!isPlaying);}
});
document.addEventListener('keyup',e=>{keys[e.code]=false;});
window.addEventListener('blur',()=>{for(const k in keys)keys[k]=false;});

/* ==================== ANIMATION CLIP PARSER ==================== */
function parseClipFromJSON(json){
  const trackTypes={VectorKeyframeTrack:THREE.VectorKeyframeTrack,QuaternionKeyframeTrack:THREE.QuaternionKeyframeTrack,NumberKeyframeTrack:THREE.NumberKeyframeTrack,ColorKeyframeTrack:THREE.ColorKeyframeTrack,StringKeyframeTrack:THREE.StringKeyframeTrack};
  const clip=new THREE.AnimationClip(json.name||'',json.duration||0);
  clip.tracks=(json.tracks||[]).map(t=>{
    const Cls=trackTypes[t.type]||THREE.KeyframeTrack;
    return new Cls(t.name,t.times,t.values,t.interpolation!=null?t.interpolation:THREE.InterpolateLinear);
  });
  return clip;
}

/* ==================== CHARACTER MODELS ==================== */
const charGroup=new THREE.Group();
scene.add(charGroup);
const charObjs=new Map(); // instanceId -> {group,char,limbs,mixer,actions}
const charImportedGroups=new Map(); // charId -> THREE.Group (full imported model with skeleton)

const _charDBName='mapforge-charmodels';
function charModelDB(){
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open(_charDBName,1);
    req.onupgradeneeded=()=>{req.result.createObjectStore('models');};
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(req.error);
  });
}
async function saveCharModel(charId,arrayBuffer,ext){
  const db=await charModelDB();
  const tx=db.transaction('models','readwrite');
  tx.objectStore('models').put({data:arrayBuffer,ext},charId);
  return new Promise((res,rej)=>{tx.oncomplete=res;tx.onerror=()=>rej(tx.error);});
}
async function loadCharModel(charId){
  const db=await charModelDB();
  const tx=db.transaction('models','readonly');
  const req=tx.objectStore('models').get(charId);
  return new Promise((res,rej)=>{req.onsuccess=()=>res(req.result);req.onerror=()=>rej(req.error);});
}

const charGroupOffsets=new Map();

function normalizeImportedGroup(obj,rigScale){
  const savedP=obj.position.clone(),savedQ=obj.quaternion.clone(),savedS=obj.scale.clone();
  obj.position.set(0,0,0);obj.quaternion.identity();obj.scale.set(1,1,1);
  obj.updateMatrixWorld(true);
  const box=new THREE.Box3().setFromObject(obj);
  obj.position.copy(savedP);obj.quaternion.copy(savedQ);obj.scale.copy(savedS);
  const center=new THREE.Vector3(),size=new THREE.Vector3();
  box.getCenter(center);box.getSize(size);
  const maxDim=Math.max(size.x,size.y,size.z,0.01);
  const sc=(rigScale||1.2)/maxDim;
  obj.scale.setScalar(sc);
  obj.position.set(0,0,0);
  obj.updateMatrixWorld(true);
  obj.traverse(child=>{
    if(child.isSkinnedMesh&&child.skeleton){
      const bones=[];
      const inv=[];
      for(let i=0;i<child.skeleton.bones.length;i++){
        const b=child.skeleton.bones[i];
        let found=null;
        obj.traverse(c=>{if(c.isBone&&c.name===b.name&&!found)found=c;});
        bones.push(found||b);
        inv.push(child.skeleton.boneInverses[i]);
      }
      const skel=new THREE.Skeleton(bones,inv);
      child.bind(skel);
    }
  });
  return{cx:center.x*sc,cz:center.z*sc};
}

function cloneSkinnedGroup(src){
  const clone=src.clone(true);
  const boneMap=new Map();
  const origBones=[];
  src.traverse(c=>{if(c.isBone)origBones.push(c);});
  const clonedBones=[];
  clone.traverse(c=>{if(c.isBone)clonedBones.push(c);});
  for(let i=0;i<origBones.length;i++){
    if(clonedBones[i])boneMap.set(origBones[i],clonedBones[i]);
  }
  clone.updateMatrixWorld(true);
  clone.traverse(child=>{
    if(child.isSkinnedMesh&&child.skeleton){
      const newBones=child.skeleton.bones.map(b=>boneMap.get(b)||b);
      const newInverses=[];
      for(const b of newBones){
        b.updateMatrixWorld(true);
        newInverses.push(new THREE.Matrix4().copy(b.matrixWorld).invert());
      }
      child.bind(new THREE.Skeleton(newBones,newInverses));
    }
  });
  return clone;
}

async function restoreImportedGroups(){
  for(const char of characters){
    if(charImportedGroups.has(char.id))continue;
    try{
      const stored=await loadCharModel(char.id);
      if(!stored)continue;
      const loader=stored.ext==='fbx'?charLoaderFBX:charLoaderGLTF;
      let result;
      if(stored.ext==='fbx')result=loader.parse(stored.data,'');
      else result=await loader.parseAsync(stored.data,'');
      const obj=result.scene||result;
      const off=normalizeImportedGroup(obj,char.rigScale||1.0);
      charImportedGroups.set(char.id,obj);
      if(off)charGroupOffsets.set(char.id,off);
    }catch(e){console.warn('Failed to restore model for',char.name,e);}
  }
}

function charMaterial(color){return new THREE.MeshStandardMaterial({color,roughness:0.7,metalness:0.05});}

function buildBasicCharacter(color){
  const g=new THREE.Group();
  const body=charMaterial(color),skin=charMaterial('#f0c9a0');
  const torso=new THREE.Mesh(box(0.45,0.55,0.28),body);torso.position.y=0.92;
  const head=new THREE.Mesh(sph(0.19),skin);head.position.y=1.38;
  const nose=new THREE.Mesh(box(0.08,0.08,0.1),skin);nose.position.set(0,1.36,0.2);
  const armGeo=box(0.13,0.5,0.14),legGeo=box(0.16,0.55,0.18);
  const armL=new THREE.Mesh(armGeo,skin),armR=new THREE.Mesh(armGeo,skin);
  const legL=new THREE.Mesh(legGeo,charMaterial('#334155')),legR=new THREE.Mesh(legGeo,charMaterial('#334155'));
  // pivot groups so limbs rotate from shoulder/hip
  const mk=(mesh,x,y,h)=>{const p=new THREE.Group();p.position.set(x,y,0);mesh.position.y=-h/2;p.add(mesh);return p;};
  const pArmL=mk(armL,-0.31,1.14,0.5),pArmR=mk(armR,0.31,1.14,0.5);
  const pLegL=mk(legL,-0.12,0.64,0.55),pLegR=mk(legR,0.12,0.64,0.55);
  g.add(torso,head,nose,pArmL,pArmR,pLegL,pLegR);
  g.traverse(o=>{if(o.isMesh){o.castShadow=true;o.receiveShadow=true;}});
  return{group:g,limbs:{armL:pArmL,armR:pArmR,legL:pLegL,legR:pLegR}};
}

function buildImportedCharacter(char){
  const g=new THREE.Group();
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.Float32BufferAttribute(char.vertices,3));
  if(char.normals&&char.normals.length)geo.setAttribute('normal',new THREE.Float32BufferAttribute(char.normals,3));
  else geo.computeVertexNormals();
  const mesh=new THREE.Mesh(geo,charMaterial(char.color||'#ffffff'));
  mesh.scale.setScalar(char.scale||1.6);
  mesh.castShadow=true;mesh.receiveShadow=true;
  g.add(mesh);
  return{group:g,limbs:null,mesh};
}
function disposeCharObjs(){
  for(const o of charObjs.values()){if(o.mixer)o.mixer.stopAllAction();}
  charObjs.clear();
  charGroup.clear();
}

function renderCharacters(){
  disposeCharObjs();
  for(const inst of characterInstances){
    const char=characters.find(c=>c.id===inst.charId);
    if(!char)continue;
    let g,mesh=null;
if(charImportedGroups.has(inst.charId)){
      const src=charImportedGroups.get(inst.charId);
      g=cloneSkinnedGroup(src);
      g.traverse(child=>{
        if(child.isSkinnedMesh&&!mesh)mesh=child;
      });
    }else if(char.vertices&&char.vertices.length){
      const built=buildImportedCharacter(char);
      g=built.group;mesh=built.mesh;
    }else{
      const built=buildBasicCharacter(char.color||'#e0603a');
      g=built.group;mesh=built.mesh;
    }
    const off=charGroupOffsets.get(inst.charId)||{cx:0,cz:0};
    g.position.set(inst.x-off.cx,groundHeightAt(inst.x,inst.z,inst.floor||0),inst.z-off.cz);
    g.rotation.y=inst.ry||0;
    charGroup.add(g);
    const rec={group:g,limbs:null,char,mixer:null,actions:{}};
    if(mesh&&char.animations){
      const mixer=new THREE.AnimationMixer(mesh);
      for(const state in char.animations){
        const clips=char.animations[state]||[];
        if(!clips.length)continue;
        try{rec.actions[state]=mixer.clipAction(parseClipFromJSON(clips[0]));}catch{}
      }
      if(char.customAnims)for(const anim of char.customAnims){
        if(anim.clips&&anim.clips.length){
          try{rec.actions[anim.name]=mixer.clipAction(parseClipFromJSON(anim.clips[0]));}catch{}
        }
      }
      rec.mixer=mixer;
      if(rec.actions.idle)rec.actions.idle.play();
    }
    charObjs.set(inst.id,rec);
  }
  renderGridCharMarkers();
}

/* height of the terrain top at a world position (only collision terrain parts) */
function terrainTop(t){
  if(!t)return 0;
  let h=0;
  for(const p of (t.parts||[])){
    if(p.collision===false)continue;
    if(p.type==='prop')continue;
    const s=Math.max(p.size||0.15,0.1);
    h=Math.max(h,(p.oy||0)+s);
  }
  return h||0.15;
}
/* height of terrain ignoring collision (for visual bounds) */
function terrainTopVisual(t){
  if(!t)return 0;
  let h=0;
  for(const p of (t.parts||[])){
    if(p.type==='prop')continue;
    const s=Math.max(p.size||0.15,0.1);
    h=Math.max(h,(p.oy||0)+s);
  }
  return h||0.15;
}
function groundHeightAt(x,z,maxFloor){
  const c=Math.round(x),r=Math.round(z);
  let top=0;
  const limit=maxFloor!=null?Math.min(maxFloor,floors.length-1):floors.length-1;
  for(let fi=0;fi<=limit;fi++){
    const k=r+','+c;
    const key=floors[fi]&&floors[fi].cells.get(k);
    if(key){const y=fi*FLOOR_HEIGHT+terrainTop(registry[key]);if(y>top)top=y;}
  }
  return top;
}

/* ==================== PLAY MODE ==================== */
const player={x:0,y:0,z:0,vy:0,yaw:0,grounded:true,anim:'idle',phase:0,instId:null};
let camYaw=Math.PI*0.75,camPitch=0.5,camDist=9;
let savedCam=null;
const hud=document.getElementById('play-hud');

function playableInstances(){return characterInstances;}

function setPlaying(on){
  if(on===isPlaying)return;
  isPlaying=on;
  const pb=document.getElementById('btn-play');
  pb.classList.toggle('active',isPlaying);
  pb.textContent=isPlaying?'Stop':'Play';
  if(isPlaying)enterPlayMode();else exitPlayMode();
}

function enterPlayMode(){
  cancelPlacement();
  charModal.hidden=true;
  if(!characters.length||!characterInstances.length){
    if(!characters.length)characters.push(makeBasicChar('Hero'));
    const spawn=findSpawn();
    characterInstances.push({id:crypto.randomUUID().slice(0,8),charId:characters[characters.length-1].id,
      x:spawn.x,y:0,z:spawn.z,ry:0,floor:currentFloor});
    isDirty=true;
  }
  renderCharacters();
  const inst=characterInstances.find(i=>i.isPlayer)||characterInstances[0];
  activeCharInstance=inst;
  player.instId=inst.id;
  player.x=inst.x;player.z=inst.z;
  player.y=groundHeightAt(inst.x,inst.z,inst.floor||0);
  player.vy=0;player.grounded=true;player.yaw=inst.ry||0;player.anim='idle';player.phase=0;
  savedCam={pos:camera.position.clone(),target:controls.target.clone()};
  controls.enabled=false;
  camYaw=Math.PI*0.75;camPitch=0.45;camDist=9;
  updateChaseCamera(1);
  if(hud){hud.hidden=false;hud.querySelector('.hud-name').textContent=(characters.find(c=>c.id===inst.charId)||{}).name||'Character';}
  canvas.focus();
  hintEl.textContent='Playing - WASD move, Shift sprint, Space jump, drag to look, Esc to stop';
}

function exitPlayMode(){
  // persist final position
  const inst=characterInstances.find(i=>i.id===player.instId);
  if(inst){inst.x=Math.round(player.x*100)/100;inst.z=Math.round(player.z*100)/100;inst.ry=player.yaw;}
  activeCharInstance=null;
  controls.enabled=true;
  if(savedCam){camera.position.copy(savedCam.pos);controls.target.copy(savedCam.target);controls.update();savedCam=null;}
  if(hud)hud.hidden=true;
  renderCharacters();
  renderCharInstances();
  hintEl.textContent='Stopped';
}

function findSpawn(){
  const cells=floors[currentFloor].cells;
  let best=null;
  cells.forEach((_,k)=>{if(best)return;const[r,c]=k.split(',').map(Number);best={x:c,z:r};});
  return best||{x:0,z:0};
}

/* mouse look while playing */
let looking=false,lookX=0,lookY=0;
canvas.addEventListener('mousedown',e=>{if(!isPlaying)return;looking=true;lookX=e.clientX;lookY=e.clientY;});
window.addEventListener('mousemove',e=>{
  if(!looking||!isPlaying)return;
  camYaw-=(e.clientX-lookX)*0.006;
  camPitch=Math.max(0.08,Math.min(1.3,camPitch+(e.clientY-lookY)*0.004));
  lookX=e.clientX;lookY=e.clientY;
});
window.addEventListener('mouseup',()=>{looking=false;});
canvas.addEventListener('wheel',e=>{
  if(!isPlaying)return;
  e.preventDefault();
  camDist=Math.max(3,Math.min(24,camDist+e.deltaY*0.01));
},{passive:false});

function updateChaseCamera(lerp){
  const rec=charObjs.get(player.instId);
  const hx=player.x,hy=player.y+1.2,hz=player.z;
  const off=new THREE.Vector3(
    Math.sin(camYaw)*Math.cos(camPitch)*camDist,
    Math.sin(camPitch)*camDist,
    Math.cos(camYaw)*Math.cos(camPitch)*camDist);
  const want=new THREE.Vector3(hx+off.x,hy+off.y,hz+off.z);
  camera.position.lerp(want,lerp);
  controls.target.lerp(new THREE.Vector3(hx,hy,hz),lerp);
  camera.lookAt(hx,hy,hz);
  if(rec)rec.group.visible=true;
}

function getCharPhysics(char){
  return{
    gravity:char.gravity||22,
    jumpHeight:char.jumpHeight||8.4,
    walkSpeed:char.walkSpeed||4.2,
    runSpeed:char.runSpeed||7.6
  };
}

const GRAVITY=22,JUMP_V=8.4,WALK_SPEED=4.2,RUN_SPEED=7.6,STEP_UP=1.05;

function updatePlayer(dt){
  const rec=charObjs.get(player.instId);
  const phys=rec&&rec.char?getCharPhysics(rec.char):{gravity:GRAVITY,jumpHeight:JUMP_V,walkSpeed:WALK_SPEED,runSpeed:RUN_SPEED};
  const fwd=new THREE.Vector3(-Math.sin(camYaw),0,-Math.cos(camYaw));
  const right=new THREE.Vector3(-fwd.z,0,fwd.x);
  const dir=new THREE.Vector3();
  if(keys['KeyW']||keys['ArrowUp'])dir.add(fwd);
  if(keys['KeyS']||keys['ArrowDown'])dir.sub(fwd);
  if(keys['KeyD']||keys['ArrowRight'])dir.add(right);
  if(keys['KeyA']||keys['ArrowLeft'])dir.sub(right);
  const moving=dir.lengthSq()>0.0001;
  const sprint=!!(keys['ShiftLeft']||keys['ShiftRight']);
  if(moving){
    dir.normalize();
    const speed=(sprint?phys.runSpeed:phys.walkSpeed)*dt;
    const nx=player.x+dir.x*speed,nz=player.z+dir.z*speed;
    // block walking into walls that are too high to step onto
    const gh=groundHeightAt(nx,nz,floors.length-1);
    if(gh-player.y<=STEP_UP||!player.grounded){player.x=nx;player.z=nz;}
    const targetYaw=Math.atan2(dir.x,dir.z);
    let d=targetYaw-player.yaw;
    while(d>Math.PI)d-=Math.PI*2;while(d<-Math.PI)d+=Math.PI*2;
    player.yaw+=d*Math.min(1,dt*12);
  }
  // jump + gravity
  if((keys['Space'])&&player.grounded){player.vy=phys.jumpHeight;player.grounded=false;}
  player.vy-=phys.gravity*dt;
  player.y+=player.vy*dt;
  const ground=groundHeightAt(player.x,player.z,floors.length-1);
  if(player.y<=ground){player.y=ground;player.vy=0;player.grounded=true;}
  else player.grounded=false;

  // animation state
  const state=!player.grounded?'jump':(moving?(sprint?'run':'walk'):'idle');
  if(!hotkeyOverrideState){
    if(state!==player.anim){player.anim=state;applyCharAnimation(rec,state);}
  }

  if(rec){
    const off=charGroupOffsets.get(rec.char&&rec.char.id)||{cx:0,cz:0};
    rec.group.position.set(player.x-off.cx,player.y,player.z-off.cz);
    rec.group.rotation.y=player.yaw;
    if(rec.limbs&&!hotkeyOverrideState)animateLimbs(rec,state,dt,sprint);
  }
}

function animateLimbs(rec,state,dt,sprint){
  const L=rec.limbs;
  if(state==='walk'||state==='run'){
    player.phase+=dt*(state==='run'?15:9);
    const s=Math.sin(player.phase)*(state==='run'?0.9:0.55);
    L.legL.rotation.x=s;L.legR.rotation.x=-s;
    L.armL.rotation.x=-s;L.armR.rotation.x=s;
  }else if(state==='jump'){
    L.legL.rotation.x=-0.5;L.legR.rotation.x=0.3;
    L.armL.rotation.x=-2.0;L.armR.rotation.x=-2.0;
  }else{
    player.phase+=dt*2;
    const b=Math.sin(player.phase)*0.06;
    L.legL.rotation.x=0;L.legR.rotation.x=0;
    L.armL.rotation.x=b;L.armR.rotation.x=-b;
  }
}

function applyCharAnimation(rec,state){
  if(!rec||!rec.mixer)return;
  const next=rec.actions[state]||rec.actions[state==='run'?'walk':'idle']||rec.actions.idle;
  if(!next)return;
  for(const k in rec.actions){const a=rec.actions[k];if(a!==next)a.fadeOut(0.2);}
  next.reset().fadeIn(0.2).play();
}

/* ==================== RENDER LOOP ==================== */
function resizeAll(){resize();resizeBuilder();fitViewport();}
function setupResizeHandle(){
  const handle=document.getElementById('resize-handle');
  const gridPanel=document.querySelector('.grid-panel');
  const viewPanel=document.querySelector('.view-panel');
  if(!handle||!gridPanel||!viewPanel)return;
  let dragging=false,startX=0,startGridWidth=0;
  handle.addEventListener('mousedown',e=>{
    dragging=true;startX=e.clientX;startGridWidth=gridPanel.getBoundingClientRect().width;
    document.body.style.cursor='col-resize';handle.style.background='var(--accent)';
    e.preventDefault();
  });
  window.addEventListener('mousemove',e=>{
    if(!dragging)return;
    const dx=e.clientX-startX;
    const newGridWidth=Math.max(300,startGridWidth+dx);
    const containerWidth=gridPanel.parentElement.clientWidth;
    const maxGridWidth=containerWidth-306;
    gridPanel.style.flex='0 0 '+Math.min(newGridWidth,maxGridWidth)+'px';
    viewPanel.style.flex='1';
    fitViewport();
  });
  window.addEventListener('mouseup',()=>{
    if(dragging){dragging=false;document.body.style.cursor='';handle.style.background='';}
  });
}
setupResizeHandle();
function tick(){
  requestAnimationFrame(tick);
  const dt=Math.min(clock.getDelta(),0.05);
  if(isPlaying){
    updatePlayer(dt);
    for(const o of charObjs.values())if(o.mixer)o.mixer.update(dt);
    for(const m of mixers)m.update(dt);
    updateChaseCamera(0.18);
  }else{
    controls.update();
  }
  renderer.render(scene,camera);
  if(builderActive){builderOrbit.update();builderRenderer.render(builderScene,builderCamera);}
}
document.getElementById('btn-play').addEventListener('click',()=>setPlaying(!isPlaying));

/* ==================== CHARACTER MANAGER ==================== */
const charModal=document.getElementById('char-manager-modal');
const charList=document.getElementById('char-list');
const charImport=document.getElementById('char-import');
const charClose=document.getElementById('char-close');
const charPlacer=null;
const charInstanceList=document.getElementById('char-instance-list');
let selectedCharId=null;
let charToPlace=null;
let previewRenderer=null,previewScene=null,previewCamera=null,previewAnimId=null;
let previewMixer=null,previewActions={},previewAnimState='idle',previewAnimPlaying=false;
let previewRO=null;
let previewControls=null;

function makeBasicChar(name){
  const palette=['#e0603a','#3aa0e0','#7bd06a','#c56ad0','#e0c43a','#e05a8a'];
  return{id:crypto.randomUUID().slice(0,8),name:name||('Hero '+(characters.length+1)),
    color:palette[characters.length%palette.length],vertices:null,normals:null,animations:null,
    hotkeys:{},customAnims:[]};
}

function openCharManager(){
  cancelPlacement();
  renderCharList();renderCharInstances();
  charModal.hidden=false;
  startCharPreview();
}
function closeCharManager(){charModal.hidden=true;cancelPlacement();stopCharPreview();}
charClose.addEventListener('click',closeCharManager);
charModal.addEventListener('click',e=>{if(e.target===charModal)closeCharManager();});
document.getElementById('btn-characters').addEventListener('click',openCharManager);

document.getElementById('char-new-btn').addEventListener('click',()=>{
  const nm=prompt('Character name:','Hero '+(characters.length+1));
  if(nm===null)return;
  const c=makeBasicChar(nm.trim()||undefined);
  characters.push(c);selectedCharId=c.id;isDirty=true;
  renderCharList();
});

document.getElementById('char-place-btn').addEventListener('click',()=>{
  if(charToPlace){cancelPlacement();return;}
  if(!selectedCharId){
    if(!characters.length)return alert('Create or import a character first.');
    selectedCharId=characters[0].id;renderCharList();
  }
  charToPlace=selectedCharId;
  charModal.hidden=true; // let the user reach the grid
  updateCharPlaceBtn();
  gridWrap.classList.add('placing');
  hintEl.textContent='Click a grid cell to place the character (Esc to cancel)';
});
function cancelPlacement(){
  if(!charToPlace)return;
  charToPlace=null;
  gridWrap.classList.remove('placing');
  updateCharPlaceBtn();
  hintEl.textContent='Placement cancelled';
}
function startCharPreview(){
  const canvas=document.getElementById('char-preview-canvas');
  if(!canvas)return;
  const wrap=document.querySelector('.char-fs-preview-wrap');
  if(!wrap)return;
  const w=wrap.clientWidth||400,h=wrap.clientHeight||400;
  previewRenderer=new THREE.WebGLRenderer({canvas,antialias:true});
  previewRenderer.setSize(w,h);
  previewRenderer.setPixelRatio(Math.min(window.devicePixelRatio,2));
  previewRenderer.setClearColor(0x0a0e14,1);
  previewScene=new THREE.Scene();
  previewCamera=new THREE.PerspectiveCamera(45,w/h,0.1,100);
  previewCamera.position.set(0,1.2,2.5);
  previewControls=new OrbitControls(previewCamera,canvas);
  previewControls.target.set(0,0.8,0);
  previewControls.enableDamping=true;
  previewControls.dampingFactor=0.08;
  previewControls.minDistance=1;
  previewControls.maxDistance=8;
  previewControls.maxPolarAngle=Math.PI*0.85;
  const light=new THREE.DirectionalLight(0xffffff,1.2);
  light.position.set(2,3,2);previewScene.add(light);
  const ambient=new THREE.AmbientLight(0x404060,0.6);
  previewScene.add(ambient);
  const grid=new THREE.GridHelper(2,4,0x333355,0x222244);
  grid.position.y=0;previewScene.add(grid);
  renderCharPreviewModel();
  setupPreviewAnimControls();
  function onResize(){
    if(!previewRenderer||!wrap)return;
    const rw=wrap.clientWidth,rh=wrap.clientHeight;
    if(rw>0&&rh>0){
      previewRenderer.setSize(rw,rh);
      previewCamera.aspect=rw/rh;
      previewCamera.updateProjectionMatrix();
    }
  }
  const ro=new ResizeObserver(onResize);
  ro.observe(wrap);
  previewRO=ro;
  function animate(){
    previewAnimId=requestAnimationFrame(animate);
    try{
      if(previewControls)previewControls.update();
      if(previewMixer&&previewAnimPlaying)previewMixer.update(1/60);
    }catch(e){console.error('Preview mixer update error:',e);previewAnimPlaying=false;}
    previewRenderer.render(previewScene,previewCamera);
  }
  animate();
}
function stopCharPreview(){
  if(previewRO){previewRO.disconnect();previewRO=null;}
  if(previewControls){previewControls.dispose();previewControls=null;}
  if(previewAnimId){cancelAnimationFrame(previewAnimId);previewAnimId=null;}
  if(previewMixer){previewMixer.stopAllAction();previewMixer=null;}
  previewActions={};
  previewAnimState='idle';
  previewAnimPlaying=false;
  if(previewRenderer){previewRenderer.dispose();previewRenderer=null;}
  if(previewScene){previewScene.clear();previewScene=null;}
  previewCamera=null;
  const hint=document.getElementById('char-preview-hint');
  if(hint)hint.style.display='block';
}
function renderCharPreviewModel(){
  if(!previewScene||!selectedCharId)return;
  const hint=document.getElementById('char-preview-hint');
  if(hint)hint.style.display='none';
  if(previewMixer){previewMixer.stopAllAction();previewMixer=null;}
  previewActions={};
  while(previewScene.children.length>3)previewScene.remove(previewScene.children[3]);
  const char=characters.find(c=>c.id===selectedCharId);
  if(!char)return;
  let g,mesh=null,animMesh=null;
  // Use the full imported group with skeleton if available
  if(charImportedGroups.has(selectedCharId)){
    const src=charImportedGroups.get(selectedCharId);
    g=cloneSkinnedGroup(src);
    g.traverse(child=>{
      if(child.isSkinnedMesh&&!animMesh){
        animMesh=child;
        child.visible=true;
        if(child.material)child.material.needsUpdate=true;
      }
      if(child.isMesh&&!mesh){
        mesh=child;
        child.visible=true;
        if(child.material)child.material.needsUpdate=true;
      }
    });
  }else if(char.vertices&&char.vertices.length){
    const geo=new THREE.BufferGeometry();
    geo.setAttribute('position',new THREE.Float32BufferAttribute(char.vertices,3));
    if(char.normals&&char.normals.length)geo.setAttribute('normal',new THREE.Float32BufferAttribute(char.normals,3));
    else geo.computeVertexNormals();
    mesh=new THREE.Mesh(geo,charMaterial(char.color||'#ffffff'));
    mesh.scale.setScalar(char.scale||1.6);
    mesh.castShadow=true;g=mesh;
  }else{
    const built=buildBasicCharacter(char.color||'#e0603a');
    g=built.group;mesh=null;
  }
  previewScene.add(g);
  if(charImportedGroups.has(selectedCharId)){
    const off=charGroupOffsets.get(selectedCharId)||{cx:0,cz:0};
    g.position.set(-off.cx,0,-off.cz);
  }
  let targetMesh=animMesh||mesh;
  if(targetMesh){
    if(targetMesh.material)targetMesh.material.needsUpdate=true;
    targetMesh.visible=true;
    targetMesh.traverse(child=>{
      if(child.isMesh){child.visible=true;if(child.material)child.material.needsUpdate=true;}
    });
  }
  if(targetMesh&&char.animations){
    previewMixer=new THREE.AnimationMixer(targetMesh);
    for(const state in char.animations){
      const clips=char.animations[state]||[];
      if(!clips.length)continue;
      try{previewActions[state]=previewMixer.clipAction(parseClipFromJSON(clips[0]));}catch(e){console.error('Failed to load animation:',state,e);}
    }
    if(char.customAnims)for(const anim of char.customAnims){
      if(anim.clips&&anim.clips.length){
        try{previewActions[anim.name]=previewMixer.clipAction(parseClipFromJSON(anim.clips[0]));}catch(e){}
      }
    }
    updatePreviewAnimButtons();
  }else{
    updatePreviewAnimButtons();
  }
  if(previewAnimPlaying)playPreviewAnimation(previewAnimState);
}
function setupPreviewAnimControls(){
  const animBtns=document.querySelectorAll('.anim-btn');
  animBtns.forEach(btn=>{
    btn.onclick=()=>{
      const state=btn.dataset.state;
      if(state)setPreviewAnimationState(state);
    };
  });
  const playBtn=document.getElementById('anim-play');
  const stopBtn=document.getElementById('anim-stop');
  if(playBtn)playBtn.onclick=()=>{if(previewAnimPlaying)stopPreviewAnimation();else playPreviewAnimation(previewAnimState);};
  if(stopBtn)stopBtn.onclick=()=>{stopPreviewAnimation();};
}
function updatePreviewAnimButtons(){
  const char=characters.find(c=>c.id===selectedCharId);
  const hasAnims=char&&char.animations&&Object.keys(char.animations).length>0;
  document.querySelectorAll('.anim-btn').forEach(btn=>{
    const state=btn.dataset.state;
    const available=hasAnims&&previewActions[state];
    btn.classList.toggle('has-anim', available);
    btn.classList.toggle('active', state===previewAnimState);
  });
  const playBtn=document.getElementById('anim-play');
  const stopBtn=document.getElementById('anim-stop');
  // Never disable play/stop - always keep them clickable
  if(playBtn)playBtn.textContent=previewAnimPlaying?'⏸ Pause':'▶ Play';
}
function playPreviewAnimation(state){
  if(!previewMixer)return;
  if(!previewActions[state])return;
  try{
    for(const k in previewActions){const a=previewActions[k];if(a!==previewActions[state])a.fadeOut(0.2);}
    previewActions[state].reset().fadeIn(0.2).play();
    previewAnimState=state;
    previewAnimPlaying=true;
  }catch(e){console.error('Animation play error:',e);}
  updatePreviewAnimButtons();
}
function stopPreviewAnimation(){
  if(!previewMixer)return;
  for(const k in previewActions)previewActions[k].fadeOut(0.2);
  previewAnimPlaying=false;
  updatePreviewAnimButtons();
}
function setPreviewAnimationState(state){
  if(!previewMixer||!previewActions[state])return;
  previewAnimState=state;
  if(previewAnimPlaying)playPreviewAnimation(state);
  else updatePreviewAnimButtons();
}
function updateCharPlaceBtn(){
  const b=document.getElementById('char-place-btn');
  if(charToPlace){b.textContent='Cancel Placement';b.classList.add('active');}
  else{b.textContent='Place on Map';b.classList.remove('active');}
}

gridWrap.addEventListener('click',e=>{
  if(!charToPlace||isPlaying)return;
  const rect=gridEl.getBoundingClientRect();
  const cellX=Math.floor((e.clientX-rect.left)/CELL_PX);
  const cellY=Math.floor((e.clientY-rect.top)/CELL_PX);
  if(cellX<0||cellX>=VIEWPORT_COLS||cellY<0||cellY>=VIEWPORT_ROWS)return;
  const worldR=panY+cellY,worldC=panX+cellX;
  const id=charToPlace;
  characterInstances.push({id:crypto.randomUUID().slice(0,8),charId:id,x:worldC,y:0,z:worldR,ry:0,floor:currentFloor,
    isPlayer:characterInstances.length===0});
  charToPlace=null;gridWrap.classList.remove('placing');updateCharPlaceBtn();
  isDirty=true;
  renderCharacters();renderCharInstances();
  charModal.hidden=false;
  hintEl.textContent='Character placed - press Play to control it';
},true);

function renderCharList(){
  charList.innerHTML='';
  if(!characters.length){
    const empty=document.createElement('div');empty.className='char-empty';
    empty.textContent='No characters yet. Create a basic one or import a model.';
    charList.appendChild(empty);return;
  }
  for(const char of characters){
    const item=document.createElement('div');item.className='char-item'+(char.id===selectedCharId?' selected':'');
    item.dataset.key=char.id;
    const sw=document.createElement('div');sw.className='char-item-swatch';
    sw.style.background=char.color||'#888';
    sw.textContent=char.vertices?'\uD83D\uDCE6':'\uD83E\uDDCD';
    const info=document.createElement('div');info.className='char-item-info';
    const nm=document.createElement('div');nm.className='char-item-name';nm.textContent=char.name;
    const desc=document.createElement('div');desc.className='char-item-desc';
    const animCount=char.animations?Object.keys(char.animations).length:0;
    desc.textContent=char.vertices?('imported \u00b7 '+animCount+' anim state'+(animCount!==1?'s':'')):'basic rig \u00b7 walk/run/jump';
    info.append(nm,desc);
    const actions=document.createElement('div');actions.className='char-item-actions';
    const col=document.createElement('input');col.type='color';col.value=char.color||'#ffffff';col.title='Color';
    col.addEventListener('click',e=>e.stopPropagation());
    col.addEventListener('input',()=>{char.color=col.value;sw.style.background=col.value;isDirty=true;renderCharacters();});
    const ren=document.createElement('button');ren.textContent='Rename';
    ren.addEventListener('click',e=>{e.stopPropagation();const n=prompt('Name:',char.name);if(n){char.name=n;isDirty=true;renderCharList();renderCharInstances();}});
    const del=document.createElement('button');del.textContent='Del';
    del.addEventListener('click',e=>{
      e.stopPropagation();
      if(!confirm('Delete character '+char.name+'?'))return;
      characters=characters.filter(c=>c.id!==char.id);
      characterInstances=characterInstances.filter(i=>i.charId!==char.id);
      if(selectedCharId===char.id)selectedCharId=null;
      isDirty=true;renderCharList();renderCharInstances();renderCharacters();
    });
    actions.append(col,ren,del);
    item.append(sw,info,actions);
    item.addEventListener('click',()=>selectChar(char.id));
    charList.appendChild(item);
  }
}
function selectChar(id){
  selectedCharId=id;
  previewAnimState='idle';
  previewAnimPlaying=false;
  document.querySelectorAll('#char-list .char-item').forEach(i=>i.classList.toggle('selected',i.dataset.key===id));
  renderCharPreviewModel();
  updateAnimAssignUI();
  updateCharPropsUI();
  renderHotkeyList();
  renderCustomAnimList();
}

function renderCharInstances(){
  charInstanceList.innerHTML='';
  if(charPlacer) charPlacer.hidden=false;
  if(!characterInstances.length){
    const empty=document.createElement('div');empty.className='char-empty';
    empty.textContent='Nothing placed yet. Select a character and use "Place on Map".';
    charInstanceList.appendChild(empty);
    renderGridCharMarkers();return;
  }
  for(const inst of characterInstances){
    const char=characters.find(c=>c.id===inst.charId);
    const item=document.createElement('div');item.className='char-item'+(inst.isPlayer?' selected':'');
    item.dataset.instId=inst.id;
    const sw=document.createElement('div');sw.className='char-item-swatch';
    sw.style.background=(char&&char.color)||'#888';sw.textContent=inst.isPlayer?'\uD83C\uDFAE':'\uD83D\uDC64';
    const info=document.createElement('div');info.className='char-item-info';
    const nm=document.createElement('div');nm.className='char-item-name';nm.textContent=(char?char.name:'Unknown');
    const desc=document.createElement('div');desc.className='char-item-desc';
    desc.textContent='('+Math.round(inst.x)+', '+Math.round(inst.z)+') \u00b7 Floor '+((inst.floor||0)+1)+(inst.isPlayer?' \u00b7 player':'');
    info.append(nm,desc);
    const actions=document.createElement('div');actions.className='char-item-actions';
    const ctrl=document.createElement('button');ctrl.textContent=inst.isPlayer?'Playing':'Control';
    ctrl.addEventListener('click',()=>{characterInstances.forEach(i=>i.isPlayer=false);inst.isPlayer=true;isDirty=true;renderCharInstances();});
    const del=document.createElement('button');del.textContent='Remove';
    del.addEventListener('click',()=>{
      characterInstances=characterInstances.filter(i=>i!==inst);
      if(!characterInstances.some(i=>i.isPlayer)&&characterInstances.length)characterInstances[0].isPlayer=true;
      isDirty=true;renderCharInstances();renderCharacters();
    });
    actions.append(ctrl,del);
    item.append(sw,info,actions);
    charInstanceList.appendChild(item);
  }
  renderGridCharMarkers();
}

/* 2D grid markers so placed characters are visible in the top-down view */
function renderGridCharMarkers(){
  const cells=gridEl.children;
  for(let i=0;i<cells.length;i++)if(cells[i].firstChild)cells[i].textContent='';
  for(const inst of characterInstances){
    if((inst.floor||0)!==currentFloor)continue;
    const vc=Math.round(inst.x)-panX,vr=Math.round(inst.z)-panY;
    if(vc<0||vc>=VIEWPORT_COLS||vr<0||vr>=VIEWPORT_ROWS)continue;
    const el=cells[vr*VIEWPORT_COLS+vc];
    if(el){const d=document.createElement('span');d.className='cell-char';d.textContent=inst.isPlayer?'\u25C9':'\u25CF';el.appendChild(d);}
  }
}
const _renderGrid=renderGrid;
renderGrid=function(){_renderGrid();renderGridCharMarkers();};

/* ==================== CHARACTER IMPORT ==================== */
const charLoaderGLTF=new GLTFLoader(),charLoaderFBX=new FBXLoader(),charLoaderOBJ=new OBJLoader();
charImport.addEventListener('change',e=>{
  const file=e.target.files[0];if(!file){charImport.value='';return;}
  const ext=file.name.split('.').pop().toLowerCase();
  const reader=new FileReader();
  reader.onload=()=>{
    const data=reader.result;let promise;
    try{
      if(ext==='glb'||ext==='gltf')promise=charLoaderGLTF.parseAsync(data,'');
      else if(ext==='fbx')promise=Promise.resolve(charLoaderFBX.parse(data,''));
      else if(ext==='obj')promise=Promise.resolve(charLoaderOBJ.parse(new TextDecoder().decode(data)));
      else{alert('Unsupported format. Use FBX, GLB, GLTF or OBJ.');charImport.value='';return;}
    }catch(err){alert('Failed to read model: '+err.message);charImport.value='';return;}
    promise.then(result=>{
      const obj=result.scene||result;
      const pos=[],norm=[];
      obj.traverse(child=>{if(child.isMesh||child.isSkinnedMesh){const g=child.geometry.clone();child.updateMatrixWorld(true);g.applyMatrix4(child.matrixWorld);
        const pAttr=g.getAttribute('position'),nAttr=g.getAttribute('normal');
        for(let i=0;i<pAttr.count;i++){pos.push(pAttr.getX(i),pAttr.getY(i),pAttr.getZ(i));if(nAttr)norm.push(nAttr.getX(i),nAttr.getY(i),nAttr.getZ(i));}}});
      if(!pos.length){alert('No mesh data found in that file.');charImport.value='';return;}
      const geo=new THREE.BufferGeometry();geo.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
      if(norm.length)geo.setAttribute('normal',new THREE.Float32BufferAttribute(norm,3));else geo.computeVertexNormals();
      geo.computeBoundingBox();const bb=geo.boundingBox;
      const sc=1.0/Math.max(bb.max.x-bb.min.x,bb.max.y-bb.min.y,bb.max.z-bb.min.z,0.01);geo.scale(sc,sc,sc);
      geo.translate(-(bb.min.x+bb.max.x)/2*sc,-bb.min.y*sc,-(bb.min.z+bb.max.z)/2*sc);
      const vertices=Array.from(geo.getAttribute('position').array),normals=Array.from(geo.getAttribute('normal').array);
      let animations=null;
      if(result.animations&&result.animations.length){
        animations={};
        for(const clip of result.animations){
          const name=(clip.name||'clip').toLowerCase();
          let state='idle';
          if(name.includes('run')||name.includes('sprint'))state='run';
          else if(name.includes('walk'))state='walk';
          else if(name.includes('jump'))state='jump';
          if(!animations[state])animations[state]=[];
          animations[state].push(clip.toJSON());
        }
        if(!animations.idle)animations.idle=[result.animations[0].toJSON()];
      }
      const nm=prompt('Character name:',file.name.split('.')[0]);
      if(nm===null){charImport.value='';return;}
      const char={id:crypto.randomUUID().slice(0,8),name:nm.trim()||file.name,color:'#ffffff',
        vertices,normals,animations,scale:1.6,rigScale:1.0,walkSpeed:4.2,runSpeed:7.6,jumpHeight:8.4,gravity:22,
        hotkeys:{},customAnims:[]};
      characters.push(char);selectedCharId=char.id;isDirty=true;
      const off=normalizeImportedGroup(obj,char.rigScale);
      charImportedGroups.set(char.id,obj);
      if(off)charGroupOffsets.set(char.id,off);
      saveCharModel(char.id,data,ext);
      renderCharList();
      charImport.value='';
    }).catch(err=>{console.error(err);alert('Failed: '+err.message);charImport.value='';});
  };
  reader.readAsArrayBuffer(file);
});

window.placeCharacter=(charId,x,z,floor)=>{
  characterInstances.push({id:crypto.randomUUID().slice(0,8),charId,x,y:0,z,ry:0,floor:floor||0});
  renderCharInstances();renderCharacters();isDirty=true;
};

function updateAnimAssignUI(){
  const char=characters.find(c=>c.id===selectedCharId);
  if(!char)return;
  const states=['idle','walk','run','jump'];
  for(const state of states){
    const status=document.querySelector('.anim-status[data-state="'+state+'"]');
    if(status){
      if(char.animations&&char.animations[state]&&char.animations[state].length>0){
        const names=char.animations[state].map(c=>c.name||'clip').join(', ');
        status.textContent=names;
        status.style.color='var(--success)';
      }else{
        status.textContent='none';
        status.style.color='var(--muted)';
      }
    }
  }
}

function updateCharPropsUI(){
  const char=characters.find(c=>c.id===selectedCharId);
  if(!char)return;
  if(!char.rigScale)char.rigScale=1.0;
  if(!char.walkSpeed)char.walkSpeed=4.2;
  if(!char.runSpeed)char.runSpeed=7.6;
  if(!char.jumpHeight)char.jumpHeight=8.4;
  if(!char.gravity)char.gravity=22;
  const map={rigScale:'prop-rigScale',walkSpeed:'prop-walkSpeed',runSpeed:'prop-runSpeed',jumpHeight:'prop-jumpHeight',gravity:'prop-gravity'};
  for(const[key,id]of Object.entries(map)){
    const el=document.getElementById(id);
    if(el)el.value=char[key];
  }
}

document.querySelectorAll('.prop-input').forEach(input=>{
  input.addEventListener('change',()=>{
    const char=characters.find(c=>c.id===selectedCharId);
    if(!char)return;
    const key=input.id.replace('prop-','');
    char[key]=parseFloat(input.value)||char[key];
    isDirty=true;
    if(key==='rigScale'){
      const src=charImportedGroups.get(char.id);
      if(src){
        const off=normalizeImportedGroup(src,char.rigScale);
        if(off)charGroupOffsets.set(char.id,off);
        src.updateMatrixWorld(true);
        renderCharacters();
        renderCharPreviewModel();
      }
    }
  });
});

const animLoaderGLTF=new GLTFLoader(),animLoaderFBX=new FBXLoader();

document.querySelectorAll('.anim-import-state').forEach(input=>{
  input.addEventListener('change',e=>{
    const file=e.target.files[0];if(!file){input.value='';return;}
    const state=input.dataset.state;
    const ext=file.name.split('.').pop().toLowerCase();
    const reader=new FileReader();
    reader.onload=()=>{
      const data=reader.result;let promise;
      try{
        if(ext==='glb'||ext==='gltf')promise=animLoaderGLTF.parseAsync(data,'');
        else if(ext==='fbx')promise=Promise.resolve(animLoaderFBX.parse(data,''));
        else{alert('Unsupported format. Use FBX, GLB, or GLTF for animations.');input.value='';return;}
      }catch(err){alert('Failed to read animations: '+err.message);input.value='';return;}
      promise.then(result=>{
        if(!result.animations||!result.animations.length){alert('No animations found in that file.');input.value='';return;}
        if(!selectedCharId){alert('Select a character first.');input.value='';return;}
        const char=characters.find(c=>c.id===selectedCharId);
        if(!char){input.value='';return;}
        if(!char.animations)char.animations={};
        char.animations[state]=result.animations.map(clip=>clip.toJSON());
        isDirty=true;
        updateAnimAssignUI();
        renderCharPreviewModel();
        input.value='';
      }).catch(err=>{console.error(err);alert('Failed: '+err.message);input.value='';});
    };
    reader.readAsArrayBuffer(file);
  });
});

initBuilder();setupTools();renderMapList();restoreImportedGroups().then(()=>renderCharList());tick();

/* ==================== CUSTOM ANIMATION IMPORT ==================== */
document.getElementById('char-custom-anim-import').addEventListener('change',function(e){
  const file=e.target.files[0];if(!file){this.value='';return;}
  if(!selectedCharId){alert('Select a character first.');this.value='';return;}
  const char=characters.find(c=>c.id===selectedCharId);if(!char){this.value='';return;}
  if(!char.customAnims)char.customAnims=[];
  const ext=file.name.split('.').pop().toLowerCase();
  const reader=new FileReader();
  reader.onload=()=>{
    const data=reader.result;let promise;
    try{
      if(ext==='glb'||ext==='gltf')promise=animLoaderGLTF.parseAsync(data,'');
      else if(ext==='fbx')promise=Promise.resolve(animLoaderFBX.parse(data,''));
      else{alert('Unsupported format.');this.value='';return;}
    }catch(err){alert('Failed: '+err.message);this.value='';return;}
    promise.then(result=>{
      if(!result.animations||!result.animations.length){alert('No animations found.');this.value='';return;}
      const clips=result.animations.map(clip=>clip.toJSON());
      const name=prompt('Animation name:',file.name.split('.')[0])||file.name.split('.')[0];
      char.customAnims.push({name,clips});
      isDirty=true;
      renderCustomAnimList();
      this.value='';
    }).catch(err=>{console.error(err);alert('Failed: '+err.message);this.value='';});
  };
  reader.readAsArrayBuffer(file);
});

function renderCustomAnimList(){
  const list=document.getElementById('char-custom-anim-list');
  const status=document.getElementById('char-custom-anim-status');
  if(!list)return;
  list.innerHTML='';
  const char=characters.find(c=>c.id===selectedCharId);
  if(!char||!char.customAnims||!char.customAnims.length){
    if(status)status.textContent='none';
    return;
  }
  if(status)status.textContent=char.customAnims.length+' custom';
  for(let i=0;i<char.customAnims.length;i++){
    const anim=char.customAnims[i];
    const row=document.createElement('div');row.className='char-fs-hotkey-row';
    const name=document.createElement('span');name.style.cssText='flex:1;color:var(--text)';name.textContent=anim.name;
    const del=document.createElement('button');del.className='char-fs-hotkey-del';del.textContent='\u2715';
    del.addEventListener('click',()=>{char.customAnims.splice(i,1);isDirty=true;renderCustomAnimList();});
    row.append(name,del);
    list.appendChild(row);
  }
}

/* ==================== HOTKEY SYSTEM ==================== */
let activeHotkeyRecording=null;
let hotkeyOverrideState=null;
let hotkeyOverrideTimer=null;

function renderHotkeyList(){
  const list=document.getElementById('char-hotkey-list');
  if(!list)return;
  list.innerHTML='';
  const char=characters.find(c=>c.id===selectedCharId);
  if(!char)return;
  if(!char.hotkeys)char.hotkeys={};
  const states=['idle','walk','run','jump'];
  const allAnimNames=[...states];
  if(char.customAnims)for(const a of char.customAnims)allAnimNames.push(a.name);

  for(const[keyCode,config] of Object.entries(char.hotkeys)){
    const row=document.createElement('div');row.className='char-fs-hotkey-row';
    const keyBtn=document.createElement('button');keyBtn.className='char-fs-hotkey-key';
    keyBtn.textContent=config.display||keyCode;
    keyBtn.addEventListener('click',()=>{
      if(activeHotkeyRecording===keyCode){activeHotkeyRecording=null;renderHotkeyList();return;}
      activeHotkeyRecording=keyBtn;
      keyBtn.classList.add('recording');
      keyBtn.textContent='Press key...';
      const handler=(ev)=>{
        ev.preventDefault();ev.stopPropagation();
        if(activeHotkeyRecording){
          char.hotkeys[keyCode]={...config,keyCode:ev.code,display:ev.key.toUpperCase()};
          activeHotkeyRecording=null;
          document.removeEventListener('keydown',handler,true);
          isDirty=true;
          renderHotkeyList();
        }
      };
      document.addEventListener('keydown',handler,true);
    });
    const animSel=document.createElement('select');animSel.className='char-fs-hotkey-anim';
    for(const name of allAnimNames){
      const opt=document.createElement('option');opt.value=name;opt.textContent=name;
      if(name===config.anim)opt.selected=true;
      animSel.appendChild(opt);
    }
    animSel.addEventListener('change',()=>{char.hotkeys[keyCode]={...config,anim:animSel.value};isDirty=true;});
    const loopLabel=document.createElement('label');loopLabel.className='char-fs-hotkey-loop';
    const loopCb=document.createElement('input');loopCb.type='checkbox';loopCb.checked=!!config.loop;
    loopCb.addEventListener('change',()=>{char.hotkeys[keyCode]={...config,loop:loopCb.checked};isDirty=true;});
    loopLabel.append(loopCb,document.createTextNode('Loop'));
    const del=document.createElement('button');del.className='char-fs-hotkey-del';del.textContent='\u2715';
    del.addEventListener('click',()=>{delete char.hotkeys[keyCode];isDirty=true;renderHotkeyList();});
    row.append(keyBtn,animSel,loopLabel,del);
    list.appendChild(row);
  }
}

document.getElementById('char-add-hotkey').addEventListener('click',()=>{
  const char=characters.find(c=>c.id===selectedCharId);
  if(!char)return;
  if(!char.hotkeys)char.hotkeys={};
  const id='hotkey_'+Date.now();
  char.hotkeys[id]={keyCode:'',display:'Click to set',anim:'idle',loop:false};
  isDirty=true;
  renderHotkeyList();
});

/* ==================== HOTKEY PLAY MODE HANDLERS ==================== */
function _computeAnimState(){
  const moving=!!(keys['KeyW']||keys['KeyS']||keys['KeyA']||keys['KeyD']||keys['ArrowUp']||keys['ArrowDown']||keys['ArrowLeft']||keys['ArrowRight']);
  const sprint=!!(keys['ShiftLeft']||keys['ShiftRight']);
  return !player.grounded?'jump':(moving?(sprint?'run':'walk'):'idle');
}
function handleHotkeysDown(code){
  if(!isPlaying||!player.instId)return;
  const tag=document.activeElement&&document.activeElement.tagName;
  if(tag==='INPUT'||tag==='SELECT'||tag==='TEXTAREA')return;
  const rec=charObjs.get(player.instId);
  if(!rec||!rec.char||!rec.char.hotkeys)return;
  for(const[keyCode,config] of Object.entries(rec.char.hotkeys)){
    if(config.keyCode===code&&rec.actions[config.anim]){
      if(hotkeyOverrideTimer){clearTimeout(hotkeyOverrideTimer);hotkeyOverrideTimer=null;}
      hotkeyOverrideState=rec.char.hotkeys[keyCode];
      for(const k in rec.actions){const a=rec.actions[k];a.fadeOut(0.15);}
      const action=rec.actions[config.anim];
      action.reset().fadeIn(0.15);
      if(config.loop)action.setLoop(THREE.LoopRepeat);
      else action.setLoop(THREE.LoopOnce);
      action.play();
      if(!config.loop){
        action.clampWhenFinished=true;
        const dur=action.getClip().duration*1000;
        hotkeyOverrideTimer=setTimeout(()=>{
          hotkeyOverrideState=null;hotkeyOverrideTimer=null;
          applyCharAnimation(rec,_computeAnimState());
        },dur+100);
      }
      break;
    }
  }
}

function handleHotkeysUp(code){
  if(!isPlaying||!player.instId)return;
  const rec=charObjs.get(player.instId);
  if(!rec||!rec.char||!rec.char.hotkeys)return;
  for(const[keyCode,config] of Object.entries(rec.char.hotkeys)){
    if(config.keyCode===code&&!config.loop&&hotkeyOverrideState){
      if(hotkeyOverrideTimer){clearTimeout(hotkeyOverrideTimer);hotkeyOverrideTimer=null;}
      hotkeyOverrideState=null;
      applyCharAnimation(rec,_computeAnimState());
      break;
    }
  }
}

/* Patch keydown/keyup to fire hotkey handlers */
const _origKeydownHandler=e=>{handleHotkeysDown(e.code);};
const _origKeyupHandler=e=>{handleHotkeysUp(e.code);};
document.addEventListener('keydown',_origKeydownHandler);
document.addEventListener('keyup',_origKeyupHandler);
