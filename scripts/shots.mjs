import {effects, breakingThings} from "./integrations.mjs";
import {t as sbsI18n} from "./i18n.mjs";

export const MODULE_ID = "swade-better-called-shots";
export const EFFECTS = "swade-better-effects";
export const QUERY = `${MODULE_ID}.resolveDamage`;

export const SCALES = [
  {value: -6, get label() { return sbsI18n("swade-better-called-shots.UI.Tiny_37616f6478"); }, get examples() { return sbsI18n("swade-better-called-shots.UI.Pistolkeywatch_c6c66f966f"); }},
  {value: -4, get label() { return sbsI18n("swade-better-called-shots.UI.VerySmall_f151740336"); }, get examples() { return sbsI18n("swade-better-called-shots.UI.Daggerholstercanteen_ab8d83dd26"); }},
  {value: -2, get label() { return sbsI18n("swade-better-called-shots.UI.Small_5263293fc2"); }, get examples() { return sbsI18n("swade-better-called-shots.UI.Swordshieldbackpack_f45e7d9677"); }},
  {value: 0, get label() { return sbsI18n("swade-better-called-shots.UI.Normal_a7248eeb45"); }, get examples() { return sbsI18n("swade-better-called-shots.UI.Riflecasetrunklongbow_ba20864196"); }},
  {value: 2, get label() { return sbsI18n("swade-better-called-shots.UI.Large_ab80540d98"); }, get examples() { return sbsI18n("swade-better-called-shots.UI.Cratelargechest_df4c02e1f9"); }},
  {value: 4, get label() { return sbsI18n("swade-better-called-shots.UI.Huge_f171571d73"); }, get examples() { return sbsI18n("swade-better-called-shots.UI.Fieldcannonwagon_05a8b60df9"); }},
  {value: 6, get label() { return sbsI18n("swade-better-called-shots.UI.Gargantuan_a36912afd6"); }, get examples() { return sbsI18n("swade-better-called-shots.UI.Siegetowershipsmast_7628a52e5f"); }}
];

export const MODES = [
  {key: "carried", get label() { return sbsI18n("swade-better-called-shots.UI.Carried_4014b8870c"); }}, {key: "offHand", get label() { return sbsI18n("swade-better-called-shots.UI.OffHand_a7bac73edb"); }},
  {key: "mainHand", get label() { return sbsI18n("swade-better-called-shots.UI.MainHand_ed3897f136"); }}, {key: "twoHands", get label() { return sbsI18n("swade-better-called-shots.UI.TwoHands_e3e5ec9b38"); }}
];

const LOCATIONS = [
  {id: "hand", get name() { return sbsI18n("swade-better-called-shots.UI.Hand_fa18c06733"); }, location: "arms", attack: -4, damage: 0},
  {id: "head", get name() { return sbsI18n("swade-better-called-shots.UI.Head_9bb0aacc6d"); }, location: "head", attack: -4, damage: 4},
  {id: "vitals", get name() { return sbsI18n("swade-better-called-shots.UI.Vitals_85ff45d0c4"); }, location: "torso", attack: -4, damage: 4},
  {id: "limbs", get name() { return sbsI18n("swade-better-called-shots.UI.Limbs_2f144d15a9"); }, attack: -2, damage: 0},
  {id: "unarmoured-area", get name() { return sbsI18n("swade-better-called-shots.UI.UnarmouredArea_305116a48e"); }, attack: -6, damage: 0}
];

export const isCreature = actor => ["character", "npc"].includes(actor?.type);
export const isGear = item => ["gear", "weapon", "armor", "shield", "consumable"].includes(item?.type);
export const scaleOf = actor => Number(actor?.system.stats?.scale ?? actor?.system.scale ?? 0);
export const signed = value => value > 0 ? `+${value}` : String(value);
export const scaleLabel = value => SCALES.find(scale => scale.value === value)?.label ?? signed(value);

function number(value, fallback = 0) {
  return value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value)) ? Number(value) : fallback;
}

function equipMode(item) {
  const {OFF_HAND, EQUIPPED, MAIN_HAND, TWO_HANDS} = CONFIG.SWADE.CONST.EQUIP_STATE;
  switch (item.system.equipStatus) {
    case OFF_HAND: return MODES[1];
    case EQUIPPED: return item.type === "shield" ? MODES[1] : MODES[0];
    case MAIN_HAND: return MODES[2];
    case TWO_HANDS: return MODES[3];
    default: return MODES[0];
  }
}

