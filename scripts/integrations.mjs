export const effects = () => game.modules.get("swade-better-effects")?.api;
export const combat = () => game.modules.get("swade-better-combat")?.api;
export const setting = () => game.modules.get("swade-better-setting")?.api;
export const breakingThings = () => setting()?.breakingThings;
