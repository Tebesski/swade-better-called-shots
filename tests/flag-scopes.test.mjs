import assert from "node:assert/strict";
import test from "node:test";
import {MODULE_ID, addTargetFlags, calledShotContext} from "../scripts/shots.mjs";

const normalizeFlags = flags => [...new Set(flags.map(flag =>
  flag.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-|-$/g, "")).filter(Boolean))].sort();
globalThis.game = {modules: new Map([["swade-better-effects", {api: {normalizeFlags}}]])};

const token = {uuid: "Scene.test.Token.defender"};
const base = {roll: ["bite-claws", "melee"], targetUuids: ["Scene.test.Token.other"]};
const item = {id: "sword", name: "Bastard Sword", type: "weapon",
  getFlag: (scope, key) => scope === MODULE_ID && key === "shot" ? {flags: ["fragile"]} : undefined};
const actor = {type: "character",
  getFlag: (scope, key) => scope === MODULE_ID && key === "locations" ? {hand: {flags: ["gauntleted"]}} : undefined};

test("a called shot at a silver sword keeps its properties in the target scope", () => {
  const context = calledShotContext({...base, rollType: "trait"}, {
    id: "item:sword", kind: "item", name: item.name, item, flags: ["fragile"]
  }, token.uuid);
  assert.deepEqual(context.roll, ["bite-claws", "called-shot", "called-shot-bastard-sword", "melee"]);
  assert.deepEqual(context.targetUuids, [token.uuid]);
  assert.equal(context.targetItemId, item.id);
  const target = ["silver", "main-hand", "material-steel", "damage-cold"];
  addTargetFlags(context, token, actor, item, target);
  assert.deepEqual(normalizeFlags(target),
    ["bastard-sword", "called-shot", "damage-cold", "fragile", "main-hand", "material-steel", "silver"]);
});

test("a hand shot keeps the raw location flags on the target during damage", () => {
  const context = calledShotContext({...base, roll: [...base.roll, "silver"], rollType: "damage"}, {
    id: "hand", name: "Hand", kind: "location", flags: ["gauntleted"]
  }, token.uuid);
  assert.deepEqual(context.roll, ["bite-claws", "called-shot", "called-shot-hand", "melee", "silver"]);
  assert.equal(context.targetItemId, undefined);
  const target = [];
  addTargetFlags(context, token, actor, undefined, target);
  assert.deepEqual(normalizeFlags(target), ["called-shot", "gauntleted", "hand"]);
});
