import {effects} from "./integrations.mjs";
import {MODULE_ID, actorShots} from "./shots.mjs";
import {t} from "./i18n.mjs";

const text = key => t(MODULE_ID + ".Reactions." + key);
const api = () => game.modules.get("swade-better-effects").api;
const field = (row, key) => row.querySelector(`[data-key="${key}"]`);
const choices = keys => Object.fromEntries(keys.map(key => [key, text(key)]));
const typeFlags = value => effects().normalizeFlags(effects().normalizeFlags(value).map(flag => flag.startsWith("damage-") ? flag : "damage-" + flag));
const labels = {message: "ChatText", effect: "EffectReference", damage: "Formula", macro: "MacroUuid"};

function refresh(row) {
  const action = field(row, "action").value;
  row.querySelector("[data-value-label]").textContent = text(labels[action]);
  row.querySelector("[data-effect]").hidden = action !== "effect";
  row.querySelector("[data-outgoing]").hidden = action !== "damage";
  row.querySelector("[data-radius]").hidden = !["nearby", "allies", "enemies"].includes(field(row, "target").value);
  const ask = field(row, "ask");
  ask.disabled = action === "macro";
  if (ask.disabled) ask.checked = true;
}

function appendRule(root, rule) {
  const row = root.querySelector("template").content.firstElementChild.cloneNode(true);
  row.dataset.id = rule.id;
  for (const input of row.querySelectorAll("[data-key]")) {
    const value = rule[input.dataset.key];
    if (input.type === "checkbox") input.checked = !!value;
    else input.value = Array.isArray(value) ? value.join(", ") : value ?? "";
  }
  // Keep a rule bound to missing gear when editing a different reaction.
  if (!field(row, "scope").value) field(row, "scope").add(new Option(rule.scope, rule.scope, true, true));
  refresh(row);
  root.querySelector("[data-reaction-list]").append(row);
}

export async function openReactions(actor) {
  if (!game.user.isGM || !actor.isOwner) return;
  const {locations, items} = actorShots(actor);
  const scopes = {...choices(["any", "creature", "body", "item"]),
    ...Object.fromEntries([...locations, ...items].map(shot => ["shot:" + shot.id, shot.name]))};
  const content = document.createElement("div");
  content.innerHTML = await foundry.applications.handlebars.renderTemplate(`modules/${MODULE_ID}/templates/reactions.hbs`, {
    scopes, triggers: choices(["damage", "death"]), actions: {...choices(["message", "effect"]), damage: text("RollDamage"), macro: text("macro")},
    targets: choices(["self", "source", "nearby", "allies", "enemies"])
  });
  const report = error => ui.notifications.error(error.message, {console: true});
  await foundry.applications.api.DialogV2.prompt({
    window: {title: text("Title") + " · " + actor.name, resizable: true}, classes: ["sbs-setting-dialog", "bcs-reaction-dialog"],
    position: {width: 580}, content, rejectClose: false,
    render: (_event, dialog) => {
      const root = dialog.element.querySelector(".bcs-reactions");
      const newRule = () => ({id: foundry.utils.randomID(), enabled: true, name: "", trigger: "damage", scope: "creature",
        minimum: 0, types: [], action: "message", target: "self", radius: 1, value: "", outgoing: [], ask: false});
      for (const rule of actor.getFlag(MODULE_ID, "reactions") ?? []) appendRule(root, rule);
      const validate = () => {
        for (const row of root.querySelectorAll(".bcs-reaction")) {
          const value = field(row, "value");
          const formula = field(row, "action").value === "damage";
          value.setCustomValidity(formula && value.value && !Roll.validate(value.value) ? text("InvalidFormula") : "");
        }
      };
      root.addEventListener("input", validate);
      const save = dialog.element.querySelector('button[data-action="ok"]');
      save.addEventListener("click", event => {
        validate();
        if (!save.form.reportValidity()) { event.preventDefault(); event.stopPropagation(); }
      });
      root.addEventListener("change", event => {
        if (event.target.matches('[data-key="action"], [data-key="target"]')) refresh(event.target.closest("fieldset"));
      });
      root.addEventListener("click", event => {
        const button = event.target.closest("button");
        if (!button) return;
        const row = button.closest("fieldset");
        if (button.hasAttribute("data-add")) { appendRule(root, newRule()); root.querySelector("[data-reaction-list]").lastElementChild.querySelector('[data-key="name"]').focus(); }
        else if (button.hasAttribute("data-remove")) row.remove();
        else if (button.dataset.pick) api().pickDamageType(field(row, button.dataset.pick));
        else if (button.hasAttribute("data-effect")) void api().pickEffect().then(entry => { if (entry?.value) field(row, "value").value = entry.value; }).catch(report);
      });
    },
    ok: {label: game.i18n.localize("Save"), callback: async (_event, button) => {
      const rules = [];
      for (const row of button.form.querySelectorAll(".bcs-reaction")) {
        const rule = {id: row.dataset.id};
        for (const input of row.querySelectorAll("[data-key]")) {
          const key = input.dataset.key;
          rule[key] = input.type === "checkbox" ? input.checked : input.type === "number" ? Number(input.value)
            : ["types", "outgoing"].includes(key) ? typeFlags(input.value) : input.value.trim();
        }
        rules.push(rule);
      }
      await actor.setFlag(MODULE_ID, "reactions", rules);
    }}
  });
}