export function gearSettings(item) {
  const saved = item.getFlag(MODULE_ID, "shot") ?? {};
  const material = breakingThings()?.getObjectStats(item);
  const derivedScale = item.type === "armor" ? scaleOf(item.actor) : -2;
  return {
    hardness: material?.hardness ?? Math.max(0, number(saved.hardness, 5)),
    material,
    heavy: item.system.isHeavyArmor ?? (item.type !== "armor" && saved.heavy === true),
    allowCalledShots: saved.allowCalledShots ?? (item.type !== "armor"),
    scale: number(saved.scale, derivedScale),
    derivedScale,
    scaleOverride: saved.scale ?? null,
    deriveAttack: saved.deriveAttack !== false,
    attack: number(saved.attack),
    damage: number(saved.damage),
    equipAffects: saved.equipAffects === true,
    adjustments: Object.fromEntries(MODES.map(({key}) => [key, number(saved.adjustments?.[key])])),
    flags: Array.isArray(saved.flags) ? saved.flags : [],
    notes: Array.isArray(saved.notes) ? saved.notes : []
  };
}

export function generatedGearFlags(item) {
  if (item?.type !== "armor") return [];
  const flags = ["armor", ...Object.entries(item.system.locations ?? {}).filter(([, covered]) => covered).map(([key]) => `armor-${key}`)];
  if (item.getFlag(MODULE_ID, "shot")?.allowCalledShots) flags.push("called-shot");
  return flags;
}

export function damageRuleSettings(item, key) {
  const saved = item.getFlag(MODULE_ID, key) ?? {};
  const flags = [...new Set((Array.isArray(saved.flags) ? saved.flags : String(saved.flags ?? "").split(","))
    .map(effects().normalizePattern).filter(Boolean))];
  return {value: Math.max(0, number(saved.value, 4)), flags};
}

function equippedArmour(actor, items = actor.itemTypes.armor) {
  const {EQUIPPED} = CONFIG.SWADE.CONST.EQUIP_STATE;
  return items.filter(item => item.system.equipStatus === EQUIPPED && (item.system.quantity ?? 1) > 0);
}

function actorWithEquippedArmour(actor) {
  const types = actor.itemTypes;
  const equipped = {...types, armor: equippedArmour(actor, types.armor)};
  // Use SWADE's stacking and armour effects with the stricter equipment filter.
  return new Proxy(actor, {get(target, key) {
    return key === "itemTypes" ? equipped : Reflect.get(target, key, target);
  }});
}

function armourFor(actor, location, {exposedFace = false} = {}) {
  if (!location) return {armour: 0, heavy: false, worn: []};
  const worn = actor.itemTypes.armor.filter(item => item.system.locations[location]
    && (!exposedFace || item.system.isNaturalArmor));
  const armour = exposedFace
    ? worn.reduce((total, item) => total + item.system.armor, 0)
    : Math.max(0, number(actor.calcArmor(location)));
  const heavy = armour > 0 && worn.some(item => item.system.isHeavyArmor && item.system.armor > 0);
  return {armour, heavy, worn};
}

function hasVitals(actor) {
  return !actor.items.some(item => ["ancestry", "ability", "edge"].includes(item.type)
    && (["construct", "undead", "no-vital-organs"].includes(item.system.swid)
    || ["construct", "undead", "no vital organs"].includes(item.name.trim().toLowerCase())))
    && !actor.getFlag(EFFECTS, "tags")?.includes("no-vitals");
}

