import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import type { Pass } from 'three/examples/jsm/postprocessing/Pass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { FINAL_GRADE_FRAG_GLSL, FULLSCREEN_QUAD_VERT_GLSL } from '../shaders/mist.glsl';

export interface ComposerBundle {
  composer: EffectComposer;
  bloomPass: UnrealBloomPass;
  gradePass: ShaderPass;
  setSize: (cssW: number, cssH: number, dpr: number) => void;
  update: (simTime: number, fade: number, reducedMotion?: boolean, roarPulse?: number) => void;
}

export function createPostComposer(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  mistPass: Pass
): ComposerBundle {
  const rt = new THREE.WebGLRenderTarget(2, 2, {
    type: THREE.HalfFloatType,
    depthTexture: new THREE.DepthTexture(2, 2),
  });

  const composer = new EffectComposer(renderer, rt);
  composer.renderTarget2.depthTexture = new THREE.DepthTexture(2, 2);

  const renderPass = new RenderPass(scene, camera);
  composer.addPass(renderPass);
  composer.addPass(mistPass);

  // Tuned jewel-crisp bloom: only true fiery highlights, amber eyes, fireflies & splash crowns glow (never sky/water washout!)
  const bloomPass = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.24, 0.38, 0.92);
  composer.addPass(bloomPass);

  const outputPass = new OutputPass();
  composer.addPass(outputPass);

  const gradePass = new ShaderPass({
    uniforms: {
      tDiffuse: { value: null },
      uTime: { value: 0 },
      uRes: { value: new THREE.Vector2(1440, 900) },
      uFade: { value: 1 },
      uReducedMotion: { value: 0 },
      uRoarPulse: { value: 0 },
    },
    vertexShader: FULLSCREEN_QUAD_VERT_GLSL,
    fragmentShader: FINAL_GRADE_FRAG_GLSL,
  });
  composer.addPass(gradePass);

  return {
    composer,
    bloomPass,
    gradePass,

    setSize(cssW, cssH, dpr) {
      composer.setPixelRatio(dpr);
      composer.setSize(cssW, cssH);
      (gradePass.uniforms.uRes.value as THREE.Vector2).set(cssW * dpr, cssH * dpr);
    },

    update(simTime, fade, reducedMotion = false, roarPulse = 0) {
      gradePass.uniforms.uTime.value = simTime;
      gradePass.uniforms.uFade.value = fade;
      gradePass.uniforms.uReducedMotion.value = reducedMotion ? 1 : 0;
      gradePass.uniforms.uRoarPulse.value = reducedMotion ? 0 : roarPulse;
    },
  };
}
