import {t as sbsI18n} from "./i18n.mjs";
import {prepareDamage} from "../../swade-better-effects/scripts/damage.mjs";
import {damageAP, messageContext} from "../../swade-better-effects/scripts/roll-context.mjs";
import {findShot, locationDefence, matchesNote, rollOutcome} from "./shots.mjs";
import {attackOutcomes, getCalledShot, rollShotDamage} from "./rolls.mjs";

const posting = new Set();
const adjustment = message => game.modules.get("swade-better-combat")?.api?.rollAdjustment?.(message) ?? 0;
const damageTotal = message => message.significantRoll.total + adjustment(message);
const isDamage = message => message.significantRoll?.options?.rollType === "damage";
const report = error => ui.notifications.error(error.message, {console: true});
const getToken = shot => foundry.utils.fromUuidSync(shot.tokenUuid);

function locationValues(token, shot, message, {damage = damageTotal(message), ap = damageAP(message), heavyWeapon, customFlags} = {}) {
  const actor = token.actor;
  const location = findShot(actor, shot.id) ?? shot;
  const defender = new Proxy(actor, {get(target, key) {
    if (key === "hasHeavyArmor") return location.heavy;
    const value = Reflect.get(target, key, target);
    return typeof value === "function" ? value.bind(target) : value;
  }});
  const context = {...messageContext(message), calledShotId: shot.id, targetUuids: [token.uuid]};
  return prepareDamage(defender, token, message, {...locationDefence(actor, location), damage, ap, context, heavyWeapon, customFlags});
}

function itemOutcome(message, shot) {
  const total = damageTotal(message);
  const heavyWeapon = message.significantRoll.options?.isHeavyWeapon ?? shot.heavyWeapon;
  if (shot.heavy && !heavyWeapon) return {success: false, raises: 0, heavyBlocked: true};
  // Hardness must be exceeded. Item damage has no mechanical raises.
  return {success: total > shot.hardness, raises: total > shot.hardness ? Math.floor((total - shot.hardness) / 4) : 0};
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
  if (shot.kind === "location" && root.querySelector(".sbe-target-row")) {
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
      const status = doc.createElement("span");
      status.textContent = outcome.heavyBlocked ? sbsI18n("swade-better-called-shots.UI.AHeavyWeaponisrequired_a6d4a7e30d") : outcome.success ? sbsI18n("swade-better-called-shots.UI.Destroyed_ff49630c24") : sbsI18n("swade-better-called-shots.UI.Hardnessheld_b349c7fc04");
      result.append(status);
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
  if (game.user.id !== userId || !isDamage(message)) return;
  const shot = getCalledShot(message);
  if (shot?.kind !== "item" || !itemOutcome(message, shot).success || posting.has(message.uuid)) return;
  posting.add(message.uuid);
  try {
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
