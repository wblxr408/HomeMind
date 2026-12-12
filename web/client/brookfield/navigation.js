// Blender space, metres. Each stop records eye XY, target XY and pitch (radians).
export const stops = {
  foyer:[13.53,4.65,8.9,4.4,-.095],
  living:[11.55,4.79,8.87,1.81,-.085],
  hearth:[7.75,4.6,10.85,1.85,-.108],
  sofa:[9.61,3.01,8.76,2.28,-.634],
  window:[7.87,1.36,7.73,.2,-.19],
  floor:[7.83,3.29,7.856,1.9,-.86],
  dining:[9.03,4.97,10.37,7.42,-.18],
  kitchen:[11.38,5.97,14.54,7.79,-.115],
  study:[5.51,7.82,3.26,6.5,-.175],
  guest:[6.19,2.37,4.33,2.66,-.28],
  master:[2.89,3.36,.6,1.77,-.185],
  closet:[-1.56,4.5,-1.53,1,-.1],
  ensuite:[.42,6.48,-1.6,7.59,-.228],
  bath:[6.77,5.72,7.23,7.6,-.25],
  garden:[9.3,-.83,5.7,-.91,-.2],
  laundry:[9.45,9.5,11.5,9.62,-.25],
  hall:[7.5,4.59,3.5,4.6,-.08],
  suite:[.83,4.59,2.5,4.5,-.08]
};
export function navigation({rooms,blocks}) {
  const radius=.185, cells=new Map();
  const key=(x,y)=>Math.floor(x)*64+Math.floor(y);
  for(const box of blocks){
    const [a,b,c,d]=box;
    for(let x=Math.floor(a-radius);x<=c+radius;x++)
      for(let y=Math.floor(b-radius);y<=d+radius;y++){
        const k=key(x,y);
        if(!cells.has(k))cells.set(k,[]);
        cells.get(k).push(box);
      }
  }
  function free(x,y){
    if(!rooms.some(([, ,a,b,c,d])=>x>=a&&x<=c&&y>=b&&y<=d))return false;
    return !cells.get(key(x,y))?.some(([a,b,c,d])=>
      Math.max(a-x,0,x-c)**2+Math.max(b-y,0,y-d)**2<radius**2);
  }
  function move(x,y,dx,dy){
    const n=Math.ceil(Math.hypot(dx,dy)/.05);
    for(let i=0;i<n;i++){
      if(free(x+dx/n,y))x+=dx/n;
      if(free(x,y+dy/n))y+=dy/n;
    }
    return [x,y];
  }
  return {free,move};
}
