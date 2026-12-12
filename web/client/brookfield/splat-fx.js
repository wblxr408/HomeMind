import { Color, InstancedMesh, MeshStandardMaterial, Object3D, PlaneGeometry, Vector3 } from "./vendor.js";

// Lazy, time-sliced area-weighted surface sampler + distance-culled 2D Gaussian splats.
// Zero work on initial page load: builds incrementally during idle frames or on first use.
function extractPixels(texture, cache) {
  if (!texture || !texture.image) return null;
  if (cache.has(texture)) return cache.get(texture);
  try {
    const img = texture.image;
    const size = 16;
    const c = document.createElement("canvas");
    c.width = size;
    c.height = size;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, size, size);
    const data = ctx.getImageData(0, 0, size, size).data;
    const entry = { data, size };
    cache.set(texture, entry);
    return entry;
  } catch {
    cache.set(texture, null);
    return null;
  }
}

export function createSplatSystem(scene, model, { maxSplats = 12000, onReady } = {}) {
  const uniforms = {
    uSplatMode: { value: 0 },
    uWarp: { value: 0 },
    uTime: { value: 0 },
    uSize: { value: 1.0 },
    uNight: { value: 0 },
    uMaxDist: { value: 11.5 },
    uOrigin: { value: new Vector3() },
    uTarget: { value: new Vector3() },
  };

  const material = new MeshStandardMaterial({
    color: 0xffffff,
    roughness: 1,
    metalness: 0,
    transparent: true,
    depthWrite: false,
    depthTest: true,
  });

  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
        uniform float uSplatMode;
        uniform float uWarp;
        uniform float uTime;
        uniform float uSize;
        uniform float uMaxDist;
        uniform vec3 uOrigin;
        uniform vec3 uTarget;
        varying vec2 vSplatUv;
        varying float vSplatAlpha;
        varying float vWarpGlow;`
      )
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        vSplatUv = position.xy * 2.0;`
      )
      .replace(
        "#include <project_vertex>",
        `vec4 mvPosition = vec4(0.0, 0.0, -1.0, 1.0);
        vec3 splatCenter = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        vec3 toCam = splatCenter - cameraPosition;
        float distSq = dot(toCam, toCam);
        float maxD = uMaxDist;
        // Fast vertex-stage distance culling to eliminate distant overdraw
        if (distSq > maxD * maxD || distSq < 0.025) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          vSplatAlpha = 0.0;
          vWarpGlow = 0.0;
        } else {
          float distCam = sqrt(distSq);
          float sx = length(instanceMatrix[0].xyz);
          float sy = length(instanceMatrix[1].xyz);
          float h = fract(sin(dot(splatCenter, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
          float h2 = fract(h * 43.17 + 0.13);

          vec3 travel = uTarget - uOrigin;
          float travelLen = length(travel);
          vec3 travelDir = travelLen > 0.001 ? travel / travelLen : vec3(0.0, 0.0, -1.0);

          float warpEnv = uWarp * smoothstep(0.0, 0.2, uWarp);
          float swirlPhase = uTime * 3.0 + h * 6.283185;
          vec3 swirl = vec3(cos(swirlPhase), sin(swirlPhase * 0.7) * 0.45, sin(swirlPhase)) * (0.09 + 0.18 * h2);
          vec3 streak = travelDir * ((h - 0.5) * 0.75 * warpEnv);
          vec3 worldPos = splatCenter + (swirl + streak) * warpEnv;

          mvPosition = viewMatrix * vec4(worldPos, 1.0);
          // Cull splats behind the camera before fragment rasterization
          if (mvPosition.z > -0.16) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            vSplatAlpha = 0.0;
            vWarpGlow = 0.0;
          } else {
            float rad = sx * uSize * mix(1.0, 1.32 + 0.28 * h2, warpEnv);
            float aspect = clamp(sy / max(sx, 0.0001), 0.62, 1.68);
            float ang = h * 6.283185 + warpEnv * (h2 - 0.5) * 1.2;
            float ca = cos(ang), sa = sin(ang);
            vec2 local = vec2(position.x * rad * aspect * mix(1.0, 1.35, warpEnv), position.y * rad);
            vec2 rot = vec2(local.x * ca - local.y * sa, local.x * sa + local.y * ca);
            mvPosition.xy += rot;
            gl_Position = projectionMatrix * mvPosition;

            float nearFade = smoothstep(0.22, 0.68, distCam);
            float farFade = 1.0 - smoothstep(maxD * 0.68, maxD, distCam);
            float modeAlpha = mix(0.0, 0.88, uSplatMode);
            float warpAlpha = warpEnv * (0.55 + 0.45 * h) * (1.0 - uSplatMode * 0.25);
            vSplatAlpha = clamp(max(modeAlpha, warpAlpha), 0.0, 0.94) * nearFade * farFade;
            vWarpGlow = warpEnv * (0.35 + 0.65 * h2);
          }
        }`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        uniform float uNight;
        varying vec2 vSplatUv;
        varying float vSplatAlpha;
        varying float vWarpGlow;`
      )
      .replace(
        "#include <opaque_fragment>",
        `if (vSplatAlpha < 0.02) discard;
        float r2 = dot(vSplatUv, vSplatUv);
        if (r2 > 1.0) discard;
        float gauss = exp(-r2 * 3.8);
        float alpha = gauss * vSplatAlpha;
        if (alpha < 0.025) discard;
        vec3 baseCol = vColor.rgb;
        vec3 litCol = mix(baseCol * 1.12, baseCol * vec3(0.54, 0.48, 0.42) + vec3(0.03, 0.022, 0.012), uNight);
        vec3 warpTint = vec3(1.08, 0.88, 0.55);
        vec3 finalCol = mix(litCol, mix(litCol, warpTint, 0.34), vWarpGlow * (0.45 + 0.55 * gauss));
        gl_FragColor = vec4(finalCol, alpha);`
      );
  };

  // Teleport landing reticle on walkable floor (lightweight, always ready immediately)
  const reticleUniforms = { uTime: { value: 0 } };
  const reticleMat = new MeshStandardMaterial({
    color: 0xefd296,
    transparent: true,
    depthWrite: false,
    depthTest: true,
  });
  reticleMat.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, reticleUniforms);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec2 vRingUv;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvRingUv = position.xy * 2.0;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform float uTime;\nvarying vec2 vRingUv;")
      .replace(
        "#include <opaque_fragment>",
        `float d = length(vRingUv);
        if (d > 1.0) discard;
        float pulse = 0.5 + 0.5 * sin(uTime * 3.6);
        float outer = exp(-pow((d - (0.76 + 0.04 * pulse)) * 13.0, 2.0));
        float inner = exp(-pow((d - 0.34) * 18.0, 2.0)) * 0.7;
        float core = exp(-d * d * 36.0) * 0.85;
        float alpha = clamp(outer + inner + core, 0.0, 1.0) * 0.92;
        if (alpha < 0.02) discard;
        gl_FragColor = vec4(vec3(0.98, 0.85, 0.56), alpha);`
      );
  };
  const dummy = new Object3D();
  const reticle = new InstancedMesh(new PlaneGeometry(0.54, 0.54), reticleMat, 1);
  dummy.position.set(0, 0, 0);
  dummy.rotation.set(-Math.PI / 2, 0, 0);
  dummy.scale.set(1, 1, 1);
  dummy.updateMatrix();
  reticle.setMatrixAt(0, dummy.matrix);
  reticle.instanceMatrix.needsUpdate = true;
  reticle.frustumCulled = false;
  reticle.renderOrder = 12;
  reticle.visible = false;
  scene.add(reticle);

  const splatBg = new Color(0x161d1a);
  let splatMode = false;
  let mesh = null;
  let building = false;
  let built = false;
  let disposed = false;
  let idleHandle = 0;

  // Time-sliced lazy builder: samples surfaces in <= 6ms slices so UI never freezes.
  function startBuild(urgent = false) {
    if (built || building || disposed) return;
    building = true;
    model.updateMatrixWorld(true);

    const meshList = [];
    model.traverse(o => {
      if (!o.isMesh || !o.geometry?.attributes?.position) return;
      const parts = (o.material?.name || "").split("@");
      if (parts[0] === "Window glass" || parts[0] === "Shower glass") return;
      if (parts[2] === "edge" || parts[2] === "roof") return;
      const pos = o.geometry.attributes.position;
      const idx = o.geometry.index;
      const triCount = idx ? Math.floor(idx.count / 3) : Math.floor(pos.count / 3);
      if (triCount > 0) meshList.push({ mesh: o, triCount });
    });

    const texCache = new Map();
    const va = new Vector3(), vb = new Vector3(), vc = new Vector3();
    const ab = new Vector3(), ac = new Vector3(), cross = new Vector3();
    const entries = [];
    let totalWeight = 0;
    let phase = 0; // 0 = measure sampled triangle areas, 1 = sample splats
    let mi = 0;
    const positions = [];
    const colors = [];
    const scales = [];
    let seed = 1337;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    function pickTri(areas, target) {
      let lo = 0, hi = areas.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (areas[mid] < target) lo = mid + 1;
        else hi = mid;
      }
      return lo;
    }

    function finish() {
      if (disposed) return;
      const count = positions.length / 3;
      mesh = new InstancedMesh(new PlaneGeometry(1, 1), material, Math.max(1, count));
      mesh.frustumCulled = false;
      mesh.renderOrder = 10;
      const col = new Color();
      const d = new Object3D();
      for (let i = 0; i < count; i++) {
        d.position.set(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]);
        d.scale.set(scales[i * 2], scales[i * 2 + 1], 1);
        d.updateMatrix();
        mesh.setMatrixAt(i, d.matrix);
        col.setRGB(colors[i * 3], colors[i * 3 + 1], colors[i * 3 + 2]);
        mesh.setColorAt(i, col);
      }
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.visible = splatMode || uniforms.uWarp.value > 0.005;
      scene.add(mesh);
      built = true;
      building = false;
      if (splatMode) setMode(true);
      if (onReady) onReady();
    }

    function step() {
      if (disposed) return;
      const budget = urgent ? 18 : 5;
      const t0 = performance.now();

      while (phase === 0 && mi < meshList.length) {
        const { mesh: o, triCount } = meshList[mi++];
        const pos = o.geometry.attributes.position;
        const idx = o.geometry.index;
        // Stride very dense sub-meshes so area measurement stays instant
        const stride = Math.max(1, Math.floor(triCount / 220));
        const sampled = Math.ceil(triCount / stride);
        const areas = new Float32Array(sampled);
        const triIdx = new Uint32Array(sampled);
        let meshArea = 0;
        let s = 0;
        for (let t = 0; t < triCount; t += stride) {
          const i0 = idx ? idx.getX(t * 3) : t * 3;
          const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
          const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
          va.fromBufferAttribute(pos, i0).applyMatrix4(o.matrixWorld);
          vb.fromBufferAttribute(pos, i1).applyMatrix4(o.matrixWorld);
          vc.fromBufferAttribute(pos, i2).applyMatrix4(o.matrixWorld);
          ab.subVectors(vb, va);
          ac.subVectors(vc, va);
          const area = 0.5 * cross.crossVectors(ab, ac).length() * stride;
          meshArea += area + 0.0005;
          areas[s] = meshArea;
          triIdx[s] = t;
          s++;
        }
        if (meshArea > 0) {
          entries.push({ mesh: o, areas, triIdx, meshArea });
          totalWeight += meshArea;
        }
        if (performance.now() - t0 > budget) {
          schedule(step);
          return;
        }
      }

      if (phase === 0) { phase = 1; mi = 0; }

      while (phase === 1 && mi < entries.length) {
        const { mesh: o, areas, triIdx, meshArea } = entries[mi++];
        const quota = Math.max(1, Math.round((meshArea / totalWeight) * maxSplats));
        const pos = o.geometry.attributes.position;
        const uv = o.geometry.attributes.uv;
        const idx = o.geometry.index;
        const mat = o.material;
        const matCol = mat.color || new Color(0xc8bba8);
        const tex = extractPixels(mat.map, texCache);

        for (let k = 0; k < quota && positions.length < maxSplats * 3; k++) {
          const slot = pickTri(areas, rand() * meshArea);
          const t = triIdx[slot];
          const i0 = idx ? idx.getX(t * 3) : t * 3;
          const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
          const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;

          let r1 = rand(), r2 = rand();
          if (r1 + r2 > 1) { r1 = 1 - r1; r2 = 1 - r2; }
          const r0 = 1 - r1 - r2;

          va.fromBufferAttribute(pos, i0);
          vb.fromBufferAttribute(pos, i1);
          vc.fromBufferAttribute(pos, i2);
          ab.set(
            va.x * r0 + vb.x * r1 + vc.x * r2,
            va.y * r0 + vb.y * r1 + vc.y * r2,
            va.z * r0 + vb.z * r1 + vc.z * r2
          ).applyMatrix4(o.matrixWorld);
          if (ab.y < -0.25 || ab.y > 3.25) continue;

          let r = matCol.r, g = matCol.g, b = matCol.b;
          if (tex && uv) {
            const u = ((uv.getX(i0) * r0 + uv.getX(i1) * r1 + uv.getX(i2) * r2) % 1 + 1) % 1;
            const v = ((uv.getY(i0) * r0 + uv.getY(i1) * r1 + uv.getY(i2) * r2) % 1 + 1) % 1;
            const tx = Math.min(tex.size - 1, Math.floor(u * tex.size));
            const ty = Math.min(tex.size - 1, Math.floor((1 - v) * tex.size));
            const off = (ty * tex.size + tx) * 4;
            r *= Math.pow(tex.data[off] / 255, 2.2);
            g *= Math.pow(tex.data[off + 1] / 255, 2.2);
            b *= Math.pow(tex.data[off + 2] / 255, 2.2);
          }

          const shade = 0.76 + 0.36 * Math.max(0, Math.min(1, ab.y / 2.65));
          positions.push(ab.x, ab.y, ab.z);
          colors.push(
            Math.min(1.35, r * shade),
            Math.min(1.35, g * shade),
            Math.min(1.35, b * shade)
          );
          const sx = 0.105 + rand() * 0.085;
          const sy = sx * (0.7 + rand() * 0.6);
          scales.push(sx, sy);
        }

        if (performance.now() - t0 > budget) {
          schedule(step);
          return;
        }
      }

      finish();
    }

    function schedule(fn) {
      if (urgent) idleHandle = requestAnimationFrame(fn);
      else if (typeof requestIdleCallback === "function") idleHandle = requestIdleCallback(fn, { timeout: 120 });
      else idleHandle = setTimeout(fn, 16);
    }

    schedule(step);
  }

  function setMode(enabled, overview = false) {
    splatMode = Boolean(enabled);
    if (splatMode && !built) startBuild(true);
    uniforms.uSplatMode.value = splatMode ? 1 : 0;
    uniforms.uSize.value = splatMode ? (overview ? 2.15 : 1.75) : 1.0;
    uniforms.uMaxDist.value = overview ? 45.0 : 11.5;
    model.visible = !(splatMode && built);
    if (mesh) mesh.visible = splatMode || uniforms.uWarp.value > 0.005;
    if (splatMode && built && !overview) scene.background = splatBg;
    else if (!overview && scene.environment) scene.background = scene.environment;
  }

  function setWarp(amount, origin, target) {
    const clamped = Math.max(0, Math.min(1, amount));
    if (clamped > 0.01 && !built) startBuild(false);
    uniforms.uWarp.value = clamped;
    if (origin) uniforms.uOrigin.value.copy(origin);
    if (target) uniforms.uTarget.value.copy(target);
    if (mesh) mesh.visible = splatMode || clamped > 0.005;
  }

  function setNight(isNight) {
    uniforms.uNight.value = isNight ? 1 : 0;
  }

  let rx = 0, ry = 0;
  function setReticle(bx, by, visible) {
    const vis = Boolean(visible);
    if (!vis && !reticle.visible) return false;
    if (vis && reticle.visible && Math.hypot(bx - rx, by - ry) < 0.03) return false;
    reticle.visible = vis;
    if (vis) {
      rx = bx; ry = by;
      reticle.position.set(bx, 0.025, -by);
    }
    return true;
  }

  function update(timeSec) {
    uniforms.uTime.value = timeSec;
    reticleUniforms.uTime.value = timeSec;
  }

  // Only request continuous redraws when an active warp animation is running!
  function needsContinuousFrame() {
    return uniforms.uWarp.value > 0.005;
  }

  function dispose() {
    disposed = true;
    if (idleHandle) {
      if (typeof cancelIdleCallback === "function") cancelIdleCallback(idleHandle);
      cancelAnimationFrame(idleHandle);
      clearTimeout(idleHandle);
    }
    if (mesh) mesh.geometry.dispose();
    material.dispose();
    reticle.geometry.dispose();
    reticleMat.dispose();
  }

  return {
    prefetch: () => startBuild(false),
    setMode,
    setWarp,
    setNight,
    setReticle,
    update,
    needsContinuousFrame,
    isSplatMode: () => splatMode,
    isReady: () => built,
    dispose,
  };
}
