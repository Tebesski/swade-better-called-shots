import {effects, combat} from "./integrations.mjs";
import {MODULE_ID, isCreature} from "./shots.mjs";
import {t} from "./i18n.mjs";

const combatId = "swade-better-combat";
const resolve = uuid => uuid && foundry.utils.fromUuidSync(uuid);
const esc = value => foundry.utils.escapeHTML(String(value ?? ""));
const text = (key, data) => t(MODULE_ID + ".Reactions." + key, data);
const report = error => ui.notifications.error(error.message, {console: true});
const activeToken = actor => actor?.token ?? actor?.getActiveTokens?.(false, true)?.[0];
const rulesFor = actor => isCreature(actor) ? actor.flags?.[MODULE_ID]?.reactions ?? [] : [];

export function reactionMatches(rule, event) {
  if (!rule.enabled || rule.trigger !== event.trigger || (event.damage ?? 0) < rule.minimum) return false;
  if (rule.scope === "creature" && event.kind === "item" || rule.scope === "body" && event.kind !== "body"
    || rule.scope === "item" && event.kind !== "item") return false;
  if (rule.scope.startsWith("shot:") && rule.scope.slice(5) !== event.shotId) return false;
  return !rule.types.length || rule.types.some(flag => event.flags.includes(flag));
}

export function tookDamage(context) {
  return (context.shakenByDamage ?? context.shakenAfterDamage) === true || Number(context.wounds?.taken) > 0
    || (context.shakenAfterDamage === undefined && [1, 2, "shaken", "wounded"].includes(context.status));
}

function damageEvent(actor, token, message, context, itemShot) {
  const saved = message ? effects().getRollContext(message) : {};
  const called = itemShot ?? message?.getFlag?.(MODULE_ID, "shot");
  const shot = called?.tokenUuid === token?.uuid ? called : undefined;
  const sourceToken = resolve(saved.tokenUuid) ?? (message?.speaker?.token && game.scenes.get(message.speaker.scene)?.tokens.get(message.speaker.token));
  const shotId = shot?.id ?? (saved.targetUuids?.includes(token?.uuid) ? saved.calledShotId : undefined);
  return {trigger: "damage", kind: itemShot ? "item" : shotId ? "body" : "creature",
    shotId, flags: effects().normalizeFlags(context.flags ?? saved.roll), damage: context.damage.total,
    wounds: Number(context.wounds?.taken) || 0, actor, token, message, sourceToken,
    sourceActor: sourceToken?.actor ?? resolve(saved.actorUuid) ?? message?.speakerActor,
    whisper: Array.from(message?.whisper ?? []), blind: !!message?.blind,
    chain: message?.flags?.[MODULE_ID]?.reactionChain ?? []};
}

function recipients(rule, event) {
  if (rule.target === "self") return [{actor: event.actor, token: event.token}];
  if (rule.target === "source") return event.sourceActor ? [{actor: event.sourceActor, token: event.sourceToken ?? activeToken(event.sourceActor)}] : [];
  const origin = event.token;
  if (!origin) return [];
  const seen = new Set([event.actor.uuid]);
  return origin.parent.tokens.filter(token => {
    if (!isCreature(token.actor) || seen.has(token.actor.uuid) || combat().reachDistance(origin, token) > rule.radius) return false;
    const disposition = Math.sign(origin.disposition) * Math.sign(token.disposition);
    if (rule.target === "enemies" && disposition >= 0 || rule.target === "allies" && disposition <= 0) return false;
    seen.add(token.actor.uuid);
    return true;
  }).map(token => ({actor: token.actor, token}));
}

