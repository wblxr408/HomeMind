import { ShaderChunk,TextureLoader,RectAreaLight,RectAreaLightUniformsLib } from "./vendor.js";

// r180 stores orthographic sun depth packed into RGBA. Receiver / blocker separation
// widens penumbrae far from the caster, while narrow contacts remain sharp.
const penumbra=`
  if (preciseShadows) {
    vec2 uv = shadowCoord.xy;
    // Estimate comparison depth on the receiver, especially at grazing angles.
    vec3 sx=dFdx(shadowCoord.xyz), sy=dFdy(shadowCoord.xyz);
    vec3 n=cross(sx,sy);
    vec2 slope=abs(n.z)>1e-12 ? clamp(-n.xy/n.z,-2.5,2.5) : vec2(0.);
    vec2 texel = 1. / shadowMapSize;
    vec2 stepUV = 1. / vec2(24.,20.);
    vec2 dir=vec2(1,0);
    mat2 rotation=mat2(-.73737,.67549,-.67549,-.73737);
    float sum=0., count=0.;
    for(int i=0;i<13;i++){
      vec2 tap=uv + dir * stepUV * ((studio?.245:.049)*sqrt(float(i)/12.));
      float dz=54.9*(shadowCoord.z+dot(slope,tap-uv)-unpackRGBAToDepth(texture2D(shadowMap,tap)));
      if(dz>.018){sum+=dz;count+=1.;}
      dir=rotation*dir;
    }
    float gap=sum/max(count,1.);
    vec2 spread=max(texel*1.36,stepUV*(studio ? min(.27,.135*gap) : min(.073,.0105*gap)));
    float visible=0.;
    for(int i=0;i<28;i++){
      vec2 tap=uv + spread*dir*sqrt((float(i)+.5)/28.);
      visible+=texture2DCompare(shadowMap,tap,shadowCoord.z+dot(slope,tap-uv));
      dir=rotation*dir;
    }
    return mix(1.,visible/28.,shadowIntensity);
  }
`;
const shadow=ShaderChunk.shadowmap_pars_fragment.replace("if ( frustumTest ) {","if ( frustumTest ) {"+penumbra);

export function studioShadows(material){
  material.onBeforeCompile=shader=>{
    shader.fragmentShader="const bool preciseShadows=true;const bool studio=true;\n"+
      shader.fragmentShader.replace("#include <shadowmap_pars_fragment>",shadow);
  };
}

// Keep direct sunlight separate: both irradiance atlases were baked without the sun.
// Specular response (window reflections, polish and sheen) is always evaluated live.
const lighting = ShaderChunk.lights_fragment_begin
  .replace("#if ( NUM_DIR_LIGHTS", "vec3 beforeSun=reflectedLight.directDiffuse;\n#if ( NUM_DIR_LIGHTS")
  .replace("#if ( NUM_RECT_AREA_LIGHTS","vec3 sunBounce=reflectedLight.directDiffuse-beforeSun;\n#if ( NUM_RECT_AREA_LIGHTS");

const incident=`
  vec2 atlas=surfaceAtlas;
  if (positionWS.y<.033) {
    vec2 p=vec2(positionWS.x+3.5,-positionWS.z+2.525)/vec2(20.7,13.8);
    atlas=p*vec2(1536.,1024.)/vec2(textureSize(incidentDay,0));
    atlas.y=1.-atlas.y;
  }
  if (atlas.x>0.) {
    vec3 day=texture2D(incidentDay,atlas).rgb;
    vec3 bulb=texture2D(incidentNight,atlas).rgb;
    vec3 incoming=4.*max(vec3(0.),mix(bulb*bulb,day*day,daylight));
    // Retain some live diffuse response to sub-millimetre detail in the normal map.
    vec3 bounced = incoming * material.diffuseColor;
    totalDiffuse=mix(totalDiffuse,bounced+sunBounce,studio ? .26 : .87);
    float cavity=dot(incoming,vec3(.3,.59,.11));
    totalSpecular*=.21+.79*smoothstep(.02,.42,cavity);
  }
`;

export async function lightInterior(scene,model){
  const maps=await Promise.all(["Day","Night"].map(key=>new TextureLoader().loadAsync("./"+key+".webp")));
  maps.forEach(m=>{m.flipY=false;m.anisotropy=4;});
  const uniforms={incidentDay:{value:maps[0]},incidentNight:{value:maps[1]},
    daylight:{value:1}, preciseShadows:{value:true}, studio:{value:false}};
  model.traverse(o=>{
    if(!o.isMesh)return;
    const material=o.material, geo=o.geometry;
    if(geo.attributes.uv1)geo.setAttribute("incidentUV",geo.attributes.uv1);
    material.defaultAttributeValues={incidentUV:[0,0]};
    material.onBeforeCompile=shader=>{
      Object.assign(shader.uniforms,uniforms);
      const varyings="varying vec3 positionWS; varying vec2 surfaceAtlas;\n";
      shader.vertexShader="attribute vec2 incidentUV;\n"+varyings+shader.vertexShader.replace(
        "#include <worldpos_vertex>",
        "#include <worldpos_vertex>\npositionWS=(modelMatrix*vec4(transformed,1.)).xyz;surfaceAtlas=incidentUV;");
      shader.fragmentShader="uniform bool preciseShadows,studio;uniform float daylight; uniform sampler2D incidentDay,incidentNight;\n"+
        varyings+shader.fragmentShader
        .replace("#include <shadowmap_pars_fragment>",shadow)
        .replace("#include <lights_fragment_begin>",lighting)
        .replace("#include <transmission_fragment>",incident+"\n#include <transmission_fragment>");
    };
  });

  // The nearest portals approximate the large, bright rectangle reflected in satin oak
  // and leather. The diffuse atlases contain the actual occlusion from the furnishings.
  RectAreaLightUniformsLib.init();
  const portals=[[9.26,0,2.86],[1.64,0,1.95],[5.42,0,1.65],[-1.53,0,1.18],
    [4.13,8.8,1.95],[9.91,8.8,2.16],[14.22,9.5,1.9],[-1.36,8.8,1.72],[7.02,8.8,1]];
  const windows=Array.from({length:2},()=>{const a=new RectAreaLight(0xe6efff,1,1,1.82);scene.add(a);return a;});
  return (x,y,mode,fine,studio=false)=>{
    const day=[1,1.35,.74,0][mode];
    uniforms.preciseShadows.value=fine;
    uniforms.daylight.value=day;
    uniforms.studio.value=studio;
    const rank=portals.map(p=>({p,d:Math.hypot((p[0]-x)*1.95,p[1]-y)})).sort((a,b)=>a.d-b.d);
    windows.forEach((l,i)=>{
      const {p:[u,v,w],d}=rank[i];
      l.width=w;l.position.set(u,1.55,-v);
      l.rotation.y=v?Math.PI:0;
      l.intensity=studio ? 0 : (.072+day*3.13)*Math.min(1,(rank[2].d-d)/1.45);
    });
  };
}
