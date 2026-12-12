import * as T from "./vendor.js";
import {parts} from "./device-parts.js";

const geometries={
  box:new T.RoundedBoxGeometry(1,1,1,2,.06),
  round:new T.CylinderGeometry(.5,.5,1,32),
  axle:new T.CylinderGeometry(.5,.5,1,32).rotateZ(Math.PI/2)
};
const material=new T.MeshStandardMaterial({roughness:.48,metalness:.18});
const floor=new Set(["fan","air","humid","dry","vac","feeder","bowl","print","clean","water"]);

export function furnish(scene,points,isolated=false){
  const batches=new Map(),blocks=[];
  const low=new T.Vector3(Infinity,Infinity,Infinity),high=low.clone().negate();
  const temp=new T.Vector3();
  for(const p of points){
    if(p.mode==="隐装"&&!isolated)continue;
    for(const part of parts(p)){
      const {w,d,h,shape,color}=part;
      const x=p.x+part.x,y=p.y+part.y,z=p.z+part.z;
      // Cutaway walls end at 1.35 m. Never leave floating devices above them.
      const upper=p.z>1.32 && !["sound","voice","plant-light"].includes(p.kind);
      const key=shape+(upper?"-high":"");
      if(!batches.has(key))batches.set(key,[]);
      batches.get(key).push({x,y,z,w,d,h,color});
      if(floor.has(p.kind))blocks.push([x-w/2,y-d/2,x+w/2,y+d/2]);
      low.min(temp.set(x-w/2,z-h/2,-y-d/2));
      high.max(temp.set(x+w/2,z+h/2,-y+d/2));
    }
  }
  const pose=new T.Object3D(),upper=[],meshes=[];
  for(const [key,list] of batches){
    const mesh=new T.InstancedMesh(geometries[key.split("-")[0]],material,list.length);
    list.forEach(({x,y,z,w,d,h,color},i)=>{
      pose.position.set(x,z,-y);pose.scale.set(w,h,d);pose.updateMatrix();
      mesh.setMatrixAt(i,pose.matrix);mesh.setColorAt(i,new T.Color(color));
    });
    mesh.receiveShadow=true;mesh.castShadow=true;
    if(key.endsWith("-high"))upper.push(mesh);
    scene.add(mesh);meshes.push(mesh);
  }
  return {blocks,low,high,showUpper:show=>upper.forEach(m=>{m.visible=show}),
    dispose:()=>meshes.forEach(m=>{scene.remove(m);m.dispose()})};
}

// Reuse one small on-demand renderer for the selected preset, including concealed units.
export function inspection(){
  const renderer=new T.WebGLRenderer({antialias:true,alpha:true});
  const canvas=renderer.domElement;
  canvas.className="device-preview";
  const scene=new T.Scene();
  const light=new T.DirectionalLight(0xfff0d2,2.4);
  light.position.set(-2,4,3);
  scene.add(light,new T.HemisphereLight(0xffffff,0xffedd0,2.1));
  const camera=new T.OrthographicCamera(-1,1,1,-1,.001,15);
  const orbit=new T.OrbitControls(camera,canvas);
  orbit.enablePan=false;orbit.enableZoom=false;
  let unit;
  function draw(){
    if(!canvas.isConnected||!canvas.clientWidth)return;
    const radius=unit.low.distanceTo(unit.high)*.56;
    const w=canvas.clientWidth,h=canvas.clientHeight;
    camera.top=radius;camera.bottom=-radius;
    camera.right=radius*w/h;camera.left=-camera.right;
    camera.updateProjectionMatrix();
    if(canvas.width!==2*w||canvas.height!==2*h)renderer.setSize(2*w,2*h,false);
    renderer.render(scene,camera);
  }
  orbit.addEventListener("change",draw);
  const observer=new ResizeObserver(draw);observer.observe(canvas);
  return {
    show(p,host){
      unit?.dispose();
      unit=furnish(scene,[{...p,x:0,y:0}],true);
      host.append(canvas);
      canvas.setAttribute("aria-label",p.name+" 三维模型");
      orbit.target.lerpVectors(unit.low,unit.high,.5);
      camera.position.copy(orbit.target).add(new T.Vector3(2.8,1.9,3.2));
      orbit.update();draw();
    },
    dispose(){observer.disconnect();unit?.dispose();orbit.dispose();renderer.dispose();renderer.forceContextLoss()}
  };
}
