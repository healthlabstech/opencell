// Materials for the cell, after the design renders: matte modelling clay with a fine grain, soft frosted cytoplasm, and clear thick glass.
// The grain is a procedural height field in object space, turned into a normal change with screen-space derivatives
// (the same trick three.js uses for bump maps), so it needs no textures or UVs and stays put when the camera moves.
import * as THREE from "three";

const NOISE = /* glsl */ `
varying vec3 vClayPos;
uniform float uGrain; uniform float uGrainFreq; uniform float uLump; uniform float uPits;
float h3(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float vn(vec3 x){ vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(h3(i), h3(i + vec3(1,0,0)), f.x), mix(h3(i + vec3(0,1,0)), h3(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(h3(i + vec3(0,0,1)), h3(i + vec3(1,0,1)), f.x), mix(h3(i + vec3(0,1,1)), h3(i + vec3(1,1,1)), f.x), f.y), f.z); }
float clayH(vec3 p){
  float g = vn(p * uGrainFreq) * 0.6 + vn(p * uGrainFreq * 2.1) * 0.3 + vn(p * uGrainFreq * 4.3) * 0.1;
  float l = vn(p * 9.0) * 0.7 + vn(p * 19.0) * 0.3;
  float h = g * uGrain + l * uLump;
  // small round pits, like the nuclear pores in the render
  if (uPits > 0.0) { vec3 q = p * 26.0; vec3 c = floor(q) + 0.5; float r = h3(c); vec3 d = q - c - (vec3(h3(c + 3.1), h3(c + 7.7), h3(c + 1.3)) - 0.5) * 0.5;
    if (r > 0.62) h -= uPits * smoothstep(0.24, 0.05, length(d)); }
  return h;
}
vec3 clayBump(vec3 surf_pos, vec3 surf_norm, vec2 dHdxy, float faceDirection){
  vec3 vSigmaX = normalize(dFdx(surf_pos)); vec3 vSigmaY = normalize(dFdy(surf_pos)); vec3 vN = surf_norm;
  vec3 R1 = cross(vSigmaY, vN); vec3 R2 = cross(vN, vSigmaX); float fDet = dot(vSigmaX, R1) * faceDirection;
  vec3 vGrad = sign(fDet) * (dHdxy.x * R1 + dHdxy.y * R2);
  return normalize(abs(fDet) * surf_norm - vGrad);
}`;

/** Matte clay. grain: fine surface tooth; lump: soft hand-made unevenness; pits: pore dimples. */
export function clay(color, o = {}) {
  const { grain = 0.0035, freq = 70, lump = 0.0025, pits = 0, scale = 1, ...rest } = o;
  const m = new THREE.MeshPhysicalMaterial({
    color, roughness: 0.72, metalness: 0, sheen: 0.35, sheenRoughness: 0.75, sheenColor: new THREE.Color("#FFFFFF"),
    specularIntensity: 0.25, envMapIntensity: 0.9, ...rest,
  });
  // the height field is read through screen-space slopes, so these scale it to a visible bump
  const u = { uGrain: { value: grain * 150 }, uGrainFreq: { value: freq }, uLump: { value: lump * 700 }, uPits: { value: pits * 25 }, uPosScale: { value: scale } };
  m.userData.clay = u;
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = "varying vec3 vClayPos; uniform float uPosScale;\n" + sh.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\nvClayPos = position * uPosScale;");
    sh.fragmentShader = NOISE + "\n" + sh.fragmentShader.replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>
      { float hc = clayH(vClayPos); vec2 dh = vec2(dFdx(hc), dFdy(hc));
        // fade the grain out toward the silhouette, where screen-space slopes blow up into sparkles
        dh *= smoothstep(0.15, 0.55, abs(dot(normal, normalize(vViewPosition))));
        normal = clayBump(-vViewPosition, normal, dh, faceDirection); }`);
  };
  m.customProgramCacheKey = () => "clay";
  return m;
}

/** Clear glass that keeps what is inside crisp and true in colour: a nearly invisible body, studio reflections,
 *  and a bright edge where the surface turns away (Fresnel), which is what makes thick glass read as glass. */
export function glassSkin(o = {}) {
  const { edge = 1.4, body = 0.025, tint = "#F7FAFF", ...rest } = o;
  const m = new THREE.MeshPhysicalMaterial({
    color: tint, metalness: 0, roughness: 0.06, transparent: true, opacity: body, depthWrite: false,
    specularIntensity: 1, envMapIntensity: 3.2, clearcoat: 1, clearcoatRoughness: 0.02, ...rest,
  });
  m.userData.edge = { value: edge };
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uEdge = m.userData.edge;
    sh.fragmentShader = "uniform float uEdge;\n" + sh.fragmentShader.replace("#include <opaque_fragment>", `
      // on a light page a glass edge reads as a cool blue-grey band with a bright line inside it, not as white
      // clear in the middle; only a narrow band at the edge, a cool tint with a bright line of light inside it
      float fr = pow(1.0 - abs(dot(normalize(normal), normalize(vViewPosition))), 4.5);
      float line = smoothstep(0.35, 0.75, fr) * (1.0 - smoothstep(0.85, 1.0, fr));
      outgoingLight = mix(outgoingLight, vec3(0.7, 0.79, 0.92), clamp(fr * uEdge, 0.0, 0.6));
      outgoingLight += vec3(1.0) * line * 1.1 * uEdge;
      diffuseColor.a = clamp(diffuseColor.a + fr * uEdge * 0.7 + line * 0.5 * uEdge, 0.0, 1.0);
      #include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => "glassSkin";
  return m;
}

/** Thick, water-clear glass: refracts what is behind it and catches the studio light on its rim. */
export function glass(o = {}) {
  return new THREE.MeshPhysicalMaterial({
    color: "#F4F8FF", metalness: 0, roughness: 0.04, transmission: 1, thickness: 0.18, ior: 1.42,
    attenuationColor: new THREE.Color("#DCE7F8"), attenuationDistance: 4, specularIntensity: 1, envMapIntensity: 2.2,
    clearcoat: 0.4, clearcoatRoughness: 0.05, ...o,
  });
}

/** The cytoplasm the organelles sit in: a pale, frosted fill. */
export function frosted(o = {}) {
  return new THREE.MeshPhysicalMaterial({
    color: "#E4ECF8", metalness: 0, roughness: 0.5, transmission: 0.75, thickness: 0.6, ior: 1.33,
    attenuationColor: new THREE.Color("#CBD9F2"), attenuationDistance: 0.9, envMapIntensity: 0.8, ...o,
  });
}
