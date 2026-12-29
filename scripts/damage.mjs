import {effects, breakingThings} from "./integrations.mjs";
import {t as sbsI18n} from "./i18n.mjs";
import {findShot, locationDefence, matchesNote, rollOutcome} from "./shots.mjs";
import {attackOutcomes, getCalledShot, rollShotDamage} from "./rolls.mjs";
import {reactToItemDamage} from "./reactions.mjs";

const posting = new Set();
const adjustment = message => game.modules.get("swade-better-combat")?.api?.rollAdjustment?.(message) ?? 0;
const damageTotal = message => message.significantRoll.total + adjustment(message);
const isDamage = message => message.significantRoll?.options?.rollType === "damage";
const report = error => ui.notifications.error(error.message, {console: true});
const getToken = shot => foundry.utils.fromUuidSync(shot.tokenUuid);
export function objectTarget(message, token) {
  const shot = getCalledShot(message);
  if (shot?.kind !== "item" || !token?.actor || shot.tokenUuid !== token.uuid) return null;
  const item = token.actor.items.get(shot.itemId ?? shot.id?.slice(5));
  return breakingThings()?.getObjectStats(item) ? item : null;
}

function locationValues(token, shot, message, {damage = damageTotal(message), ap = effects().damageAP(message), heavyWeapon, customFlags} = {}) {
  const actor = token.actor;
  const location = findShot(actor, shot.id) ?? shot;
  const defender = new Proxy(actor, {get(target, key) {
    if (key === "hasHeavyArmor") return location.heavy;
    const value = Reflect.get(target, key, target);
    return typeof value === "function" ? value.bind(target) : value;
  }});
  const context = {...effects().getRollContext(message), calledShotId: shot.id, targetUuids: [token.uuid]};
  return effects().prepareDamage(defender, token, message, {...locationDefence(actor, location), damage, ap, context, heavyWeapon, customFlags});
}

function itemOutcome(message, shot) {
  const total = damageTotal(message);
  const heavyWeapon = message.significantRoll.options?.isHeavyWeapon ?? shot.heavyWeapon;
  const token = getToken(shot);
  const item = objectTarget(message, token);
  const api = breakingThings();
  const resolution = {token, context: {...effects().getRollContext(message), calledShotId: shot.id}, heavy: shot.heavy, heavyWeapon};
  const outcome = api?.previewObjectDamage?.(item, total, resolution);
  if (outcome) {
    const id = shot.objectDamageId ?? message.inlineDamageResultId ?? message.id;
    const application = api.objectDamageApplication?.(item, id);
    return {...outcome, item, id, resolution, rawTotal: total,
      applied: !!application || !!item.getFlag("swade-better-setting", "breakingThings")?.applied?.includes(id),
      revertible: !!api.revertObjectDamage && Number.isSafeInteger(application?.loss) && application.loss > 0};
  }
  if (shot.objectDamageId) return {success: false, raises: 0, unavailable: true};
  if (shot.heavy && !heavyWeapon) return {success: false, raises: 0, heavyBlocked: true};
  // Hardness must be exceeded. Item damage has no mechanical raises.
  return {success: total > shot.hardness, raises: total > shot.hardness ? Math.floor((total - shot.hardness) / 4) : 0};
}

const bt = (key, data) => sbsI18n(`swade-better-called-shots.BreakingThings.${key}`, data);

export function objectDamageResult(message, token) {
  const saved = isDamage(message) ? message : effects().inlineDamageMessage(message, token.uuid);
  return saved && itemOutcome(saved, getCalledShot(saved));
}

export async function revertObjectDamage(message, token, id) {
  message = game.messages.get(message.id);
  token = foundry.utils.fromUuidSync(token.uuid);
  if (!game.user.isGM || !message?.visible || message.isContentVisible === false || !token?.actor?.isOwner) return;
  const result = objectDamageResult(message, token);
  if (!result?.revertible || result.id !== id || !result.item?.isOwner) return;
  if (!await breakingThings().revertObjectDamage(result.item, id)) return;
  await message.unsetFlag("swade-better-called-shots", "appliedObjectDamage");
}

export async function openObjectDamage(message, token, {reroll = false} = {}) {
  if (message.visible === false || message.isContentVisible === false || !objectTarget(message, token)) return;
  let saved = isDamage(message) ? message : effects().inlineDamageMessage(message, token.uuid);
  if (!saved || reroll && !itemOutcome(saved, getCalledShot(saved)).applied) {
    if (!await effects().rollInlineDamage(message, token.uuid)) return;
    saved = effects().inlineDamageMessage(message, token.uuid);
  }
  if (!saved) return;
  const shot = getCalledShot(saved);
  const result = itemOutcome(saved, shot);
  if (!result.item || result.applied) return;
  const canApply = game.users.activeGM ? game.users.activeGM.isSelf : result.item.isOwner;
  return breakingThings().openDamageDialog({item: result.item, token, total: result.rawTotal,
    resolution: result.resolution, id: result.id, canApply, onApplied: async applied => {
      if (message.isOwner) await message.setFlag("swade-better-called-shots", "appliedObjectDamage", result.id);
      if (game.user.isGM) await reactToItemDamage(saved, shot, applied.total, applied.flags);
    }});
}

