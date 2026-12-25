import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useRef } from "react";
import { HalfFloatType, MathUtils, Vector2, WebGLRenderTarget } from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { lightingState } from "../lightingState";

/** Bloom strength with house lights down (Movie Mode) and up. The screen and LED strips are the only things bright enough to glow. */
const STRENGTH_DARK = 0.5;
const STRENGTH_LIT = 0.12;
const RADIUS = 0.4;
const THRESHOLD = 0.95;

/**
 * Renders the scene through a bloom pass instead of straight to the canvas.
 * Mounted only while Glow is on, so turning it off costs nothing: the normal render path takes over again.
 */
export function Effects() {
  const gl = useThree((state) => state.gl);
  const scene = useThree((state) => state.scene);
  const camera = useThree((state) => state.camera);
  const size = useThree((state) => state.size);
  const dpr = useThree((state) => state.viewport.dpr);
  const composer = useRef<EffectComposer | null>(null);
  const bloom = useRef<UnrealBloomPass | null>(null);

  useEffect(() => {
    const target = new WebGLRenderTarget(1, 1, { type: HalfFloatType, samples: 4 });
    const instance = new EffectComposer(gl, target);
    instance.addPass(new RenderPass(scene, camera));
    const pass = new UnrealBloomPass(new Vector2(1, 1), STRENGTH_LIT, RADIUS, THRESHOLD);
    instance.addPass(pass);
    instance.addPass(new OutputPass());
    composer.current = instance;
    bloom.current = pass;
    return () => {
      composer.current = null;
      bloom.current = null;
      pass.dispose();
      instance.dispose();
      target.dispose();
    };
  }, [gl, scene, camera]);

  useEffect(() => {
    const instance = composer.current;
    if (!instance) return;
    instance.setPixelRatio(dpr);
    instance.setSize(size.width, size.height);
  }, [size.width, size.height, dpr, gl, scene, camera]);

  // Priority above zero: this takes over rendering from react-three-fiber for as long as it is mounted.
  useFrame((_, delta) => {
    const instance = composer.current;
    const pass = bloom.current;
    if (!instance || !pass) return;
    pass.strength = MathUtils.lerp(STRENGTH_DARK, STRENGTH_LIT, lightingState.level);
    instance.render(delta);
  }, 1);

  return null;
}
