import { cliHelpRules } from "./cli-help.mjs";
import { dialogRules } from "./dialogs.mjs";
import { interactiveRules } from "./interactive.mjs";
import { settingsRules } from "./settings.mjs";
import { slashCommandRules } from "./slash-commands.mjs";

export const zhCnLocalePack = {
	locale: "zh-CN",
	targetPackage: "@earendil-works/pi-coding-agent",
	targetVersion: "1.11.0",
	rules: [
		...cliHelpRules,
		...slashCommandRules,
		...settingsRules,
		...interactiveRules,
		...dialogRules,
	],
};

export default zhCnLocalePack;
