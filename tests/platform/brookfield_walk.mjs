import {readFileSync} from "node:fs";
import assert from "node:assert/strict";
import {navigation,stops} from "../../web/client/brookfield/navigation.js";
const home=JSON.parse(readFileSync(new URL("../../web/client/brookfield/interior.json",import.meta.url)));
const {move,free}=navigation(home);
// Close inspection must be possible at walking height without a camera teleport through furniture.
for (const [id, target] of Object.entries({sofa:[9.3,2.73], window:[7.73,.2], floor:[7.83,2.2]})) {
  const pose=stops[id];
  assert(pose && Math.hypot(pose[0]-target[0],pose[1]-target[1])<1.4,
    `missing reachable close view of ${id}`);
}
assert(move(13.45,6.34,0,2)[1]<6.77,"must not tunnel across kitchen island");
assert(move(2.36,2,3,0)[0]<3.35,"bedroom partition must stop forward travel");
const grid=.045;
const queue=[[301,104]], seen=new Set(["301,104"]);
const covered=new Set();
for(const [i,j] of queue){
  const x=i*grid,y=j*grid;
  const room=home.rooms.find(([, ,a,b,c,d])=>x>=a&&x<=c&&y>=b&&y<=d);
  assert(room,"walker escaped the apartment");
  covered.add(room[0]);
  for(const [u,v] of [[1,0],[-1,0],[0,1],[0,-1]]){
    const cell=[i+u,j+v],key=cell.join();
    if(seen.has(key))continue;
    const [a,b]=move(x,y,u*grid,v*grid);
    if(Math.hypot(a-x,b-y)<grid-.0001)continue;
    queue.push(cell);seen.add(key);
  }
}
const unreachable=Object.entries(stops).filter(([, [x,y]])=>
 !free(x,y)||!seen.has([Math.round(x/grid),Math.round(y/grid)].join())).map(([k])=>k);
assert.deepEqual(unreachable,[],"all viewpoints must be walkable from the foyer");
assert.deepEqual([...covered].sort(),home.rooms.map(r=>r[0]).sort());
console.log("Reached",covered.size,"regions and",Object.keys(stops).length,"viewpoints from foyer");