async function perform(rule, event, chain) {
  const targets = recipients(rule, event);
  if (!targets.length) return;
  const macro = rule.action === "macro" ? await foundry.utils.fromUuid(rule.value) : null;
  if (rule.action === "macro" && macro?.documentName !== "Macro") throw new Error(text("MissingMacro"));
  if (rule.ask || macro) {
    const yes = await foundry.applications.api.DialogV2.confirm({window: {title: text("Confirm")},
      content: `<p><strong>${esc(event.actor.name)} · ${esc(rule.name)}</strong></p><p>${esc(macro?.name ?? rule.value)} → ${targets.map(row => esc(row.actor.name)).join(", ")}</p>`,
      rejectClose: false});
    if (!yes) return;
  }
  const speaker = ChatMessage.getSpeaker({actor: event.actor, token: event.token});
  const chat = {speaker, whisper: event.whisper, blind: event.blind, flags: {[MODULE_ID]: {reactionChain: chain}}};
  if (rule.action === "message") {
    return ChatMessage.create({...chat, content: `<strong>${esc(rule.name)}</strong><p>${esc(rule.value)}</p>`});
  }
  if (rule.action === "damage") {
    const tokens = targets.map(row => row.token).filter(Boolean);
    if (!tokens.length) return ui.notifications.warn(text("NeedsToken"));
    const RollClass = CONFIG.Dice.rolls.find(type => type.name === "DamageRoll");
    const roll = new RollClass(rule.value, event.actor.getRollData());
    const targetUuids = tokens.map(token => token.uuid);
    effects().tagRoll(roll, ["reaction", ...rule.outgoing], {actor: event.actor, token: event.token, targetUuids});
    chat.flags.swade = {targets: tokens.map(({uuid, name}) => ({uuid, name}))};
    await roll.evaluate();
    return roll.toMessage({...chat, flavor: esc(rule.name)});
  }
  const status = rule.action === "effect" && rule.value.startsWith("status:") && rule.value.slice(7);
  const effect = !status && rule.action === "effect" && await foundry.utils.fromUuid(rule.value);
  for (const {actor, token} of targets) {
    if (macro) await macro.execute({actor: event.actor, token: event.token?.object, targetActor: actor, targetToken: token, reaction: rule, damageEvent: event});
    else if (status) {
      if (!actor.statuses.has(status)) await actor.toggleStatusEffect(status, {active: true});
    } else if (effect?.documentName === "ActiveEffect") {
      await actor.createEmbeddedDocuments("ActiveEffect", [effects().effectApplicationData(effect, effect.uuid)], {sbeApplyOnset: true});
    } else if (effect?.type === "swade-better-effects.effect") await effects().applyEffectTemplate(effect, actor);
    else throw new Error(text("MissingEffect"));
  }
}

async function run(event) {
  for (const rule of rulesFor(event.actor)) {
    const key = event.actor.uuid + "/" + rule.id;
    if (event.chain.includes(key) || !reactionMatches(rule, event)) continue;
    try { await perform(rule, event, [...event.chain, key]); } catch (error) { report(error); }
  }
}

function isDeath(effect) {
  const flags = effect.flags?.[combatId];
  return effect.active && effect.statuses.has(CONFIG.specialStatusEffects.DEFEATED) && (!flags?.incapacityDefeat || !!flags.fatal);
}

export function reactToItemDamage(message, shot, total, flags) {
  const token = resolve(shot.tokenUuid);
  if (rulesFor(token?.actor).length) return run(damageEvent(token.actor, token, message, {damage: {total}, flags}, shot));
}

export function installReactions() {
  Hooks.on("swadeTakeDamage", (actor, context, message) => {
    if (!game.user.isGM || !rulesFor(actor).length || !tookDamage(context)) return;
    void run(damageEvent(actor, resolve(context.tokenUuid) || activeToken(actor), message, context)).catch(report);
  });
  const dead = new Set();
  const before = (effect, options) => {
    const actor = effect.parent;
    if (!rulesFor(actor).length) return;
    (options.bcsAlreadyDead ??= {})[actor.uuid] = actor.effects.some(isDeath);
  };
  const changed = (effect, options) => {
    const actor = effect.parent;
    if (!game.users.activeGM?.isSelf || !rulesFor(actor).length) return;
    if (!actor.effects.some(isDeath)) { dead.delete(actor.uuid); return; }
    if (options.revertingDamage || !isDeath(effect) || dead.has(actor.uuid) || options.bcsAlreadyDead?.[actor.uuid]) return;
    dead.add(actor.uuid);
    const reference = options.betterCombatDeath ?? {};
    const message = game.messages.get(reference.messageId);
    const origin = reference.privateRoll ? message?.getFlag(combatId, "deathOrigins." + reference.record)
      ?? {...reference, whisper: message?.whisper?.length ? message.whisper : ChatMessage.getWhisperRecipients("GM").map(user => user.id)} : reference;
    const token = resolve(origin.target) || activeToken(actor);
    const event = damageEvent(actor, token, message, {flags: origin.flags, damage: {total: origin.damage ?? 0}});
    Object.assign(event, {trigger: "death", kind: origin.location ? "body" : "creature", shotId: origin.location,
      sourceToken: resolve(origin.sourceToken) || event.sourceToken, sourceActor: resolve(origin.sourceActor) || event.sourceActor,
      whisper: origin.whisper ?? event.whisper, blind: origin.blind ?? event.blind, chain: origin.chain ?? event.chain});
    void run(event).catch(report);
  };
  Hooks.on("preCreateActiveEffect", (effect, _data, options) => before(effect, options));
  Hooks.on("preUpdateActiveEffect", (effect, _changes, options) => before(effect, options));
  Hooks.on("createActiveEffect", changed);
  Hooks.on("updateActiveEffect", (effect, _changes, options) => changed(effect, options));
  Hooks.on("deleteActiveEffect", effect => {
    if (dead.has(effect.parent?.uuid) && !effect.parent.effects.some(isDeath)) dead.delete(effect.parent.uuid);
  });
}
