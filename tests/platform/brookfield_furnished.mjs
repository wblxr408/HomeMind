import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {Raycaster, Scene, Vector3} from "../../web/client/brookfield/vendor.js";
import {furnish} from "../../web/client/brookfield/device-models.js";
import {points,simulationPositions} from "../../web/client/brookfield/device-plan.js";
import {navigation,stops} from "../../web/client/brookfield/navigation.js";

const data=JSON.parse(readFileSync(new URL("../../web/client/brookfield/interior.json",import.meta.url)));
const scene=new Scene();
const furniture=furnish(scene,points);
scene.updateMatrixWorld();
const here=new Vector3(7.54,1.5,-1.25), down=new Vector3(0,-1,0);
assert(new Raycaster(here,down).intersectObjects(scene.children).length,"the fan must have a physical body behind the sofa");

for(const p of points){
  const [, ,x,y,u,v]=data.rooms.find(r=>r[0]===p.room);
  assert(p.x>=x && p.x<=u && p.y>=y && p.y<=v && p.z>=0 && p.z<=2.94, p.name+" outside its room");
}
const coords=simulationPositions(data.rooms);
assert.equal(coords.size,10);
assert.deepEqual(coords.get("sensor.temperature_living"),coords.get("sensor.humidity_living"));
assert(coords.get("cover.living").y>90,"the living-room curtain belongs at the south window");

// Explore actual movement with all floor appliances installed.
const {move,free}=navigation({...data,blocks:[...data.blocks,...furniture.blocks]});
assert(!free(7.54,1.25),"can't walk through the fan");
const g=.045, start=stops.foyer.slice(0,2).map(x=>Math.round(x/g));
const queue=[start], seen=new Set([start.join()]);
for(const [i,j] of queue){
  for(const [a,b] of [[1,0],[-1,0],[0,1],[0,-1]]){
    const next=[i+a,j+b];
    if(seen.has(next.join()))continue;
    const [x,y]=move(i*g,j*g,a*g,b*g);
    if(Math.hypot(x-next[0]*g,y-next[1]*g)>.0001)continue;
    queue.push(next);seen.add(next.join());
  }
}
for(const [name,[x,y]] of Object.entries(stops))
  assert(free(x,y)&&seen.has([Math.round(x/g),Math.round(y/g)].join()), "furnishings blocked "+name);
console.log(points.length,"positions;",Object.keys(stops).length,"walkable viewpoints");
