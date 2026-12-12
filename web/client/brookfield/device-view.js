import {points} from "./device-plan.js";
import {inspection} from "./device-models.js";
import {Vector3} from "./vendor.js";

const $=id=>document.getElementById(id);
const numbered=i=>String(i).padStart(2,"0");
const norm=text=>text.toLowerCase().replace(/\s+/g,"");
function add(host,tag,text=""){
  const el=document.createElement(tag);
  el.textContent=text;host.append(el);return el;
}
function svg(host,tag){
  const el=document.createElementNS("http://www.w3.org/2000/svg",tag);
  host.append(el);return el;
}

// Put a nearby badge on dense locations; the dot at the end of its leader is
// always the projected world point. Selected badges have first choice of space.
function place(x,y,w,h,used,width,top,bottom){
  const accept=(a,b)=>a>=w+2&&b>=top+h&&a<=width-w-2&&b<=bottom-h&&
    !used.some(([cx,cy,rx,ry])=>Math.abs(a-cx)<w+rx&&Math.abs(b-cy)<h+ry);
  if(accept(x,y))return [x,y];
  for(let step=1;step<=9;step++){
    for(let i=0;i<16;i++){
      const angle=(i*5-4)*Math.PI/8;
      const a=x+step*13*Math.cos(angle),b=y+step*13*Math.sin(angle);
      if(accept(a,b))return [a,b];
    }
  }
  return null;
}

