import * as T from "./vendor.js";
import {stops,navigation} from "./navigation.js";
import {lightInterior} from "./lighting.js";
import {overview} from "./overview.js";
import {points} from "./device-plan.js";
import {furnish} from "./device-models.js";
import {deviceView} from "./device-view.js";
import {createSplatSystem} from "./splat-fx.js";

const $ = id => document.getElementById(id);
const canvas = document.querySelector("canvas");
const status = $("status");
function exit(){
  const dialog=window.frameElement?.closest("dialog");
  if(dialog) dialog.close();
  else if(window.parent!==window) window.parent.postMessage({type:"homemind-viewer-exit"},location.origin);
  else location.href="/";
}
$("exit").onclick=exit;
$("full").onclick=()=>document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
if(!document.fullscreenEnabled)$("full").hidden=true;
document.addEventListener("keydown",e=>{
  if(e.key==="Escape"&&e.target.tagName==="INPUT"){e.stopPropagation();return}
  if(e.key==="Escape"&&!document.fullscreenElement && e.target.tagName!=="SELECT")exit();
});
$("compass").onclick=()=>{ $("compass").classList.toggle("collapsed"); canvas.focus(); };

async function start(){
  const renderer=new T.WebGLRenderer({canvas,powerPreference:"high-performance",antialias:true});
  renderer.shadowMap.enabled=true;
  renderer.shadowMap.type=T.PCFShadowMap;
  renderer.toneMapping=T.ACESFilmicToneMapping;
  renderer.toneMappingExposure=1.06;
  const scene=new T.Scene(), camera=new T.PerspectiveCamera(56,1,.032,55);
  camera.rotation.order="YXZ";
  const [data,model,sky]=await Promise.all([
    fetch("./interior.json").then(r=>r.json()),
    new T.GLTFLoader().setMeshoptDecoder(T.MeshoptDecoder).loadAsync("./home.glb",e=>{
      if(e.total)status.textContent="载入全屋模型　"+Math.round(100*e.loaded/e.total)+"%";
    }),
    new T.HDRLoader().loadAsync("./garden.hdr")
  ]);
  const furnishings=furnish(scene,points);
  const controls=navigation({...data,blocks:[...data.blocks,...furnishings.blocks]});
  status.textContent="正在准备光照与材质…";
  sky.mapping=T.EquirectangularReflectionMapping;
  scene.environment=sky;scene.background=sky;
  scene.backgroundBlurriness=.042;
  scene.add(model.scene);
  const adjusted=new Set();
  model.scene.traverse(o=>{
    if(!o.isMesh)return;
    const m=o.material,k=m.name.split("@")[0];
    o.castShadow=k!=="Shower glass" && k!=="Window glass";o.receiveShadow=true;
    if(adjusted.has(m))return;
    adjusted.add(m);
    if(k==="Window glass"){m.transparent=true;m.opacity=.041;m.depthWrite=false}
    if(k==="Shower glass"){
      m.transmission=0;m.transparent=true;m.opacity=.18;m.depthWrite=false;
    }
    for(const tex of [m.map,m.roughnessMap,m.normalMap])if(tex)tex.anisotropy=8;
  });
  const updateWindows=await lightInterior(scene,model.scene);
  const hemi=new T.HemisphereLight(0xffeee2,0xd4a373,1);
  const sun=new T.DirectionalLight();
  sun.target.position.set(6.9,1,-4.4);
  sun.castShadow=true;
  const shadow=sun.shadow;
  shadow.mapSize.set(4096,4096);
  Object.assign(shadow.camera,{left:-12,right:12,top:10,bottom:-10,near:.1,far:55});
  shadow.camera.updateProjectionMatrix();
  shadow.bias=-.000065;shadow.normalBias=.007;shadow.radius=2.1;
  shadow.autoUpdate=false;
  scene.add(sun,sun.target,hemi);
  const pool=Array.from({length:7},()=>{
    const light=new T.PointLight();scene.add(light);return light;
  });
  const lights=data.lights;
  let x,y,yaw,pitch,night,dirty=true,whole=false;
  function lightMode(){
    furnishings.showUpper(!whole||$("layer").value!=="cut");
    const i=$("light").selectedIndex;
    const [dx,dy,dz,color,energy]=whole?[.32,1,.49,0xffe6c0,2.82]:[
      [1.27,.31,1,0xffd795,6.8],[.25,1.14,1,0xffefda,6],
      [-.82,.38,-1,0xffb65e,6.9],[.86,.49,1,0x779fea,.22]
    ][i];
    night=i===3;
    splatFx.setNight(night);
    sun.position.copy(sun.target.position).add(new T.Vector3(dx,dy,dz).normalize().multiplyScalar(23));
    sun.color.set(color);sun.intensity=energy;
    shadow.needsUpdate=true;
    scene.environmentIntensity=whole?.19:night?.043:.107;
    scene.backgroundIntensity=night?.035:i===1?2:1.12;
    hemi.intensity=whole?1.72:night?.24:i===1?.99:.64;
    dirty=true;
  }
  function illuminate(){
    // Fade out the last local light before its slot is reassigned.
    updateWindows(x,y,whole?0:$("light").selectedIndex,fine,whole);
    if(whole){
      pool.forEach(light=>{light.intensity=0});
      return;
    }
    const nearby=lights.map(l=>({l,d:Math.hypot(x-l[0],y-l[1])})).sort((a,b)=>a.d-b.d);
    pool.forEach((light,i)=>{
      const {l,d}=nearby[i];
      light.position.set(l[0],l[2],-l[1]);
      light.intensity=l[3]*(l[3]>32?.057:.029)*Math.min(1,(nearby[pool.length].d-d)/.73);
      light.color.setRGB(l[4],l[5],l[6]);light.distance=l[3]>32?5:2.75;
    });
  }
  const mirrors=[];
  // Reflect only inside the two vanity frames and the dressing mirror.
  for(const [mx,my,mz,w,h,a] of [[-1.87,5.39,1.62,.74,.99,Math.PI],
    [-.89,5.39,1.62,.74,.99,Math.PI],[-2.55,4.59,1.19,.8,2.04,Math.PI/2],
    [7.841,6,1.627,.763,.883,-Math.PI/2]]){
    const mirror=new T.Reflector(new T.PlaneGeometry(w,h),{textureWidth:512,textureHeight:512,multisample:0,color:0xbdbdbd});
    mirror.position.set(mx,mz,-my);mirror.rotation.y=a;
    mirrors.push(mirror);scene.add(mirror);
  }
  const mobile=matchMedia("(pointer:coarse)").matches;
  const splatFx=createSplatSystem(scene,model.scene,{
    maxSplats:mobile?6500:12000,
    onReady:()=>{dirty=true;}
  });
  const canHDR=renderer.extensions.has("EXT_color_buffer_float");
  if(mobile||!canHDR)$("quality").selectedIndex=1;
  if(!canHDR)$("quality").disabled=true;
  const raw=new T.WebGLRenderTarget(1,1,{type:T.HalfFloatType,samples:2});
  raw.depthTexture=new T.DepthTexture(1,1);
  const shaded=new T.WebGLRenderTarget(1,1,{type:T.HalfFloatType,depthBuffer:false});
  const ao=new T.GTAOPass(scene,camera,1,1);
  ao.setGBuffer(raw.depthTexture);
  ao.updateGtaoMaterial({radius:.275,thickness:.45,scale:1.23,samples:8});
  ao.blendIntensity=.64;
  const bloom=new T.UnrealBloomPass(new T.Vector2(8,8),.13,.31,1.75);
  const out=new T.OutputPass();out.renderToScreen=true;
  let fastMotion=false, settleTimer=0, paused=false;
  function markMoving(){
    fastMotion=true;
    clearTimeout(settleTimer);
    settleTimer=setTimeout(()=>{fastMotion=false;dirty=true;},140);
  }
  const house=overview(canvas,scene,model.scene,data.rooms,()=>{markMoving();dirty=true},
    id=>{switchMode(false);flyToStop(id)}, lightMode);
  const devices=deviceView(data.rooms,house,()=>{dirty=true});
  let planning=false,previousLayer;
  function switchMode(active,top=false,plan=false){
    const changed=plan!==planning;
    if(changed){
      planning=plan;
      document.body.classList.toggle("planning",plan);
      $("pins").hidden=$("device-panel").hidden=!plan;
      $("devices").setAttribute("aria-pressed",String(plan));
      if(plan){previousLayer=$("layer").value;$("layer").value="cut"}
      else{$("layer").value=previousLayer;house.focus(null)}
    }
    whole=active;
    if(whole){flight=null;splatFx.setWarp(0);splatFx.setReticle(0,0,false);}
    document.body.classList.toggle("overview",whole);
    $("switch").textContent=whole?"室内漫游":"全屋三维";
    canvas.setAttribute("aria-label",whole ? "全屋三维，拖动旋转，滚轮缩放，右键平移" :
      "室内漫游，点击地面移形换影，WASD 行走，拖动或左右方向键转向");
    keys.clear();reset();
    house.show(whole,top);
    if(splatFx.isSplatMode())splatFx.setMode(true,whole);
    if(changed){resize();if(plan)devices.refresh()}
    ao.camera=whole?house.camera:camera;
    ao.gtaoMaterial.defines.PERSPECTIVE_CAMERA=whole?0:1;
    ao.gtaoMaterial.needsUpdate=true;
    ao.updateGtaoMaterial({radius:whole?.53:.275,thickness:whole?.94:.45});
    canvas.focus();
  }
  $("switch").onclick=()=>{
    if(planning&&devices.room())jump(devices.room());
    switchMode(!whole);
  };
  $("devices").onclick=()=>switchMode(true,true,!planning);
  $("splat").onclick=()=>{
    const next=!splatFx.isSplatMode();
    splatFx.setMode(next,whole);
    $("splat").setAttribute("aria-pressed",String(next));
    dirty=true;canvas.focus();
  };
  let fine, baseFov=56, eyeZ=1.56;
  function resize(){
    fine=$("quality").selectedIndex===0;
    const cw=canvas.clientWidth,ch=canvas.clientHeight;
    if(!cw||!ch)return;
    const ratio=Math.min(devicePixelRatio,Math.sqrt((fine?1450000:650000)/(cw*ch)));
    const w=Math.max(1,Math.round(cw*ratio)), h=Math.max(1,Math.round(ch*ratio));
    camera.aspect=w/h;
    baseFov=Math.min(80,Math.max(50,92/camera.aspect));
    camera.fov=baseFov;
    camera.updateProjectionMatrix();renderer.setSize(w,h,false);
    house.resize();
    if(fine){
      raw.setSize(w,h);shaded.setSize(w,h);
      ao.setSize(Math.ceil(w*.5),Math.ceil(h*.5));bloom.setSize(Math.ceil(w*.5),Math.ceil(h*.5));
    }
    dirty=true;
  }
  function draw(){
    camera.position.set(x,eyeZ,-y);camera.rotation.set(pitch,yaw,0);
    illuminate();
    const key=data.rooms.find(([, ,a,b,c,d])=>x>=a&&x<=c&&y>=b&&y<=d);
    const splatOn=splatFx.isSplatMode();
    mirrors.forEach((m,i)=>{m.visible=!whole && !splatOn && !fastMotion && key?.[0]===["ensuite","ensuite","closet","bath"][i];});
    const usePost=fine && !splatOn && !fastMotion && !flight;
    renderer.setRenderTarget(usePost?raw:null);renderer.render(scene,whole?house.camera:camera);
    if(usePost){
      ao.render(renderer,shaded,raw);
      bloom.render(renderer,null,shaded);
      out.render(renderer,null,shaded);
    }
    if(whole){house.annotations();if(planning)devices.annotations();return}
    $("where").textContent="当前位置　"+(key?.[1]||"过道");
    marker.setAttribute("transform","translate("+x+" "+(-y)+") rotate("+(-yaw*180/Math.PI)+")");
  }
  function mark(tag,attr){
    const e=document.createElementNS("http://www.w3.org/2000/svg",tag);
    for(const [k,v] of Object.entries(attr))e.setAttribute(k,v);
    $("map").append(e);return e;
  }
  for(const [id,name,a,b,c,d] of data.rooms){
    const rect=mark("rect",{x:a,y:-d,width:c-a,height:d-b,fill:"#a6b69a42",stroke:"#e0c699","stroke-width":.095});
    rect.style.cursor="pointer";
    rect.addEventListener("click",e=>{
      e.stopPropagation();
      if(stops[id])flyToStop(id);
      else flyTo((a+c)/2,(b+d)/2,yaw,pitch);
      canvas.focus();
    });
    const title=document.createElementNS("http://www.w3.org/2000/svg","title");
    title.textContent="移形换影至 "+name;
    rect.append(title);
  }
  const marker=mark("path",{d:"M0 -1.4 L.74 .63 L0 .38 L-.74 .63Z",fill:"#ffe293",stroke:"#403120","stroke-width":.11});
  const menu=$("stop");
  const detailNames={hearth:"客厅 · 壁炉",sofa:"客厅 · 皮沙发",window:"客厅 · 南窗",floor:"客厅 · 木地板"};
  for(const id of Object.keys(stops)){
    menu.add(new Option(detailNames[id] || data.rooms.find(r=>r[0]===id)[1],id));
  }
  let flight=null, introWarp=0;
  function shortestAngle(from,to){
    let diff=(to-from+Math.PI)%(Math.PI*2)-Math.PI;
    if(diff<-Math.PI)diff+=Math.PI*2;
    return from+diff;
  }
  function jump(id){
    let tx,ty;
    [x,y,tx,ty,pitch]=stops[id];yaw=Math.atan2(x-tx,ty-y);
    eyeZ=1.56;flight=null;
    dirty=true;menu.value=id;
  }
  function flyTo(tx,ty,tyaw,tpitch,stopId){
    const dist=Math.hypot(tx-x,ty-y);
    if(dist<.04 && Math.abs(shortestAngle(yaw,tyaw)-yaw)<.02){
      x=tx;y=ty;yaw=tyaw;pitch=tpitch;dirty=true;return;
    }
    const dur=Math.min(1.18,Math.max(.55,.42+dist*.085));
    const lift=Math.min(.32,dist*.035);
    flight={
      t:0,dur,lift,
      sx:x,sy:y,syaw:yaw,spitch:pitch,
      ex:tx,ey:ty,eyaw:shortestAngle(yaw,tyaw),epitch:tpitch,
      origin:new T.Vector3(x,1.56,-y),
      target:new T.Vector3(tx,1.56,-ty)
    };
    if(stopId)menu.value=stopId;
    else menu.selectedIndex=0;
    splatFx.setReticle(0,0,false);
    dirty=true;
  }
  function flyToStop(id){
    const s=stops[id];
    if(!s)return;
    const [ex,ey,tx,ty,epitch]=s;
    const eyaw=Math.atan2(ex-tx,ty-ey);
    flyTo(ex,ey,eyaw,epitch,id);
  }
  menu.onchange=()=>{if(stops[menu.value])flyToStop(menu.value);canvas.focus()};
  $("light").onchange=()=>{lightMode();canvas.focus()};
  $("quality").onchange=()=>{resize();canvas.focus()};
  window.onresize=resize;
  const keys=new Set();
  let joyX=0,joyY=0;
  window.onkeydown=e=>{
    if(whole||e.target.tagName==="SELECT"||e.ctrlKey||e.altKey||e.metaKey)return;
    if(e.code.startsWith("Arrow"))e.preventDefault();
    keys.add(e.code);
  };
  window.onkeyup=e=>keys.delete(e.code);
  const pad=$("pad");
  function reset(){joyX=joyY=0;pad.firstElementChild.style.transform=""}
  window.onblur=()=>{keys.clear();reset()};
  const floorRay=new T.Raycaster(), floorNdc=new T.Vector2();
  function pickFloor(clientX,clientY){
    const b=canvas.getBoundingClientRect();
    floorNdc.set(2*(clientX-b.left)/b.width-1,1-2*(clientY-b.top)/b.height);
    floorRay.setFromCamera(floorNdc,camera);
    const dir=floorRay.ray.direction;
    if(dir.y>=-.03)return null;
    const t=-floorRay.ray.origin.y/dir.y;
    if(t<.35||t>16)return null;
    const bx=floorRay.ray.origin.x+dir.x*t;
    const by=-(floorRay.ray.origin.z+dir.z*t);
    if(controls.free(bx,by))return [bx,by];
    // Snap gently to nearest walkable point within 0.35m for forgiving clicks near walls/rugs
    for(const r of [.16,.32]){
      for(let k=0;k<8;k++){
        const a=k*Math.PI/4;
        const cx=bx+Math.cos(a)*r, cy=by+Math.sin(a)*r;
        if(controls.free(cx,cy))return [cx,cy];
      }
    }
    return null;
  }
  let lastHover=0;
  canvas.addEventListener("pointermove",e=>{
    if(whole||flight||e.buttons){if(splatFx.setReticle(0,0,false))dirty=true;return}
    const now=performance.now();
    if(now-lastHover<45)return;
    lastHover=now;
    const hit=pickFloor(e.clientX,e.clientY);
    if(hit){if(splatFx.setReticle(hit[0],hit[1],true)){markMoving();dirty=true;}}
    else if(splatFx.setReticle(0,0,false))dirty=true;
  });
  canvas.addEventListener("pointerleave",()=>{if(splatFx.setReticle(0,0,false))dirty=true;});
  for(const target of [pad,canvas]){
    let pointer,px,py,downX,downY,moved;
    target.onpointerdown=e=>{
      if(whole||pointer!=null)return;
      pointer=e.pointerId;target.setPointerCapture(pointer);
      px=downX=e.clientX;py=downY=e.clientY;moved=false;canvas.focus();
      if(target===pad)target.onpointermove(e);
    };
    target.onpointermove=e=>{
      if(whole||pointer!==e.pointerId)return;
      if(target===pad){
        flight=null;
        const b=pad.getBoundingClientRect();
        const dx=e.clientX-b.left-b.width/2,dy=e.clientY-b.top-b.height/2;
        const scale=Math.max(42,Math.hypot(dx,dy));
        joyX=dx/scale;joyY=-dy/scale;
        pad.firstElementChild.style.transform="translate("+joyX*36+"px,"+(-joyY*36)+"px)";
      }else{
        if(Math.hypot(e.clientX-downX,e.clientY-downY)>6)moved=true;
        if(moved){flight=null;markMoving();}
        yaw-=(e.clientX-px)*.004;
        pitch=Math.max(-1.41,Math.min(1.41,pitch-(e.clientY-py)*.0035));
        px=e.clientX;py=e.clientY;dirty=true;
      }
    };
    target.onpointerup=e=>{
      if(whole||target!==canvas||pointer!==e.pointerId||moved)return;
      const hit=pickFloor(e.clientX,e.clientY);
      if(hit){
        const [hx,hy]=hit;
        const faceYaw=Math.hypot(hx-x,hy-y)>.8 ? Math.atan2(x-hx,hy-y) : yaw;
        flyTo(hx,hy,faceYaw,Math.max(-.22,Math.min(.08,pitch)));
      }
    };
    target.onlostpointercapture=()=>{pointer=null;if(target===pad)reset()};
  }
  function applyTarget(rawHash, smooth=false){
    const parts=String(rawHash||"").replace(/^#/,"").split("&");
    const target=parts[0]||"";
    const wantSplat=parts.includes("splat=1");
    const isWhole=["overview","top","devices"].includes(target);
    if(!isWhole){
      const stopId=Object.hasOwn(stops,target)?target:"living";
      if(smooth && !whole)flyToStop(stopId);
      else jump(stopId);
    }
    splatFx.setMode(wantSplat,isWhole);
    $("splat").setAttribute("aria-pressed",String(wantSplat));
    switchMode(isWhole,target==="top",target==="devices");
    dirty=true;
  }
  jump("living");
  applyTarget(location.hash,false);
  resize();
  $("devices").disabled=false;
  window.addEventListener("pagehide",()=>{devices.dispose();furnishings.dispose()},{once:true});
  draw();dirty=false;
  $("switch").disabled=false;$("splat").disabled=false;menu.disabled=false;status.hidden=true;canvas.focus();
  // Lazily warm up splat cloud during idle frames after first render
  setTimeout(()=>splatFx.prefetch(),300);
  window.addEventListener("message",e=>{
    if(e.origin!==location.origin||!e.data)return;
    if(e.data.type==="homemind-pause"){
      paused=Boolean(e.data.paused);
      if(!paused){resize();dirty=true;canvas.focus();}
    }else if(e.data.type==="homemind-goto"){
      paused=false;
      resize();
      applyTarget(e.data.start,true);
      canvas.focus();
    }
  });
  let last=performance.now();
  function animate(time){
    requestAnimationFrame(animate);
    if(paused||document.hidden){last=time;return;}
    const dt=Math.max(0,Math.min(.075,(time-last)/1000));last=time;
    const turn=Number(keys.has("ArrowLeft"))-Number(keys.has("ArrowRight"));
    yaw+=turn*dt*1.62;
    const vx=joyX+Number(keys.has("KeyD"))-Number(keys.has("KeyA"));
    const vy=joyY+Number(keys.has("KeyW")||keys.has("ArrowUp"))-Number(keys.has("KeyS")||keys.has("ArrowDown"));
    if(vx||vy||turn){
      markMoving();
      if(vx||vy){
        flight=null;eyeZ=1.56;
        const step=dt*(keys.has("ShiftLeft")||keys.has("ShiftRight")?2.65:1.43)/Math.max(1,Math.hypot(vx,vy));
        [x,y]=controls.move(x,y,step*(vx*Math.cos(yaw)-vy*Math.sin(yaw)),step*(vx*Math.sin(yaw)+vy*Math.cos(yaw)));
        menu.selectedIndex=0;
      }
    }
    if(flight){
      splatFx.update(time*.001);
      flight.t=Math.min(1,flight.t+dt/flight.dur);
      const t=flight.t;
      const ease=t<.5?4*t*t*t:1-Math.pow(-2*t+2,3)/2;
      const warp=Math.sin(Math.PI*t);
      x=flight.sx+(flight.ex-flight.sx)*ease;
      y=flight.sy+(flight.ey-flight.sy)*ease;
      yaw=flight.syaw+(flight.eyaw-flight.syaw)*ease;
      pitch=flight.spitch+(flight.epitch-flight.spitch)*ease;
      eyeZ=1.56+flight.lift*warp;
      camera.fov=baseFov+13*warp;
      camera.updateProjectionMatrix();
      splatFx.setWarp(warp,flight.origin,flight.target);
      dirty=true;
      if(t>=1){
        flight=null;eyeZ=1.56;camera.fov=baseFov;camera.updateProjectionMatrix();
        splatFx.setWarp(0);
        markMoving();
      }
    }else if(camera.fov!==baseFov){
      camera.fov=baseFov;camera.updateProjectionMatrix();dirty=true;
    }
    if(dirty||vx||vy||turn||splatFx.needsContinuousFrame()){draw();dirty=false}
  }
  requestAnimationFrame(animate);
  window.addEventListener("pagehide",()=>{clearTimeout(settleTimer);splatFx.dispose();house.dispose();renderer.dispose();renderer.forceContextLoss()},{once:true});
}
start().catch(e=>{
  console.error(e);
  status.hidden=false;
  status.textContent="室内模型未能载入。请使用支持 WebGL 2 的浏览器，或退出查看静态渲染。";
});
