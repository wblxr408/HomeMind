// Dimensions and offsets in east/north/up metres, shared with the Blender build.
const ivory=0xe6ddc6, brass=0xb58d50, dark=0x21332f, glass=0x101f23, green=0x578779;
const wood=0x694531,steel=0xabb4ac,light=0xbde7cf;

export function parts(p){
  if(p.mode==="原件")return [];
  const out=[];
  const part=(shape,x,y,z,w,d,h,color)=>out.push({shape,x,y,z,w,d,h,color});
  const box=(...a)=>part("box",...a);
  const disk=(x,y,z,w,h,c)=>part("round",x,y,z,w,w,h,c);
  const rotor=(x,y,z,w,d,c)=>part("axle",x,y,z,d,w,w,c);
  // Face a wall-mounted unit into the room. Positive depth is toward the user.
  const front=(dir)=>(x,y,z,w,d,h,c)=>{
    if(dir==="e"||dir==="w")box(dir==="e"?y:-y,x,z,d,w,h,c);
    else box(x,dir==="n"?y:-y,z,w,d,h,c);
  };
  const room=p.room,k=p.kind;
  switch(k){
    case "router":
      box(0,0,-.009,.24,.15,.082,dark);
      for(const x of [-.1,.1])disk(x,.045,.08,.013,.14,dark);
      for(const x of [-.08,-.064,-.048])box(x,-.075,0,.009,.003,.003,green);
      break;
    case "ap":
      disk(0,0,0,.185,.058,ivory);disk(0,0,-.029,.048,.005,green);
      break;
    case "panel":
      box(0,0,0,.31,.045,.20,brass);box(0,.024,0,.295,.009,.184,glass);
      for(let i=0;i<3;i++)box(.087*(i-1),.03,-.032,.074,.004,.064,green);
      break;
    case "cam":
      disk(0,0,-.056,.086,.046,dark);box(0,0,.022,.09,.081,.12,ivory);
      box(0,-.041,0,.065,.01,.065,glass);box(0,-.048,0,.024,.006,.024,green);
      break;
    case "sound":
      box(0,0,0,.1,.93,.085,dark);box(-.05,0,0,.007,.88,.06,glass);
      break;
    case "voice":
      disk(0,0,0,.124,.165,dark);disk(0,0,.083,.114,.007,brass);disk(0,0,.088,.103,.005,glass);
      break;
    case "air":
      box(0,0,0,.28,.28,.57,ivory);disk(0,0,.284,.228,.012,dark);
      for(let i=-2;i<=2;i++)box(0,i*.033,.291,.146,.008,.008,glass);
      break;
    case "cooker":
      box(0,0,-.019,.28,.32,.238,ivory);box(0,0,.105,.28,.32,.052,dark);
      box(0,-.148,.034,.11,.028,.046,brass);box(0,0,.135,.09,.074,.008,glass);
      break;
    case "vac":
      disk(0,0,-.022,.344,.067,dark);disk(0,0,.018,.347,.039,ivory);
      disk(0,.052,.044,.082,.024,brass);
      box(0,.247,.159,.38,.206,.427,ivory);box(0,.152,.116,.335,.026,.126,dark);
      break;
    case "feeder":
      disk(0,0,0,.21,.315,ivory);disk(0,0,.16,.213,.019,brass);
      disk(.153,0,-.123,.167,.064,dark);disk(.153,0,-.088,.127,.01,brass);
      break;
    case "bowl":
      disk(0,0,0,.221,.177,ivory);disk(0,0,.08,.182,.022,green);
      disk(0,0,.102,.043,.034,brass);
      break;
    case "fan":
      disk(0,0,-.845,.28,.045,dark);disk(0,0,-.42,.035,.81,brass);
      rotor(0,0,0,.322,.115,ivory);rotor(.055,0,0,.304,.018,glass);
      for(let i=-6;i<=6;i++)box(.068,.021*i,0,.006,.005,2*Math.sqrt(.148**2-(.021*i)**2),steel);
      rotor(.072,0,0,.065,.013,brass);
      break;
    case "keys":case "socket":case "wet-socket":case "night":case "thermo":case "env":{
      let dir={master:"s",guest:"s",study:"n",living:"e",dining:"e",closet:"w",
        garden:"s",laundry:"w",suite:"s"}[room]||"n";
      if(k==="env")dir=["master","study"].includes(room)?"w":"e";
      if(k==="socket"&&["master","study"].includes(room))dir="e";
      if(k==="socket"&&room==="kitchen")dir="s";
      const f=front(dir);
      f(0,-.024,0,.088,.066,.088,brass);
      f(0,.011,0,.081,.009,.081,ivory);
      if(k==="keys")for(let i=-1;i<=1;i++)f(i*.025,.018,0,.022,.01,.068,dark);
      else if(k==="socket"||k==="wet-socket"){
        for(const i of [-1,1])f(.013*i,.017,0,.005,.005,.012,dark);
        f(0,.017,.021,.005,.005,.011,dark);
      }else{
        f(0,.018,.004,.069,.008,.052,dark);
        f(0,.024,.002,.042,.005,.012,k==="night"?brass:light);
      }
      break;
    }
    case "console":case "learn":case "clock":{
      const f=front(k==="console"?"e":k==="learn"?"s":"e");
      const w=k==="clock"?.105:.235,h=k==="clock"?.074:.156;
      const base=k==="console"?.83:k==="learn"?.755:.59;
      f(0,-.009,(base-p.z)*.5,.035,.022,p.z-base,brass);
      f(0,0,base-p.z+.005,w*.63,.068,.012,dark);
      f(0,0,0,w,.024,h,dark);f(0,.014,0,w*.93,.006,h*.91,glass);
      if(k==="clock"){
        for(const x of [-.029,-.013,.013,.029])f(x,.018,0,.009,.003,.024,light);
        f(0,.018,0,.004,.003,.008,light);
      }else{
        f(-.052,.018,.033,.074,.003,.009,brass);
        for(let i=-1;i<=1;i++)f(.068*i,.018,-.025,.056,.003,.045,green);
      }
      break;
    }
    case "remote":case "strip":
      box(0,0,0,.056,k==="strip"?.284:.132,.03,ivory);
      for(const i of [-1,0,1])disk(0,i*(k==="strip"?.085:.031),.015,.023,.006,dark);
      break;
    case "cab-light":case "ambience":
      if(room==="kitchen")box(0,0,0,.87,.035,.016,brass);
      else box(0,0,0,.023,1.2,.012,brass);
      break;
    case "lock":case "bell":case "contact":{
      const f=front(room==="foyer"?(k==="bell"?"e":"w"):room==="dining"?"s":"n");
      if(k==="contact")f(0,0,0,.032,.024,.06,ivory);
      else{
        const y=k==="bell"?.125:0;
        f(0,y,0,.062,.032,.19,brass);f(0,y+.019,0,.055,.01,.179,glass);
        f(0,y+.025,.052,.027,.006,.027,steel);
        for(const z of [-.05,-.029,-.008])f(0,y+.026,z,.024,.004,.004,green);
      }
      break;
    }
    case "presence":case "smoke":case "heat":case "speaker":
      if(p.z>2.5){
        const w=k==="speaker"?.222:k==="presence"?.08:.122;
        disk(0,0,(2.94-p.z)/2,w,2.94-p.z,ivory);
        disk(0,0,0,w*.83,.008,k==="speaker"?dark:steel);
        disk(0,0,-.006,w*.48,.01,k==="speaker"?glass:ivory);
        break;
      }
      // Wall sensor shares the small vertical alarm housing.
    case "gas":case "co":case "perimeter":case "alarm":case "outdoor":case "mosquito":{
      const dir=k==="gas"||room==="study"?"w":room==="garden"||room==="hall"?"s":
        room==="living"&&k==="presence"?"e":"n";
      const f=front(dir),s=k==="outdoor"?2:k==="alarm"?1.6:1;
      f(0,-.023,0,.075*s,.094,.114*s,ivory);f(0,.026,0,.063*s,.012,.087*s,dark);
      f(0,.034,0,.016,.006,.006,k==="alarm"?0xbe534a:light);
      break;
    }
    case "shade":
      box(0,0,0,2.65,.165,.118,ivory);box(0,-.068,-.041,2.55,.04,.044,green);
      break;
    case "rack":
      for(const i of [-1,1]){
        box(.58*i,-.382,.093,.094,.085,.126,ivory);
        box(.58*i,-.088,.026,.042,.58,.054,steel);
      }
      for(let i=-1;i<=1;i++)box(0,.152*i,0,1.41,.023,.028,ivory);
      break;
    case "rail":
      for(const i of [-1,1])box(-.014,.252*i,0,.092,.037,.475,brass);
      for(let i=-2;i<=2;i++)box(.017,0,.098*i,.022,.51,.022,brass);
      break;
    case "warm":case "ac":case "cool":case "fresh":{
      const w=k==="ac"?.86:.48,d=k==="ac"?.18:.32;
      box(0,0,(2.94-p.z)/2,w,d,2.94-p.z,ivory);
      box(0,0,0,w*.92,d*.82,.012,dark);
      for(let i=-3;i<=3;i++)box(0,d*i*.1,-.008,w*.91,.011,.01,steel);
      break;
    }
    case "dry":case "humid":
      box(0,0,0,.312,.234,p.z*2,ivory);box(0,0,p.z,.21,.125,.012,dark);
      box(.158,0,.077,.005,.085,.12,green);
      break;
    case "scent":case "wash":case "leak":case "drain":{
      const h=k==="scent"?.16:k==="wash"?.102:.06;
      disk(0,0,0,.085,h,ivory);disk(0,0,h/2,.058,.012,brass);
      break;
    }
    case "hot":
      box(0,0,0,.309,.5,.635,ivory);box(-.155,0,0,.009,.133,.14,glass);
      for(const y of [-.13,.13])disk(.078,y,-.35,.042,.096,brass);
      break;
    case "drink":
      box(0,0,0,.27,.268,.42,dark);box(.136,0,.09,.029,.227,.138,ivory);
      box(.16,0,.031,.08,.034,.036,brass);box(.144,0,-.17,.132,.21,.027,steel);
      break;
    case "soap":
      disk(0,0,-.04,.076,.174,ivory);disk(0,0,.055,.076,.056,dark);
      box(0,.044,.058,.05,.064,.044,brass);
      break;
    case "scale":
      box(0,0,0,.15,.175,.025,dark);disk(0,.022,.015,.132,.01,steel);
      box(0,-.064,.014,.048,.022,.005,glass);
      break;
    case "kettle":
      disk(0,0,-.12,.165,.04,dark);disk(0,0,-.01,.156,.20,ivory);
      disk(0,0,.096,.145,.021,dark);box(.11,0,0,.022,.029,.141,wood);
      for(const z of [-.063,.063])box(.09,0,z,.049,.027,.018,brass);
      box(-.072,0,.074,.044,.058,.039,steel);
      break;
    case "print":
      box(0,0,-.39,.49,.45,.52,wood);box(0,0,0,.403,.33,.257,ivory);
      box(0,-.161,-.05,.281,.02,.062,glass);box(0,-.18,-.07,.225,.13,.012,steel);
      box(0,0,.123,.388,.305,.04,dark);
      break;
    case "clean":
      box(0,0,-.565,.236,.19,.148,dark);disk(0,0,-.21,.11,.577,ivory);
      disk(0,0,.28,.028,.45,steel);box(0,0,.51,.115,.029,.045,dark);
      break;
    case "soil":
      box(.072,0,0,.028,.014,.154,dark);box(.072,0,.075,.047,.018,.063,ivory);
      break;
    case "plant-light":
      disk(.093,0,-.65,.018,1.3,brass);disk(0,0,0,.242,.014,brass);
      disk(0,0,-.009,.226,.01,ivory);
      break;
    case "water":
      box(0,0,0,.218,.184,.37,green);disk(0,0,.182,.122,.023,dark);
      break;

    case "sleep":
      box(0,0,0,.364,1.29,.012,ivory);break;
    case "windowbot":
      box(0,0,0,.25,.25,.078,ivory);disk(0,0,.039,.106,.054,dark);break;
    case "probe":
      box(0,0,0,.18,.004,.004,steel);box(.094,0,0,.053,.009,.01,dark);break;
    case "gas-valve":case "mainwater":
      rotor(0,0,0,.036,.242,brass);disk(0,0,.04,.082,.109,dark);
      disk(0,0,.09,.09,.028,k==="gas-valve"?brass:green);break;
    case "under":case "central":
      for(const x of [-.079,0,.079])disk(x,0,0,.07,.3,ivory);
      box(0,0,.132,.246,.093,.054,green);break;
    case "waste":case "mixer":
      disk(0,0,-.086,.162,.15,dark);disk(0,0,.051,.135,.174,steel);disk(0,0,.146,.14,.02,glass);break;
    case "nas":case "ups":case "hub":case "music":case "switch":case "uplink":case "box":{
      const h=k==="nas"||k==="ups"?.19:.053;
      box(0,0,0,.212,.146,h,dark);
      for(let i=-2;i<=2;i++)box(.033*i,-.073,0,.025,.009,h*.64,glass);
      box(-.079,-.074,h*.39,.012,.004,.004,light);
      break;
    }
    case "baker":case "dish":case "wine":case "shoes":case "safe":
    case "rice-bin":case "bin":case "hvac":{
      const [w,d,h]=({dish:[.59,.51,.72],wine:[.49,.33,.637],safe:[.38,.3,.34],
        shoes:[.55,.28,.51],hvac:[.56,.3,.4]})[k]||[.275,.33,.315];
      const f=front(k==="wine"||k==="safe"?"e":k==="hvac"?"w":"s");
      f(0,0,0,w,d,h,k==="shoes"?wood:steel);
      f(0,d*.5,0,w*.9,.015,h*.91,k==="wine"||k==="safe"?glass:ivory);
      f(0,d*.52,h*.26,w*.56,.027,.019,dark);
      break;
    }
    default: throw Error("Unknown appliance: "+k);
  }
  return out;
}
