import { Color, Mesh, MeshStandardMaterial, OrthographicCamera, OrbitControls, PlaneGeometry,
  Raycaster, Vector2, Vector3 } from "./vendor.js";
import { studioShadows } from "./lighting.js";

// Uses the same loaded GLB as the walk camera. Batch suffixes preserve the
// removable Blender collections even after gltfpack merges the furniture.
export function overview(canvas, scene, model, rooms, redraw, enter, relight) {
  const $ = id => document.getElementById(id);
  const camera = new OrthographicCamera(-12, 12, 8, -8, .08, 100);
  const center = new Vector3(6.85, .73, -4.375);
  const orbit = new OrbitControls(camera, canvas);
  orbit.enabled = false;
  orbit.minZoom = .68;
  orbit.maxZoom = 9;
  orbit.maxPolarAngle = 1.44;
  orbit.zoomToCursor = true;
  orbit.rotateSpeed = .67;
  orbit.addEventListener("change", redraw);

  const ground = new Mesh(new PlaneGeometry(180, 180),
    new MeshStandardMaterial({color:0xd8cab8, roughness:1}));
  ground.rotation.x = -Math.PI/2;
  studioShadows(ground.material);
  ground.position.set(center.x,-.226,center.z);
  ground.receiveShadow = true;
  scene.add(ground);
  const paper = new Color(0xe8ddcd);
  const parts = [];
  model.traverse(o=>{ if(o.isMesh)parts.push([o,o.material.name.split("@")[2]]); });
  function layers() {
    const kind=orbit.enabled ? $("layer").value : "closed";
    for(const [o,layer] of parts){
      o.visible=layer==="edge" ? kind==="cut" : layer==="upper" ? kind!=="cut" :
        layer==="roof" ? kind==="closed" : true;
    }
    relight();
    redraw();
  }
  $("layer").onchange = layers;
  const markers = rooms.map(([id,name,x,y,u,v])=>{
    const button=document.createElement("button");
    button.textContent=name;
    button.setAttribute("aria-label","进入"+name);
    button.onclick=()=>enter(id);
    $("labels").append(button);
    return {button,x:(x+u)/2,y:(y+v)/2,area:(u-x)*(v-y)};
  }).sort((a,b)=>b.area-a.area);
  $("names").onclick=()=>{
    $("labels").hidden=!$("labels").hidden;
    $("names").setAttribute("aria-pressed",String(!$("labels").hidden));
    redraw();
  };
  function annotations() {
    $("north").style.transform="rotate("+orbit.getAzimuthalAngle()+"rad)";
    if($("labels").hidden)return;
    const occupied=[];
    const h={cut:.88,open:1.82,closed:3.11}[$("layer").value];
    const small=innerWidth<=680;
    for(const {button,x,y} of markers){
      const pos=new Vector3(x,h,-y).project(camera);
      const left=(pos.x+1)*innerWidth/2,top=(1-pos.y)*innerHeight/2;
      const pad=button.textContent.length*(small?6:7)+(small?7:12);
      button.hidden=left<pad || left>innerWidth-pad || top<28 || top>innerHeight-24 ||
        occupied.some(([a,b,w])=>Math.abs(a-left)<pad+w && Math.abs(b-top)<(small?28:34));
      if(button.hidden)continue;
      occupied.push([left,top,pad]);
      button.style.left=left+"px";button.style.top=top+"px";
    }
  }

  let width=21, height=13, initialized=false, focused=null;
  function resize(){
    if(!orbit.enabled)return;
    const toolbar=document.querySelector("header").getBoundingClientRect().bottom;
    const w=canvas.clientWidth,h=canvas.clientHeight;
    const available=Math.max(h*.5,h-toolbar-80);
    const span=Math.max(width*h/(w*.93),height*h/available);
    camera.top=span/2;camera.bottom=-span/2;
    camera.right=span*w/(2*h);camera.left=-camera.right;
    camera.updateProjectionMatrix();
    redraw();
  }
  function frame(top) {
    orbit.target.copy(center);
    camera.position.copy(center).add(top ? new Vector3(0,38,.001) : new Vector3(5,34,19));
    camera.zoom=1;
    orbit.update();camera.updateMatrixWorld();
    // Fit the occupied footprint, including the balconies, even in portrait.
    const points=[];
    for(const [, ,l,b,r,t] of focused?[focused]:rooms)
      for(const x of [l,r])for(const y of [b,t])for(const z of [-.22,2.5]){
        points.push(new Vector3(x,z,-y).applyMatrix4(camera.matrixWorldInverse));
      }
    const dx=points.map(p=>p.x),dy=points.map(p=>p.y);
    width=Math.max(...dx)-Math.min(...dx)+.45;
    height=Math.max(...dy)-Math.min(...dy)+.38;
    const shift=new Vector3((Math.max(...dx)+Math.min(...dx))/2,
      (Math.max(...dy)+Math.min(...dy))/2,0).applyQuaternion(camera.quaternion);
    camera.position.add(shift);orbit.target.add(shift);
    resize();orbit.update();initialized=true;
  }
  $("top").onclick=()=>frame(true);
  $("oblique").onclick=()=>frame(false);
  canvas.addEventListener("dblclick",e=>{
    if(!orbit.enabled)return;
    const ray=new Raycaster();
    ray.setFromCamera(new Vector2(2*e.offsetX/canvas.clientWidth-1,1-2*e.offsetY/canvas.clientHeight),camera);
    const [hit]=ray.intersectObjects(parts.filter(([o])=>o.visible).map(([o])=>o),false);
    if(!hit)return;
    const {x,z}=hit.point;
    const room=rooms.find(([, ,l,b,r,t])=>x>=l && x<=r && -z>=b && -z<=t);
    if(room)enter(room[0]);
  });
  function show(active,top){
    orbit.enabled=active;
    ground.visible=active;
    scene.background=active ? paper : scene.environment;
    if(active && !initialized)frame(top);
    else if(active)resize();
    layers();
  }
  return {camera,show,annotations,resize,
    focus(id){focused=rooms.find(r=>r[0]===id);frame(true)},
    dispose:()=>orbit.dispose()};
}