export function deviceView(rooms,house,redraw){
  const search=$("plan-search"), room=$("plan-room"), type=$("plan-type");
  const list=$("plan-list"), pins=$("pins"), lines=pins.querySelector("svg");
  const labels=new Map(),numbers=new Map(),buttons=new Map();
  const kinds=new Map(),families=new Map();
  let focus,selected,targets=[],shown=[],preview,solo;
  for(const [id,name] of rooms){
    labels.set(id,name);
    const here=points.filter(p=>p.room===id);
    here.forEach((p,i)=>numbers.set(p,numbered(i+1)));
    room.add(new Option(name+" · "+here.length,id));
  }
  for(const p of points){
    kinds.set(p.kind,(kinds.get(p.kind)||0)+1);
    if(!families.has(p.group))families.set(p.group,new Map());
    families.get(p.group).set(p.kind,p.name);
  }
  for(const [name,items] of families){
    const group=add(type,"optgroup");group.label=name;
    group.append(new Option(name+"（全部）",name));
    for(const [id,title] of items)group.append(new Option(title+" · "+kinds.get(id),id));
  }
  $("plan-total").textContent=rooms.length+" 区　"+kinds.size+" 类　"+points.length+" 处";

  function details(p,li){
    const info=add(li,"div");info.className="plan-detail";
    const mode={原件:"复用户型原件",简模:"新增模型",隐装:"隐装模型 · 场景中收起"}[p.mode];
    add(info,"p",mode+"　·　离地 "+p.z.toFixed(2)+" m");
    if(p.mode!=="原件"){
      preview??=inspection();
      preview.show(p,info);
      add(info,"small","拖动可旋转模型");
    }
    add(info,"p",p.group+"　·　全屋 "+kinds.get(p.kind)+" 处");
    if(p.variants)add(info,"p","代表设备　"+p.variants);
    const host=window.frameElement;
    for(const id of p.sim){
      const d=host?.simDevice?.(id);
      if(d)add(info,"button","主控模拟 · "+d.name).onclick=()=>host.openSimDevice(id);
    }
  }
  function choose(p){
    const prev=buttons.get(selected);
    if(prev){prev.setAttribute("aria-pressed","false");prev.nextElementSibling?.remove()}
    selected=p;
    solo=true;
    $("plan-peers").hidden=shown.filter(s=>s.room===p.room).length<2;
    $("plan-peers").textContent="同区编号";
    const btn=buttons.get(p);
    btn.setAttribute("aria-pressed","true");
    details(p,btn.parentElement);
    btn.parentElement.scrollIntoView({block:"start"});
    focus=p.room;
    house.focus(focus);
    makePins();
  }
  function viewArea(id){
    room.value=id;refresh();
  }
  function refresh(){
    selected=null;
    $("plan-peers").hidden=true;
    buttons.clear();list.replaceChildren();
    const q=norm(search.value);
    shown=points.filter(p=>(!room.value||p.room===room.value)&&
      (!type.value||p.group===type.value||p.kind===type.value)&&
      (!q||[p.name,p.variants,p.site,p.group,labels.get(p.room)].some(s=>norm(s).includes(q))));
    focus=room.value||(new Set(shown.map(p=>p.room)).size===1?shown[0].room:"");
    const grouped=!room.value&&!q&&!type.value;
    $("plan-title").textContent=grouped?"选择房间查看布置":shown.length?
      (labels.get(room.value)||"全屋")+"　"+new Set(shown.map(p=>p.kind)).size+" 类 · "+shown.length+" 处　点击编号定位":
      "没有匹配的位置，可重置筛选";
    if(grouped){
      for(const [id,label] of rooms){
        const b=add(add(list,"li"),"button");
        add(b,"b",label);add(b,"i",shown.filter(p=>p.room===id).length+" 处　›");
        b.onclick=()=>viewArea(id);
      }
    }else for(const p of shown){
      const b=add(add(list,"li"),"button");
      b.setAttribute("aria-pressed","false");
      add(b,"em",numbers.get(p));
      const text=add(b,"span");
      add(text,"b",p.name);
      add(text,"small",(room.value?"":labels.get(p.room)+" · ")+p.site);
      add(b,"i",p.mode);
      b.onclick=()=>choose(p);buttons.set(p,b);
    }
    list.scrollTop=0;
    house.focus(focus);makePins();
  }
  function makePins(){
    targets=[];pins.replaceChildren(lines);lines.replaceChildren();
    function pin(x,y,z,label,name,action,count=0,active=false){
      const button=add(pins,"button",label);
      button.style.visibility="hidden";
      button.className=count?"area":active?"pin active":"pin";
      if(count)add(button,"b",count);
      button.title=name;
      button.setAttribute("aria-label",name);
      if(!count)button.setAttribute("aria-pressed",String(active));
      button.onclick=action;
      const line=svg(lines,"path"),dot=svg(lines,"circle");
      targets.push({x,y,z,button,active,line,dot});
    }
    if(!focus){
      for(const [id,label,l,b,r,t] of rooms){
        const count=shown.filter(p=>p.room===id).length;
        if(count)pin((l+r)/2,(b+t)/2,1,label,label+" "+count+" 处",()=>viewArea(id),count);
      }
    }else{
      const here=selected&&solo?[selected]:shown.filter(p=>p.room===focus);
      if(selected)here.sort((a,b)=>Number(b===selected)-Number(a===selected));
      for(const p of here){
        const name=labels.get(p.room)+" "+p.name+" "+p.site;
        pin(p.x,p.y,p.z,numbers.get(p)+(p===selected?"　"+p.name:""),"定位 "+name,
            ()=>choose(p),0,p===selected);
      }
    }
    redraw();
  }
  function annotations(){
    const width=pins.clientWidth,height=pins.clientHeight;
    const top=document.querySelector("header").getBoundingClientRect().bottom+5;
    const bottom=height-(document.querySelector("footer").offsetHeight?52:6);
    const used=[],position=new Vector3();
    const sizes=targets.map(t=>[t.button.offsetWidth/2+3,t.button.offsetHeight/2+3]);
    targets.forEach(({x,y,z,button,line,dot,active},i)=>{
      position.set(x,z,-y).project(house.camera);
      const a=width*(1+position.x)/2,b=height*(1-position.y)/2;
      const [w,h]=sizes[i];
      const dx=active?(a>width/2?-1:1)*(w+18):0;
      const dy=active?(b<top+85?46:-46):0;
      const xy=a<0||a>width||b<0||b>height?null:
        place(a+dx,b+dy,w,h,used,width,top,bottom);
      button.style.visibility=xy?"visible":"hidden";
      const lead=xy&&Math.hypot(xy[0]-a,xy[1]-b)>h;
      line.setAttribute("d",lead?"M"+a+","+b+" L"+xy.join(","):"");
      dot.setAttribute("r",lead?(active?5:3):0);
      if(!xy)return;
      dot.setAttribute("cx",a);dot.setAttribute("cy",b);
      used.push([...xy,w,h]);
      if(active)used.push([a,b,5,5]);
      button.style.left=xy[0]+"px";
      button.style.top=xy[1]+"px";
    });
  }
  room.onchange=type.onchange=search.oninput=refresh;
  $("plan-peers").onclick=()=>{
    solo=!solo;
    $("plan-peers").textContent=solo?"同区编号":"单独定位";
    makePins();
  };
  $("plan-reset").onclick=()=>{room.value=type.value=search.value="";refresh()};
  return {annotations,refresh,room:()=>focus,dispose:()=>preview?.dispose()};
}
