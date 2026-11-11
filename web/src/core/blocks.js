// Block registry. Gameplay data only: rendering (textures, colours) lives in
// the render layer and looks blocks up by `name`.
//
// hardness / requiresTool / friction follow MC's Blocks.java values for the
// equivalent block. `tool` is the tool type that mines it fastest.

const defs = [];
const byName = new Map();

function def(name, props) {
  const block = Object.freeze({
    id: defs.length,
    name,
    solid: true, // has a collision box (full cube)
    opaque: true, // hides neighbouring faces
    targetable: true, // the crosshair ray can hit it
    replaceable: false, // placing into it is allowed (air, water)
    hardness: 1,
    requiresTool: false,
    tool: null, // 'pickaxe' | 'shovel' | 'axe' | null
    friction: 0.6,
    sound: 'stone',
    ...props,
  });
  defs.push(block);
  byName.set(name, block);
  return block.id;
}

export const AIR = def('air', { solid: false, opaque: false, targetable: false, replaceable: true, hardness: 0, sound: null });
export const STONE = def('stone', { hardness: 1.5, requiresTool: true, tool: 'pickaxe' });
export const GRASS = def('grass', { hardness: 0.6, tool: 'shovel', sound: 'grass' });
export const DIRT = def('dirt', { hardness: 0.5, tool: 'shovel', sound: 'gravel' });
export const COBBLESTONE = def('cobblestone', { hardness: 2.0, requiresTool: true, tool: 'pickaxe' });
export const PLANKS = def('planks', { hardness: 2.0, tool: 'axe', sound: 'wood' });
export const BEDROCK = def('bedrock', { hardness: -1 });
export const SAND = def('sand', { hardness: 0.5, tool: 'shovel', sound: 'sand' });
export const GRAVEL = def('gravel', { hardness: 0.6, tool: 'shovel', sound: 'gravel' });
export const WATER = def('water', {
  solid: false, opaque: false, targetable: false, replaceable: true, hardness: -1, sound: null, liquid: true,
});
export const LOG = def('log', { hardness: 2.0, tool: 'axe', sound: 'wood' });
export const LEAVES = def('leaves', { hardness: 0.2, opaque: false, sound: 'grass' });
export const COAL_ORE = def('coal_ore', { hardness: 3.0, requiresTool: true, tool: 'pickaxe' });
export const IRON_ORE = def('iron_ore', { hardness: 3.0, requiresTool: true, tool: 'pickaxe' });
export const SNOW = def('snow', { hardness: 0.2, requiresTool: true, tool: 'shovel', sound: 'snow' });
export const GLASS = def('glass', { hardness: 0.3, opaque: false, sound: 'glass' });
export const ICE = def('ice', { hardness: 0.5, opaque: false, tool: 'pickaxe', friction: 0.98, sound: 'glass' });
// Plants (MC Blocks.SHORT_GRASS / DANDELION / POPPY / CORNFLOWER): no collision,
// instant break, grass sounds, drawn as two crossed planes. Only grass is replaceable.
const plant = (props) => ({ solid: false, opaque: false, hardness: 0, sound: 'grass', shape: 'cross', plant: true, ...props });
export const TALL_GRASS = def('tall_grass', plant({ replaceable: true }));
export const DANDELION = def('dandelion', plant({}));
export const POPPY = def('poppy', plant({}));
export const CORNFLOWER = def('cornflower', plant({}));
export const SANDSTONE = def('sandstone', { hardness: 0.8, requiresTool: true, tool: 'pickaxe' }); // MC Blocks.SANDSTONE strength 0.8

export const BLOCKS = Object.freeze(defs);
export const blockDef = (id) => defs[id] ?? defs[AIR];
export const blockByName = (name) => byName.get(name);