export function actorLocations(actor, {headHelmet, id: selectedId} = {}) {
  if (actor?.type === "vehicle") {
    const parts = game.modules.get("swade-better-vehicles")?.api?.vehicleLocations?.(actor) ?? [];
    return selectedId ? parts.filter(part => part.id === selectedId) : parts;
  }
  if (!isCreature(actor)) return [];
  const definitions = selectedId ? LOCATIONS.filter(definition => definition.id === selectedId) : LOCATIONS;
  if (!definitions.length) return [];
  const equipped = actorWithEquippedArmour(actor);
  const savedLocations = actor.getFlag(MODULE_ID, "locations") ?? {};
  const helmetMode = (headHelmet ?? savedLocations.head?.helmet) === "opened" ? "opened" : "closed";
  const living = !definitions.some(definition => definition.damage) || hasVitals(actor);
  const derivedScale = scaleOf(actor);
  const defences = new Map();
  const defenceAt = (location, exposedFace = false) => {
    // The face is the only location that can omit worn armour.
    const key = exposedFace ? "face" : location;
    if (!defences.has(key)) defences.set(key, armourFor(equipped, location, {exposedFace}));
    return defences.get(key);
  };
  return definitions.map(definition => {
    const {id, name} = definition;
    const saved = savedLocations[id] ?? {};
    // A general limb shot is aimed at the less protected of the arms and legs.
    const hasHelmet = id === "head" && equipped.itemTypes.armor.some(item => item.system.locations.head && !item.system.isNaturalArmor);
    const exposedFace = hasHelmet && helmetMode === "opened";
    let defence;
    if (id === "limbs") {
      const arms = defenceAt("arms"), legs = defenceAt("legs");
      defence = arms.armour < legs.armour || (arms.armour === legs.armour && !arms.heavy) ? arms : legs;
    } else defence = defenceAt(definition.location, exposedFace);
    const deriveArmour = saved.deriveArmour !== false;
    const deriveScale = saved.deriveScale !== false;
    const defaultAttack = definition.attack - (exposedFace ? 1 : 0);
    return {
      id, name, kind: "location", deriveArmour, deriveScale, hasHelmet, helmet: helmetMode, exposedFace, worn: defence.worn,
      armour: deriveArmour ? defence.armour : Math.max(0, number(saved.armour, defence.armour)),
      derivedArmour: defence.armour,
      armourOverride: Math.max(0, number(saved.armour, defence.armour)),
      heavy: defence.heavy && (deriveArmour || number(saved.armour, defence.armour) > 0),
      scale: deriveScale ? derivedScale : number(saved.scale, derivedScale),
      derivedScale,
      scaleOverride: number(saved.scale, derivedScale),
      attack: number(saved.attack, defaultAttack),
      attackOverride: saved.attack,
      defaultAttack,
      damage: number(saved.damage, living ? definition.damage : 0),
      flags: Array.isArray(saved.flags) ? saved.flags : [],
      notes: Array.isArray(saved.notes) ? saved.notes : [],
      defaultNoteOverrides: saved.defaultNoteOverrides ?? {}
    };
  });
}

export function actorShots(actor, options) {
  if (actor?.type === "vehicle") return {locations: actorLocations(actor, options), items: []};
  if (!isCreature(actor)) return {locations: [], items: []};
  const locations = actorLocations(actor, options);
  const {CARRIED} = CONFIG.SWADE.CONST.EQUIP_STATE;
  const items = actor.items.filter(item => isGear(item) && item.system.equipStatus >= CARRIED && (item.system.quantity ?? 1) > 0)
    .filter(item => item.getFlag(MODULE_ID, "shot")?.allowCalledShots ?? item.type !== "armor")
    .map(item => ({...gearSettings(item), id: `item:${item.id}`, name: item.name, kind: "item", item, mode: equipMode(item)}))
    .sort((first, second) => first.name.localeCompare(second.name));
  return {locations, items};
}

export function findShot(actor, id) {
  if (!id) return;
  if (!id.startsWith("item:")) return actorLocations(actor, {id})[0];
  if (!isCreature(actor)) return;
  const item = actor.items.get(id.slice(5));
  if (!isGear(item) || !(item.system.equipStatus >= CONFIG.SWADE.CONST.EQUIP_STATE.CARRIED) || (item.system.quantity ?? 1) <= 0) return;
  const settings = gearSettings(item);
  if (settings.allowCalledShots) return {...settings, id, name: item.name, kind: "item", item, mode: equipMode(item)};
}

export function attackModifier(shot, attackerScale) {
  const scaleDifference = shot.scale - attackerScale;
  if (shot.kind === "location") return shot.attack + scaleDifference;
  const equip = shot.equipAffects ? shot.adjustments[shot.mode.key] : 0;
  return (shot.deriveAttack ? scaleDifference : shot.attack) + equip;
}

export function shotFlags(shot) {
  return effects().normalizeFlags([shot.name, "called-shot", ...generatedGearFlags(shot.item), ...shot.flags]);
}

export function calledShotContext(context, shot, targetUuid) {
  const {normalizeFlags} = effects();
  const locations = normalizeFlags([shot.kind === "item" ? "" : shot.id, shot.name]);
  const called = ["called-shot", ...locations.map(location => `called-shot-${location}`)];
  // Item and location properties belong to the target, via addTargetFlags.
  return {...context, roll: normalizeFlags([...context.roll, ...called]),
    grantedRollFlags: context.grantedRollFlags?.filter(flag => !called.includes(flag)),
    targetUuids: [targetUuid], calledShotId: shot.id, targetItemId: shot.item?.id};
}

export function addTargetFlags(context, token, actor, item, flags) {
  if (!context.calledShotId || !context.targetUuids?.includes(token?.uuid)) return;
  let shot;
  if (item) {
    const savedFlags = item.getFlag(MODULE_ID, "shot")?.flags;
    shot = {flags: Array.isArray(savedFlags) ? savedFlags : [], item, name: item.name};
  } else if (actor?.type === "vehicle") shot = findShot(actor, context.calledShotId);
  else if (isCreature(actor)) {
    const definition = LOCATIONS.find(location => location.id === context.calledShotId);
    const savedFlags = actor.getFlag(MODULE_ID, "locations")?.[context.calledShotId]?.flags;
    if (definition) shot = {name: definition.name, flags: Array.isArray(savedFlags) ? savedFlags : []};
  }
  if (shot) flags.push(...shotFlags(shot));
}

