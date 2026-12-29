import assert from "node:assert/strict";
import {createRequire} from "node:module";

const {chromium} = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE ?? "playwright");
const browser = await chromium.launch({executablePath: process.env.PLAYWRIGHT_EXECUTABLE, args: ["--enable-unsafe-swiftshader"]});
try {
  const page = await browser.newPage({viewport: {width: 1440, height: 1000}});
  page.on("pageerror", error => console.error(error));
  page.on("console", message => { if (message.type() === "error") console.error(message.text()); });
  await page.goto(process.env.FOUNDRY_QA_URL ?? "http://localhost:31947");
  await page.locator('select[name="userId"]').selectOption({label: "Gamemaster"});
  await page.getByRole("button", {name: "Join Game Session", exact: true}).click();
  await page.waitForFunction(() => globalThis.game?.ready);
  assert.equal(await page.evaluate(() => game.world.id), "reactions-qa");
  await page.addStyleTag({content: "#notifications {pointer-events:none}"});
  await page.evaluate(async () => {
    const scope = "swade-better-called-shots", effectsId = "swade-better-effects";
    const effects = game.modules.get(effectsId).api;
    const [source, victim] = await Actor.createDocuments([
      {name: "Fire Elemental", type: "npc", items: [{name: "Elemental", type: "ancestry", flags: {[effectsId]: {tags: ["fire"]}}},
        {name: "Touch", type: "weapon", system: {damage: "1d6"}}, {name: "Cold steel", type: "weapon",
          system: {damage: "1d6", equipStatus: 4}, flags: {[effectsId]: {tags: ["damage-cold"]}}}]},
      {name: "Reactive Guardian", type: "character", items: [{name: "Bolt", type: "power", system: {trapping: "fire", damage: "2d6"}},
        {name: "Focus", type: "gear", system: {equipStatus: 1}}]}]);
    const scene = await Scene.create({name: "Reaction testing", width: 1000, height: 1000, grid: {size: 100, distance: 1}});
    await scene.activate();
    const [origin, target] = await scene.createEmbeddedDocuments("Token", [
      {name: source.name, actorId: source.id, actorLink: true, x: 100, y: 100},
      {name: victim.name, actorId: victim.id, actorLink: true, x: 200, y: 100}]);
    const weapon = source.items.getName("Touch"), power = victim.items.getName("Bolt");
    const shots = game.modules.get(scope).api;
    globalThis.qa = {effects, shots, source, victim, weapon, power, origin, target, scope, effectsId};
    await weapon.sheet.render({force: true});
  });
  await page.locator('nav [data-tab="properties"]').click();
  const field = page.locator(".sbe-tags-field input").first();
  assert.match(await field.inputValue(), /damage-fire/);
  await field.fill((await field.inputValue()).split(", ").filter(value => value !== "damage-fire").join(", "));
  await field.dispatchEvent("change");
  await page.waitForFunction(() => qa.weapon.flags[qa.effectsId]?.excludedTags?.includes("damage-fire"));
  assert.deepEqual(await page.evaluate(() => qa.effects.makeRollContext(qa.source, qa.weapon).roll.filter(f => f.startsWith("damage-"))), []);
  const custom = "Ember " + Date.now();
  await page.locator('.sbe-tags-field button.fa-droplet').click();
  await page.locator('.sbs-picker [data-key="+"]').click();
  await page.locator('[name="typeName"]').fill(custom);
  await page.locator('.dialog').filter({has: page.locator('[name="typeName"]')}).locator('button[data-action="ok"]').click();
  await page.waitForFunction(name => {
    const flag = "damage-" + qa.effects.normalizeFlag(name);
    return game.packs.get("world.damage-types")?.index.getName(name) && qa.effects.getFlags(qa.weapon).includes(flag)
      && qa.effects.inferredDamageFlags([name]).includes(flag);
  }, custom);
  assert.deepEqual(await page.evaluate(() => qa.effects.makeRollContext(qa.victim, qa.power, [], {powerTrappings: ["cold"]}).item
    .filter(f => f.startsWith("damage-"))), ["damage-cold"]);
  await page.evaluate(async () => { await qa.weapon.sheet.close(); await qa.shots.openCalledShots(qa.victim); });
  await page.locator("[data-bcs-reactions]").click();
  await page.locator(".bcs-reactions [data-add]").click();
  const row = page.locator(".bcs-reaction");
  await row.locator('[data-key="name"]').fill("Fire response");
  await row.locator('[data-key="types"]').fill("damage-fire");
  await row.locator('[data-key="value"]').fill("Fire applied");
  await page.locator(".bcs-reaction-dialog button[data-action='ok']").click();
  await page.waitForFunction(() => qa.victim.getFlag(qa.scope, "reactions")?.length === 1);
  await page.evaluate(async () => {
    const {victim, origin, target, source, effects, scope} = qa;
    const [base] = victim.getFlag(scope, "reactions");
    const rule = (name, data) => ({...base, id: foundry.utils.randomID(), name, value: name, ...data});
    await victim.setFlag(scope, "reactions", [base,
      rule("Fatal response", {trigger: "death", types: []}),
      rule("Equipment lost", {scope: "item"}),
      rule("Scorched attacker", {action: "effect", target: "source", value: "status:distracted"}),
      rule("Counter pulse", {action: "damage", target: "source", value: "1d4", outgoing: ["damage-sonic"]})]);
    qa.damage = async (total, flag, {shot, apply = true} = {}) => {
      const Damage = CONFIG.Dice.rolls.find(c => c.name === "DamageRoll");
      const roll = new Damage(String(total));
      effects.tagRoll(roll, [flag], {actor: source, token: origin, targetUuids: [target.uuid]});
      await roll.evaluate();
      const msg = await roll.toMessage({speaker: ChatMessage.getSpeaker({actor: source, token: origin}),
        flags: {swade: {targets: [{uuid: target.uuid, name: target.name}]}, ...(shot && {[scope]: {shot}})}});
      if (apply) await effects.applyAutomaticDamage(msg, target);
      return msg;
    };
    qa.count = text => game.messages.filter(m => m.speaker.actor === victim.id && (m.content.includes(text) || m.flavor === text)).length;
    const [ward] = await victim.createEmbeddedDocuments("ActiveEffect", [{name: "Fire ward",
      flags: {[qa.effectsId]: {rules: [{selector: "incoming-damage", type: "subtract", value: 4,
        predicate: {op: "flag", source: "roll", flag: "damage-fire"}}]}}}]);
    const fire = await qa.damage(12, "fire", {apply: false});
    qa.wardedDamage = effects.prepareDamage(victim, target, fire).damage;
    await ward.delete();
    await qa.damage(1, "damage-fire");
    const soaked = await qa.damage(victim.system.stats.toughness.value + 4, "damage-fire", {apply: false});
    const {ConditionalDamageApplicator} = await import("/modules/swade-better-effects/scripts/damage.mjs");
    const app = new ConditionalDamageApplicator({actor: victim, token: target, message: soaked, key: "soak-test"});
    app.bestSoak = 1;
    app.attemptedSoak = true;
    await app.takeDamage({automatic: true});
    await qa.damage(victim.system.stats.toughness.value, "damage-cold");
    await victim.toggleStatusEffect("shaken", {active: false});
  });
  assert.equal(await page.evaluate(() => qa.wardedDamage), 8);
  assert.equal(await page.evaluate(() => qa.count("Fire applied")), 0);
  await page.evaluate(() => qa.damage(qa.victim.system.stats.toughness.value, "damage-fire").then(() => null));
  await page.waitForFunction(() => qa.count("Fire applied") === 1 && qa.source.statuses.has("distracted") && qa.count("Counter pulse") === 1);
  assert.equal(await page.evaluate(() => {
    const counter = game.messages.find(m => m.speaker.actor === qa.victim.id && m.flavor === "Counter pulse");
    return qa.effects.getRollContext(counter).roll.includes("damage-sonic") && counter.getFlag("swade", "targets")[0].uuid === qa.origin.uuid;
  }), true);
  await page.evaluate(async () => {
    const item = qa.shots.actorShots(qa.victim).items[0];
    const shot = {kind: "item", id: item.id, name: item.name, hardness: 4, tokenUuid: qa.target.uuid, tokenName: qa.target.name, notes: []};
    await qa.damage(4, "damage-fire", {shot, apply: false});
    await qa.damage(5, "damage-fire", {shot, apply: false});
    const flags = {"swade-better-combat": {incapacityDefeat: true, fatal: false}};
    [qa.death] = await qa.victim.createEmbeddedDocuments("ActiveEffect", [{name: "Defeat", statuses: [CONFIG.specialStatusEffects.DEFEATED], flags}]);
  });
  await page.waitForFunction(() => qa.count("Equipment lost") === 1);
  assert.equal(await page.evaluate(() => qa.count("Fatal response")), 0);
  await page.evaluate(() => qa.death.update({"flags.swade-better-combat.fatal": true}).then(() => null));
  await page.waitForFunction(() => qa.count("Fatal response") === 1);
  await page.evaluate(async () => { await qa.death.update({name: "Still dead"}); await qa.death.delete(); await qa.victim.toggleStatusEffect("dead", {active: true}); });
  await page.waitForFunction(() => qa.count("Fatal response") === 2);
  assert.equal(await page.evaluate(() => qa.count("Fire applied")), 1);
  await page.evaluate(async () => {
    const {victim, scope} = qa;
    await victim.toggleStatusEffect("dead", {active: false});
    await game.settings.set("swade", "heroesNeverDie", false);
    const fatal = victim.getFlag(scope, "reactions").find(rule => rule.trigger === "death");
    await victim.setFlag(scope, "reactions", [{...fatal, types: ["damage-fire"], minimum: 8,
      action: "effect", target: "source", value: "status:vulnerable"}]);
    const random = CONFIG.Dice.randomUniform;
    try {
      CONFIG.Dice.randomUniform = () => .95;
      await qa.damage(victim.system.stats.toughness.value + 24, "damage-fire");
      await game.modules.get("swade-better-combat").api.waitForDamageRecovery(victim);
    } finally { CONFIG.Dice.randomUniform = random; }
  });
  await page.waitForFunction(() => qa.victim.effects.some(e => e.flags["swade-better-combat"]?.fatal)
    && qa.source.statuses.has("vulnerable"));
  console.log("Passed weapon exclusions, source isolation, cast trappings, editor saves, applied damage, typed retaliation, destroyed gear, fatal transitions and revival.");
} finally { await browser.close(); }