function renderObjectResult(result, outcome, message, shot) {
  const doc = result.ownerDocument;
  const status = doc.createElement("span");
  const statusText = current => current.heavyBlocked ? sbsI18n("swade-better-called-shots.UI.AHeavyWeaponisrequired_a6d4a7e30d")
    : current.immune ? bt("Immune", {source: current.immune}) : current.applied ? bt("Applied")
      : current.current === 0 ? bt("AlreadyBroken") : current.loss ? bt("IntegrityLoss", current)
        : sbsI18n("swade-better-called-shots.UI.Hardnessheld_b349c7fc04");
  status.textContent = statusText(outcome);
  result.append(status);
  const canApply = game.users.activeGM ? game.users.activeGM.isSelf : outcome.item.isOwner;
  if (!canApply || outcome.applied || !outcome.loss) return;
  const apply = doc.createElement("button");
  apply.type = "button";
  apply.textContent = bt("Apply");
  apply.addEventListener("click", async () => {
    apply.disabled = true;
    let applied;
    try {
      const current = itemOutcome(message, shot);
      if (!current.item || current.applied || !current.loss) {
        status.textContent = current.item ? statusText(current) : bt("Unavailable");
        apply.remove();
        return;
      }
      applied = await breakingThings().applyObjectDamage(current.item, current.rawTotal, {id: current.id, resolution: current.resolution});
      if (!applied) { apply.remove(); return; }
      status.textContent = bt("Applied");
      apply.remove();
      if (message.isOwner) await message.setFlag("swade-better-called-shots", "appliedObjectDamage", current.id);
      // Item damage reactions fire when the Integrity loss is actually applied.
      if (game.user.isGM) await reactToItemDamage(message, shot, current.total);
    } catch (error) { report(error); if (!applied) apply.disabled = false; }
  });
  result.append(apply);
}

function damageOutcome(message, shot) {
  if (shot.kind === "item") return itemOutcome(message, shot);
  const token = getToken(shot);
  if (!token?.actor) return {success: false, raises: 0};
  const values = locationValues(token, shot, message);
  return values.immune ? {success: false, raises: 0} : rollOutcome(values.damage, values.effectiveToughness);
}

async function renderNotes(message, root, shot, outcome) {
  const stage = isDamage(message) ? "damage" : "attack";
  const notes = (shot.notes ?? []).filter(note => matchesNote(note, stage, outcome));
  if (!notes.length) return;
  const doc = root.ownerDocument;
  const section = doc.createElement("section");
  section.className = "sbe-roll-notes bcs-roll-notes";
  section.setAttribute("aria-label", sbsI18n("swade-better-called-shots.UI.Calledshotnotes_d883f35377"));
  const enrich = foundry.applications.ux.TextEditor.implementation.enrichHTML;
  for (const note of notes) {
    const entry = doc.createElement("div");
    entry.className = "sbe-roll-note";
    const label = doc.createElement("strong");
    label.className = "sbe-roll-note-label";
    label.textContent = shot.name;
    const body = doc.createElement("div");
    body.className = "sbe-roll-note-body";
    body.innerHTML = await enrich(note.text, {secrets: false, relativeTo: message.speakerActor, embeds: false});
    entry.append(label, body);
    section.append(entry);
  }
  root.append(section);
}

