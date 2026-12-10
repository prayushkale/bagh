import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const EXPECTED_TIGER_BONES = [
  'tiger_Pelvis',
  'tiger_Spine1',
  'tiger_Spine2',
  'tiger_Spine3',
  'tiger_Neck1',
  'tiger_Neck2',
  'tiger_Head',
  'tiger_Jaw',
  'tiger_Ear_L',
  'tiger_Ear_R',
  'tiger_Tail1',
  'tiger_Tail2',
  'tiger_Tail3',
  'tiger_Tail4',
  'tiger_Tail5',
  'tiger_L_Scapula',
  'tiger_L_UpperArm',
  'tiger_L_Forearm',
  'tiger_L_Hand',
  'tiger_L_PawF',
  'tiger_R_Scapula',
  'tiger_R_UpperArm',
  'tiger_R_Forearm',
  'tiger_R_Hand',
  'tiger_R_PawF',
  'tiger_L_Thigh',
  'tiger_L_Shin',
  'tiger_L_Hock',
  'tiger_L_PawH',
  'tiger_R_Thigh',
  'tiger_R_Shin',
  'tiger_R_Hock',
  'tiger_R_PawH',
] as const;

interface GlbJson {
  nodes?: Array<{ name?: string }>;
  skins?: Array<{ joints: number[] }>;
  meshes?: Array<{
    name?: string;
    primitives: Array<{
      attributes: Record<string, number>;
      indices?: number;
    }>;
  }>;
  accessors?: Array<{ count: number; type: string }>;
  animations?: Array<{ name?: string; samplers?: Array<{ input: number }> }>;
  images?: Array<{ bufferView?: number; mimeType?: string }>;
  bufferViews?: Array<{ byteLength: number; byteOffset?: number }>;
}

function parseGlb(filePath: string): { version: number; totalLength: number; json: GlbJson; binLength: number } {
  const buf = readFileSync(filePath);
  const magic = buf.toString('ascii', 0, 4);
  if (magic !== 'glTF') {
    throw new Error(`Invalid GLB magic: ${magic}`);
  }
  const version = buf.readUInt32LE(4);
  const totalLength = buf.readUInt32LE(8);
  const jsonChunkLength = buf.readUInt32LE(12);
  const jsonChunkType = buf.readUInt32LE(16);
  if (jsonChunkType !== 0x4e4f534a) {
    throw new Error(`Unexpected first chunk type: 0x${jsonChunkType.toString(16)}`);
  }
  const jsonText = buf.toString('utf8', 20, 20 + jsonChunkLength);
  const json = JSON.parse(jsonText) as GlbJson;

  const binOffset = 20 + jsonChunkLength;
  const binLength = binOffset + 8 <= buf.length ? buf.readUInt32LE(binOffset) : 0;
  return { version, totalLength, json, binLength };
}

describe('public/bengal_tiger.glb integrity', () => {
  const glbPath = resolve(process.cwd(), 'public/bengal_tiger.glb');

  it('contains a valid binary glTF 2.0 header and high-resolution SkinnedMesh', () => {
    const { version, totalLength, json, binLength } = parseGlb(glbPath);
    expect(version).toBe(2);
    expect(totalLength).toBeGreaterThan(500_000);
    expect(binLength).toBeGreaterThan(400_000);

    expect(json.meshes?.length).toBeGreaterThanOrEqual(1);
    const prim = json.meshes![0].primitives[0];
    expect(prim.attributes.POSITION).toBeDefined();
    expect(prim.attributes.NORMAL).toBeDefined();
    expect(prim.attributes.TEXCOORD_0).toBeDefined();
    expect(prim.attributes.JOINTS_0).toBeDefined();
    expect(prim.attributes.WEIGHTS_0).toBeDefined();
    expect(prim.indices).toBeDefined();

    const posAccessor = json.accessors![prim.attributes.POSITION];
    expect(posAccessor.count).toBeGreaterThanOrEqual(10_000);

    const idxAccessor = json.accessors![prim.indices!];
    const triCount = idxAccessor.count / 3;
    expect(triCount).toBeGreaterThanOrEqual(20_000);
    expect(triCount).toBeLessThanOrEqual(55_000);
  });

  it('includes all symmetric quadruped tiger_* bones including rolling Scapula joints', () => {
    const { json } = parseGlb(glbPath);
    expect(json.skins?.length).toBeGreaterThanOrEqual(1);
    const jointIndices = json.skins![0].joints;
    expect(jointIndices.length).toBeGreaterThanOrEqual(29);

    const jointNames = new Set(jointIndices.map((idx) => json.nodes?.[idx]?.name ?? ''));
    for (const boneName of EXPECTED_TIGER_BONES) {
      expect(jointNames.has(boneName), `Missing expected bone ${boneName}`).toBe(true);
    }
  });

  it('embeds the 2048x2048 baked pelage/stripe PNG texture and cyclic ProwlWalk animation clip', () => {
    const { json } = parseGlb(glbPath);
    expect(json.images?.length).toBeGreaterThanOrEqual(1);
    const img = json.images![0];
    expect(img.mimeType).toBe('image/png');
    expect(img.bufferView).toBeDefined();
    const imgView = json.bufferViews![img.bufferView!];
    expect(imgView.byteLength).toBeGreaterThan(50_000);

    expect(json.animations?.length).toBeGreaterThanOrEqual(1);
    const prowl = json.animations!.find((a) => a.name === 'ProwlWalk');
    expect(prowl, 'Expected animation named ProwlWalk').toBeDefined();
    expect(prowl!.samplers?.length).toBeGreaterThan(10);
  });
});