export function addDamageRules(context, actor, token, item, rules) {
  const add = (source, key, label, type, resolutionOnly = false) => {
    const {value, flags} = damageRuleSettings(source, key);
    if (!value || !flags.length) return;
    rules.push({label: `${source.name} · ${label}`, selector: "incoming-damage", type, value, resolutionOnly,
      priority: resolutionOnly ? Number.MAX_SAFE_INTEGER : undefined,
      predicate: {op: "all", children: flags.map(flag => ({op: "flag", source: "roll", flag}))}});
  };
  if (item || context.targetItemId && context.targetUuids?.includes(token?.uuid)) {
    if (item && (item.type !== "armor" || breakingThings()?.getObjectStats(item))) {
      add(item, item.type === "armor" ? "objectResistance" : "resistance", sbsI18n("swade-better-called-shots.UI.Resistance_c35070bce1"), "subtract");
      add(item, "weakness", sbsI18n("swade-better-called-shots.UI.Weakness_f3e0689e79"), "add");
      const immunity = damageRuleSettings(item, "immunity").flags;
      if (immunity.length) rules.push({label: item.name, selector: "immunity", type: "override", value: 0,
        predicate: {op: "all", children: immunity.map(flag => ({op: "flag", source: "roll", flag}))}});
    }
    return;
  }
  if (!isCreature(actor)) return;
  const location = context.calledShotId && context.targetUuids?.includes(token?.uuid)
    ? findShot(actor, context.calledShotId) : undefined;
  const worn = location?.worn ?? equippedArmour(actor).filter(armour => armour.system.locations.torso);
  for (const armour of worn) {
    if (breakingThings()?.getObjectStats(armour)?.condition !== "broken") {
      add(armour, "resistance", sbsI18n("swade-better-called-shots.UI.Resistance_c35070bce1"), "subtract", true);
    }
  }
}

export function referenceNotes(shot, disarmLink) {
  if (shot.kind === "item" || shot.id.startsWith("vehicle-")) return [];
  const disarm = disarmLink || sbsI18n("swade-better-called-shots.UI.Disarmed_0556143cca");
  const notes = {
    hand: [{defaultId: "hit", stage: "attack", outcome: "success", text: `The target may be ${disarm}.`},
      {defaultId: "disarm", stage: "damage", outcome: "success", text: `The target rolls Strength at −4, including Wound penalties, or is ${disarm}.`}],
    head: [{defaultId: "hit", stage: "attack", outcome: "success", text: "A hit to the head adds +4 damage against living targets."}],
    vitals: [{defaultId: "hit", stage: "attack", outcome: "success", text: "A hit to the vitals adds +4 damage against living targets."}],
    limbs: [{defaultId: "disarm", stage: "damage", outcome: "success", text: `If the shot hit an arm, the target rolls Strength at −2, including Wound penalties, or is ${disarm}.`}],
    "unarmoured-area": [{defaultId: "opening", stage: "attack", outcome: "any", text: sbsI18n("swade-better-called-shots.UI.ChooseanexposedspotTheGM_765d4d0f5a")}]
  };
  if (shot.exposedFace) notes.head.push({defaultId: "face", stage: "attack", outcome: "any", text: "A shot to the exposed face bypasses helmet armour and applies a further −1."});
  return notes[shot.id] ?? [];
}

export function rollNotes(shot, disarmLink) {
  const defaults = referenceNotes(shot, disarmLink).flatMap(note => {
    const override = shot.defaultNoteOverrides?.[note.defaultId];
    return override === false ? [] : [{raises: 1, ...note, ...override}];
  });
  return [...defaults, ...shot.notes];
}

export function matchesNote(note, stage, outcome) {
  if (note.stage !== stage) return false;
  switch (note.outcome) {
    case "any": return true;
    case "success": return outcome.success;
    case "failure": return !outcome.success;
    case "critical": return outcome.critical;
    case "raise": return outcome.raises > 0;
    case "exact": return outcome.raises === note.raises && outcome.raises > 0;
    default: return false;
  }
}

export function rollOutcome(total, target, critical = false) {
  const success = !critical && total >= target;
  return {success, critical, raises: success ? Math.floor((total - target) / 4) : 0};
}

export function locationDefence(actor, shot) {
  if (actor.type === "vehicle") return {armor: shot.armour, toughness: actor.system.toughness.total - actor.system.toughness.armor + shot.armour};
  const current = actor.system.stats.toughness;
  return {armor: shot.armour, toughness: Number(current.value) - Number(current.armor) + shot.armour};
}