function renderShotCard(message, root) {
  const shot = getCalledShot(message);
  if (!shot || message.isContentVisible === false) return;
  const card = root.querySelector(".swade-roll-message");
  if (!card || root.querySelector(".bcs-shot-result")) return;
  const doc = root.ownerDocument;
  const result = doc.createElement("section");
  result.className = "bcs-shot-result";
  const caption = doc.createElement("strong");
  const canUse = message.isAuthor || game.user.isGM;
  const damage = isDamage(message);
  const attacks = damage ? [] : attackOutcomes(message, shot);
  const hits = attacks.filter(attack => attack.success);
  const outcome = damage ? damageOutcome(message, shot)
    : hits.reduce((best, attack) => attack.raises > best.raises ? attack : best, hits[0] ?? attacks[0] ?? {success: false, raises: 0});
  if (root.querySelector(".sbe-target-row")) {
    if (damage && shot.kind === "item") {
      card.querySelector(".wounds-calc")?.remove();
      root.classList.add("bcs-called-damage");
    }
    void renderNotes(message, root, shot, outcome).catch(report);
    if (!damage && shot.notes?.some(note => note.stage === "damage")) {
      const saved = game.modules.get("swade-better-effects")?.api?.inlineDamageMessage?.(message, shot.tokenUuid);
      if (saved) void renderNotes(saved, root, shot, damageOutcome(saved, shot)).catch(report);
    }
    return;
  }
  caption.textContent = `${shot.tokenName} · ${shot.name}`;
  result.append(caption);

  if (damage) {
    const controls = card.querySelector(".wounds-calc");
    if (shot.kind === "item") {
      controls?.remove();
      if (outcome.item) renderObjectResult(result, outcome, message, shot);
      else {
        const status = doc.createElement("span");
        status.textContent = outcome.unavailable ? bt("Unavailable") : outcome.heavyBlocked ? sbsI18n("swade-better-called-shots.UI.AHeavyWeaponisrequired_a6d4a7e30d") : outcome.success ? sbsI18n("swade-better-called-shots.UI.Destroyed_ff49630c24") : sbsI18n("swade-better-called-shots.UI.Hardnessheld_b349c7fc04");
        result.append(status);
      }
    }
    root.classList.add("bcs-called-damage");
  } else {
    const status = outcome.critical ? sbsI18n("swade-better-called-shots.UI.Criticalfailure_bbdaf0a2a4") : !outcome.success ? sbsI18n("swade-better-called-shots.UI.Miss_0317c92ad7") : outcome.raises ? sbsI18n("swade-better-called-shots.UI.Raise_0fd3685adc") : sbsI18n("swade-better-called-shots.UI.Hit_8a043f55ef");
    if (!outcome.success || !canUse || !shot.weaponUuid) {
      const label = doc.createElement("span");
      label.textContent = status;
      result.append(label);
    }
    if (canUse && shot.weaponUuid) {
      const damageRolls = hits.length ? hits : [{raises: 0}];
      const applied = new Map(message.flags?.["swade-better-combat"]?.automaticDamage
        ?.filter(row => row.uuid === shot.tokenUuid).map(row => [row.shot, row]));
      for (const [index, hit] of damageRolls.entries()) {
        const automatic = applied.get(hit.shot);
        if (automatic) {
          const total = doc.createElement("strong");
          total.textContent = `${game.i18n.localize("SWADE.Dmg")} ${automatic.total}`;
          result.append(total);
          continue;
        }
        const button = doc.createElement("button");
        button.type = "button";
        button.className = "bcs-hit";
        const hitLabel = hit.raises ? sbsI18n("swade-better-called-shots.UI.Raise_0fd3685adc") : sbsI18n("swade-better-called-shots.UI.Hit_8a043f55ef");
        button.textContent = hits.length ? `${shot.tokenName}: ${hitLabel}${hits.length > 1 ? ` ${index + 1}` : ""}`
          : game.i18n.localize("SWADE.RollDamage");
        button.dataset.tooltip = sbsI18n("swade-better-called-shots.UI.Rolldamageagainst_8f3a743b7c", {p0: (shot.name)});
        button.addEventListener("click", () => {
          void rollShotDamage(message, hit.raises > 0, message.flags?.["swade-tools"]?.damageaction).catch(report);
        });
        result.append(button);
      }
    }
  }
  const anchor = card.querySelector(damage ? ".wounds-calc, footer.roll-interaction" : "footer.roll-interaction");
  if (anchor) anchor.before(result);
  else card.append(result);
  void renderNotes(message, root, shot, outcome).catch(report);
}

async function announceDestruction(message, userId) {
  if (!(game.user.id === userId || game.users.activeGM?.isSelf) || !isDamage(message)) return;
  const shot = getCalledShot(message);
  if (shot?.kind !== "item" || posting.has(message.uuid)) return;
  const outcome = itemOutcome(message, shot);
  if (outcome.item || !outcome.success) return;
  posting.add(message.uuid);
  try {
    if (game.users.activeGM?.isSelf && message.isContentVisible !== false)
      void Promise.resolve(reactToItemDamage(message, shot, damageTotal(message))).catch(report);
    if (game.user.id !== userId) return;
    const name = foundry.utils.escapeHTML(shot.name);
    await ChatMessage.create({content: sbsI18n("swade-better-called-shots.UI.Thewasdestroyed_e76af5972e", {p0: (name)}), speaker: message.speaker,
      whisper: [...message.whisper], blind: message.blind});
  } finally { posting.delete(message.uuid); }
}

export function installDamage() {
  Hooks.on("swadeBetterEffectsDamageValues", (actor, token, message, input) => {
    const shot = getCalledShot(message);
    if (shot?.kind === "location" && shot.tokenUuid === token?.uuid) {
      input.values = locationValues(token, shot, message, input);
    }
  });
  Hooks.on("renderChatMessageHTML", renderShotCard);
  Hooks.on("createChatMessage", (message, _options, userId) => { void announceDestruction(message, userId).catch(report); });
}
